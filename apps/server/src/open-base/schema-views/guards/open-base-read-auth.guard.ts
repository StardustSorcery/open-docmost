import {
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { addDays } from 'date-fns';
import { isObservable, lastValueFrom } from 'rxjs';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';
import {
  OAUTH_SCOPE_KEY,
  OAuthRouteScope,
} from '../../../common/decorators/oauth-scope.decorator';
import { REQUIRE_SESSION_AUTH_KEY } from '../../../common/decorators/require-session-auth.decorator';
import { extractBearerTokenFromHeader } from '../../../common/helpers';
import { JwtType } from '../../../core/auth/dto/jwt-payload';
import { EnvironmentService } from '../../../integrations/environment/environment.service';

function hasNonEmptyString(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

function hasPublicAccessContext(req: any): boolean {
  const body = req?.body;
  const query = req?.query;
  return (
    hasNonEmptyString(body?.shareId) ||
    hasNonEmptyString(body?.spaceSlug) ||
    hasNonEmptyString(query?.shareId) ||
    hasNonEmptyString(query?.spaceSlug)
  );
}

@Injectable()
export class OpenBaseReadAuthGuard extends AuthGuard('jwt') {
  private readonly logger = new Logger(OpenBaseReadAuthGuard.name);

  constructor(
    private readonly reflector: Reflector,
    @Optional() private readonly environmentService?: EnvironmentService,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const req = context.switchToHttp().getRequest();
    const hasCredentials = Boolean(
      req?.cookies?.authToken || extractBearerTokenFromHeader(req),
    );

    if (!hasCredentials) {
      if (hasPublicAccessContext(req)) {
        req.user = null;
        return true;
      }
      throw new UnauthorizedException();
    }

    const result = super.canActivate(context);
    if (isObservable(result)) {
      return lastValueFrom(result);
    }
    return await result;
  }

  handleRequest(err: any, user: any, _info: any, ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();

    if (err || !user) {
      if (hasPublicAccessContext(req)) {
        return null;
      }
      throw err || new UnauthorizedException();
    }

    const requiresSession = this.reflector.getAllAndOverride<boolean>(
      REQUIRE_SESSION_AUTH_KEY,
      [ctx.getHandler(), ctx.getClass()],
    );
    if (requiresSession && user.authType !== JwtType.ACCESS) {
      this.logger.debug(
        `session-only endpoint ${ctx.getClass()?.name}.${ctx.getHandler()?.name} refused authType ${user.authType}`,
      );
      throw new ForbiddenException(
        'This action requires an interactive user session',
      );
    }

    if (user.oauth) {
      const required = this.reflector.getAllAndOverride<
        OAuthRouteScope | undefined
      >(OAUTH_SCOPE_KEY, [ctx.getHandler(), ctx.getClass()]);
      if (!required) {
        this.logger.warn(
          `oauth scope check: no @OAuthScope metadata on ${ctx.getClass()?.name}.${ctx.getHandler()?.name}`,
        );
        throw new ForbiddenException(
          'OAuth tokens cannot access this endpoint',
        );
      }
      const scopes: string[] = user.oauth.scopes ?? [];
      const satisfied =
        required === 'read'
          ? scopes.includes('read') || scopes.includes('write')
          : scopes.includes('write');
      if (!satisfied) {
        throw new ForbiddenException('insufficient_scope');
      }
    }

    this.setJoinedWorkspacesCookie(user, ctx);
    return user;
  }

  private setJoinedWorkspacesCookie(user: any, ctx: ExecutionContext) {
    if (!this.environmentService?.isCloud()) {
      return;
    }

    const req = ctx.switchToHttp().getRequest();
    const res = ctx.switchToHttp().getResponse();
    const workspaceId = user?.workspace?.id;
    if (!workspaceId || typeof res?.setCookie !== 'function') {
      return;
    }

    let workspaceIds: string[] = [];
    try {
      workspaceIds = req?.cookies?.joinedWorkspaces
        ? JSON.parse(req.cookies.joinedWorkspaces)
        : [];
    } catch {
      workspaceIds = [];
    }

    if (!workspaceIds.includes(workspaceId)) {
      workspaceIds.push(workspaceId);
    }

    res.setCookie('joinedWorkspaces', JSON.stringify(workspaceIds), {
      httpOnly: false,
      domain: '.' + this.environmentService.getSubdomainHost(),
      path: '/',
      expires: addDays(new Date(), 365),
      secure: this.environmentService.isHttps(),
    });
  }
}
