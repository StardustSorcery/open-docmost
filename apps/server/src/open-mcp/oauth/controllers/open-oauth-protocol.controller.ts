import {
  Controller,
  Get,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import { FastifyReply, FastifyRequest } from 'fastify';
import { Public } from '../../../common/decorators/public.decorator';
import { SkipTransform } from '../../../common/decorators/skip-transform.decorator';
import { DomainService } from '../../../integrations/environment/domain.service';
import { EnvironmentService } from '../../../integrations/environment/environment.service';
import {
  ALL_NAMED_THROTTLERS_SKIPPED,
  OAUTH_REGISTER_THROTTLER,
  OAUTH_TOKEN_THROTTLER,
} from '../../../integrations/throttle/throttler-names';
import {
  OAuthProtocolException,
  OpenOAuthService,
} from '../services/open-oauth.service';

function extractProtocolBody(req: FastifyRequest): Record<string, unknown> {
  const body = req.body;
  if (typeof body === 'object' && body !== null && !Buffer.isBuffer(body)) {
    return body as Record<string, unknown>;
  }
  if (typeof body === 'string') {
    return Object.fromEntries(new URLSearchParams(body));
  }
  if (Buffer.isBuffer(body)) {
    return Object.fromEntries(new URLSearchParams(body.toString('utf8')));
  }
  return {};
}

@Public()
@SkipTransform()
@Controller('oauth')
export class OpenOAuthProtocolController {
  constructor(
    private readonly openOAuthService: OpenOAuthService,
    private readonly domainService: DomainService,
    private readonly environmentService: EnvironmentService,
  ) {}

  @Public()
  @SkipTransform()
  @Get('authorize')
  authorizeRedirect(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    const baseUrl = this.resolveBaseUrl(req);
    const querySuffix = this.extractRawQuerySuffix(req);
    return reply
      .status(HttpStatus.FOUND)
      .redirect(`${baseUrl}/oauth/consent${querySuffix}`);
  }

  @Public()
  @SkipTransform()
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({
    ...ALL_NAMED_THROTTLERS_SKIPPED,
    [OAUTH_REGISTER_THROTTLER]: false,
  })
  @Post('register')
  async register(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    try {
      const workspaceId = (req.raw as any)?.workspaceId as string | undefined;
      const body = extractProtocolBody(req);
      const result = await this.openOAuthService.registerClient(
        workspaceId,
        body,
      );
      reply.status(HttpStatus.CREATED);
      return result;
    } catch (err) {
      return this.handleProtocolError(err, reply);
    }
  }

  @Public()
  @SkipTransform()
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({
    ...ALL_NAMED_THROTTLERS_SKIPPED,
    [OAUTH_TOKEN_THROTTLER]: false,
  })
  @Post('token')
  async token(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    reply.header('Cache-Control', 'no-store');
    reply.header('Pragma', 'no-cache');

    try {
      const workspaceId = (req.raw as any)?.workspaceId as string | undefined;
      const body = extractProtocolBody(req);
      const authHeader = req.headers?.authorization;
      const result = await this.openOAuthService.exchangeToken(
        workspaceId,
        body,
        authHeader,
      );
      reply.status(HttpStatus.OK);
      return result;
    } catch (err) {
      return this.handleProtocolError(err, reply);
    }
  }

  @Public()
  @SkipTransform()
  @Post('revoke')
  async revoke(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    try {
      const workspaceId = (req.raw as any)?.workspaceId as string | undefined;
      const body = extractProtocolBody(req);
      const authHeader = req.headers?.authorization;
      const result = await this.openOAuthService.revokeToken(
        workspaceId,
        body,
        authHeader,
      );
      reply.status(HttpStatus.OK);
      return result;
    } catch (err) {
      return this.handleProtocolError(err, reply);
    }
  }

  private handleProtocolError(err: unknown, reply: FastifyReply) {
    if (err instanceof OAuthProtocolException) {
      reply.status(err.statusCode);
      return err.toJSON();
    }
    throw err;
  }

  private resolveBaseUrl(req: FastifyRequest): string {
    const workspace = (req.raw as any)?.workspace;
    const raw = workspace
      ? this.domainService.getWorkspaceUrl(workspace)
      : this.environmentService.getAppUrl();
    return raw.replace(/\/+$/, '');
  }

  private extractRawQuerySuffix(req: FastifyRequest): string {
    const rawUrl = req.raw?.url ?? req.url ?? '';
    const qIndex = rawUrl.indexOf('?');
    if (qIndex !== -1) {
      return rawUrl.slice(qIndex);
    }

    const queryObj = req.query as Record<string, unknown> | undefined;
    if (queryObj && typeof queryObj === 'object') {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(queryObj)) {
        if (typeof value === 'string') {
          params.set(key, value);
        }
      }
      const serialized = params.toString();
      if (serialized.length > 0) {
        return `?${serialized}`;
      }
    }

    return '';
  }
}
