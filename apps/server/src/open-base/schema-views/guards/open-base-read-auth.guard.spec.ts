import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { OpenBaseReadAuthGuard } from './open-base-read-auth.guard';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';
import { OAUTH_SCOPE_KEY } from '../../../common/decorators/oauth-scope.decorator';
import { REQUIRE_SESSION_AUTH_KEY } from '../../../common/decorators/require-session-auth.decorator';
import { JwtType } from '../../../core/auth/dto/jwt-payload';

const handlerSentinel = () => 'handler';
const classSentinel = class TestController {};

interface MockReqOptions {
  cookies?: Record<string, string>;
  headers?: Record<string, string>;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
  user?: unknown;
}

function createHttpContext(reqOpts: MockReqOptions = {}) {
  const req: Record<string, any> = {
    cookies: reqOpts.cookies ?? {},
    headers: reqOpts.headers ?? {},
    body: reqOpts.body ?? {},
    query: reqOpts.query ?? {},
    user: reqOpts.user,
  };
  const res: Record<string, any> = {
    setCookie: jest.fn(),
  };

  const ctx = {
    getHandler: () => handlerSentinel,
    getClass: () => classSentinel,
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => res,
    }),
  } as unknown as ExecutionContext;

  return { ctx, req, res };
}

function createGuard(opts?: {
  isPublic?: boolean;
  oauthScope?: string;
  requireSession?: boolean;
}) {
  const reflector = {
    getAllAndOverride: jest.fn((key: string) => {
      if (key === IS_PUBLIC_KEY) return opts?.isPublic;
      if (key === OAUTH_SCOPE_KEY) return opts?.oauthScope;
      if (key === REQUIRE_SESSION_AUTH_KEY) return opts?.requireSession;
      return undefined;
    }),
  } as any;

  const guard = new OpenBaseReadAuthGuard(reflector);
  return { guard, reflector };
}

describe('OpenBaseReadAuthGuard', () => {
  describe('canActivate', () => {
    it('returns true immediately when route is marked @Public()', async () => {
      const { guard } = createGuard({ isPublic: true });
      const { ctx } = createHttpContext();

      await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });

    it('allows unauthenticated request with non-empty shareId and sets req.user = null', async () => {
      const { guard } = createGuard({ oauthScope: 'read' });
      const { ctx, req } = createHttpContext({
        body: { pageId: 'base123456', shareId: 'shr_abc123' },
      });

      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(req.user).toBeNull();
    });

    it('allows unauthenticated request with non-empty spaceSlug and sets req.user = null', async () => {
      const { guard } = createGuard({ oauthScope: 'read' });
      const { ctx, req } = createHttpContext({
        body: { pageId: 'base123456', spaceSlug: 'engineering' },
      });

      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(req.user).toBeNull();
    });

    it('throws UnauthorizedException when unauthenticated and neither shareId nor spaceSlug is provided', async () => {
      const { guard } = createGuard({ oauthScope: 'read' });
      const { ctx } = createHttpContext({
        body: { pageId: 'base123456' },
      });

      await expect(guard.canActivate(ctx)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('throws UnauthorizedException when unauthenticated and shareId is whitespace-only', async () => {
      const { guard } = createGuard({ oauthScope: 'read' });
      const { ctx } = createHttpContext({
        body: { pageId: 'base123456', shareId: '   ' },
      });

      await expect(guard.canActivate(ctx)).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('handleRequest', () => {
    it('returns authenticated session user payload when valid', () => {
      const { guard } = createGuard({ oauthScope: 'read' });
      const { ctx } = createHttpContext({
        cookies: { authToken: 'valid.jwt.token' },
      });
      const authPayload = {
        user: { id: 'user-1' },
        workspace: { id: 'ws-1' },
        authType: JwtType.ACCESS,
      };

      expect(guard.handleRequest(null, authPayload, null, ctx)).toBe(
        authPayload,
      );
    });

    it('allows OAuth user with read scope on @OAuthScope("read") endpoint', () => {
      const { guard } = createGuard({ oauthScope: 'read' });
      const { ctx } = createHttpContext({
        headers: { authorization: 'Bearer oauth.jwt' },
      });
      const oauthPayload = {
        user: { id: 'user-1' },
        workspace: { id: 'ws-1' },
        authType: JwtType.OAUTH_ACCESS,
        oauth: { grantId: 'grant-1', scopes: ['read'] },
      };

      expect(guard.handleRequest(null, oauthPayload, null, ctx)).toBe(
        oauthPayload,
      );
    });

    it('forbids OAuth user lacking read/write scope with insufficient_scope', () => {
      const { guard } = createGuard({ oauthScope: 'read' });
      const { ctx } = createHttpContext({
        headers: { authorization: 'Bearer oauth.jwt' },
      });
      const oauthPayload = {
        user: { id: 'user-1' },
        workspace: { id: 'ws-1' },
        authType: JwtType.OAUTH_ACCESS,
        oauth: { grantId: 'grant-1', scopes: [] },
      };

      expect(() => guard.handleRequest(null, oauthPayload, null, ctx)).toThrow(
        new ForbiddenException('insufficient_scope'),
      );
    });

    it('forbids OAuth user when endpoint has no @OAuthScope metadata', () => {
      const { guard } = createGuard({ oauthScope: undefined });
      const { ctx } = createHttpContext({
        headers: { authorization: 'Bearer oauth.jwt' },
      });
      const oauthPayload = {
        user: { id: 'user-1' },
        workspace: { id: 'ws-1' },
        authType: JwtType.OAUTH_ACCESS,
        oauth: { grantId: 'grant-1', scopes: ['read', 'write'] },
      };

      expect(() => guard.handleRequest(null, oauthPayload, null, ctx)).toThrow(
        ForbiddenException,
      );
    });

    it('downgrades to null user instead of throwing when stale cookie fails and shareId is present', () => {
      const { guard } = createGuard({ oauthScope: 'read' });
      const { ctx } = createHttpContext({
        cookies: { authToken: 'expired.jwt' },
        body: { pageId: 'base123456', shareId: 'public_key' },
      });

      expect(
        guard.handleRequest(
          new UnauthorizedException('jwt expired'),
          null,
          null,
          ctx,
        ),
      ).toBeNull();
    });

    it('rethrows UnauthorizedException when token validation fails and no public context exists', () => {
      const { guard } = createGuard({ oauthScope: 'read' });
      const { ctx } = createHttpContext({
        headers: { authorization: 'Bearer invalid.jwt' },
        body: { pageId: 'base123456' },
      });

      expect(() =>
        guard.handleRequest(
          new UnauthorizedException('invalid signature'),
          null,
          null,
          ctx,
        ),
      ).toThrow(UnauthorizedException);
    });
  });
});
