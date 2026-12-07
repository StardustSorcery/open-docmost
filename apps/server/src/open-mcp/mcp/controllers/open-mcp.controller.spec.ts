import { Reflector } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test, TestingModule } from '@nestjs/testing';
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from '@modelcontextprotocol/server';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';
import { SKIP_TRANSFORM_KEY } from '../../../common/decorators/skip-transform.decorator';
import { JwtType } from '../../../core/auth/dto/jwt-payload';
import { DomainService } from '../../../integrations/environment/domain.service';
import { McpAuthContext } from '../../open-mcp.interfaces';
import { OpenMcpAuthService } from '../services/open-mcp-auth.service';
import { OpenMcpServerFactory } from '../services/open-mcp-server.factory';
import { OpenMcpToolsService } from '../services/open-mcp-tools.service';
import { OPEN_MCP_TOOL_DEFINITIONS } from '../tools/open-mcp-tools.schemas';
import { OpenMcpController } from './open-mcp.controller';

const WORKSPACE_ID = '01950000-0000-7000-8000-000000000001';
const USER_ID = '01950000-0000-7000-8000-000000000002';
const BASE_URL = 'https://docs.example.com';

function createAuthContext(
  overrides: Partial<McpAuthContext> = {},
): McpAuthContext {
  return {
    user: {
      id: USER_ID,
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      role: 'admin',
      workspaceId: WORKSPACE_ID,
      locale: 'en',
      timezone: 'UTC',
    } as any,
    workspace: {
      id: WORKSPACE_ID,
      name: 'Acme Docs',
      hostname: 'acme',
    } as any,
    authType: JwtType.OAUTH_ACCESS,
    scopes: ['read', 'write'],
    token: 'valid-bearer-token',
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    clientId: '01950000-0000-7000-8000-000000000005',
    grantId: '01950000-0000-7000-8000-000000000004',
    ...overrides,
  };
}

describe('OpenMcpController (Streamable HTTP /mcp)', () => {
  let app: NestFastifyApplication;
  let authService: { authenticate: jest.Mock };
  let toolsService: OpenMcpToolsService;

  beforeEach(async () => {
    authService = {
      authenticate: jest.fn().mockResolvedValue({
        ok: true,
        authContext: createAuthContext(),
      }),
    };

    const domainServiceMock = {
      getWorkspaceUrl: jest.fn().mockReturnValue(BASE_URL),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [OpenMcpController],
      providers: [
        OpenMcpServerFactory,
        {
          provide: OpenMcpAuthService,
          useValue: authService,
        },
        {
          provide: OpenMcpToolsService,
          useFactory: () =>
            new OpenMcpToolsService(
              {} as any,
              {} as any,
              {} as any,
              {} as any,
              {} as any,
              {} as any,
              {} as any,
              {} as any,
              {} as any,
              {} as any,
              {} as any,
              {} as any,
              {} as any,
              {} as any,
              {} as any,
              domainServiceMock as unknown as DomainService,
              { log: jest.fn() } as any,
            ),
        },
      ],
    }).compile();

    toolsService = moduleRef.get(OpenMcpToolsService);
    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  it('decorates OpenMcpController with @Public() and @SkipTransform()', () => {
    const reflector = new Reflector();
    expect(reflector.get<boolean>(IS_PUBLIC_KEY, OpenMcpController)).toBe(true);
    expect(reflector.get<boolean>(SKIP_TRANSFORM_KEY, OpenMcpController)).toBe(
      true,
    );
  });

  describe('Authentication enforcement on all methods', () => {
    it('returns 401 with WWW-Authenticate header when POST /mcp fails auth', async () => {
      authService.authenticate.mockResolvedValueOnce({
        ok: false,
        status: 401,
        headers: {
          'WWW-Authenticate': `Bearer resource_metadata="${BASE_URL}/.well-known/oauth-protected-resource/mcp"`,
        },
        body: {
          error: 'unauthorized',
          error_description: 'Bearer token required',
        },
      });

      const res = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        payload: { jsonrpc: '2.0', id: 1, method: 'ping' },
      });

      expect(res.statusCode).toBe(401);
      expect(res.headers['www-authenticate']).toBe(
        `Bearer resource_metadata="${BASE_URL}/.well-known/oauth-protected-resource/mcp"`,
      );
      expect(res.json()).toEqual({
        error: 'unauthorized',
        error_description: 'Bearer token required',
      });
    });

    it('enforces auth BEFORE returning 405 on GET /mcp and DELETE /mcp', async () => {
      authService.authenticate.mockResolvedValue({
        ok: false,
        status: 403,
        body: {
          error: 'mcp_disabled',
          error_description: 'MCP server is disabled for this workspace',
        },
      });

      const getRes = await app.inject({ method: 'GET', url: '/mcp' });
      const delRes = await app.inject({ method: 'DELETE', url: '/mcp' });

      expect(getRes.statusCode).toBe(403);
      expect(getRes.json().error).toBe('mcp_disabled');
      expect(delRes.statusCode).toBe(403);
      expect(delRes.json().error).toBe('mcp_disabled');
    });
  });

  describe('GET /mcp and DELETE /mcp (stateless 405)', () => {
    it('returns 405 Method Not Allowed with Allow: POST on authenticated GET /mcp', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/mcp',
        headers: { authorization: 'Bearer valid-bearer-token' },
      });

      expect(res.statusCode).toBe(405);
      expect(res.headers['allow']).toBe('POST');
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.json()).toEqual({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Method not allowed.' },
        id: null,
      });
    });

    it('returns 405 Method Not Allowed with Allow: POST on authenticated DELETE /mcp', async () => {
      const res = await app.inject({
        method: 'DELETE',
        url: '/mcp',
        headers: { authorization: 'Bearer valid-bearer-token' },
      });

      expect(res.statusCode).toBe(405);
      expect(res.headers['allow']).toBe('POST');
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.json()).toEqual({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Method not allowed.' },
        id: null,
      });
    });
  });

  describe('POST /mcp JSON-RPC Streamable HTTP protocol', () => {
    const mcpHeaders = {
      authorization: 'Bearer valid-bearer-token',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    };

    it('handles JSON-RPC initialize statelessly (no mcp-session-id header)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: mcpHeaders,
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'claude-code', version: '1.0.0' },
          },
        },
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.headers['mcp-session-id']).toBeUndefined();

      const body = res.json();
      expect(body.jsonrpc).toBe('2.0');
      expect(body.id).toBe(1);
      expect(body.result.serverInfo).toEqual({
        name: 'docmost',
        version: '0.97.0',
      });
      expect(body.result.capabilities.tools).toBeDefined();
    });

    it('returns 202 Accepted for notifications/initialized', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: mcpHeaders,
        payload: {
          jsonrpc: '2.0',
          method: 'notifications/initialized',
        },
      });

      expect(res.statusCode).toBe(202);
    });

    it('propagates 406 Not Acceptable when client omits required Accept media types', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: 'Bearer valid-bearer-token',
          'content-type': 'application/json',
          accept: 'application/json',
        },
        payload: {
          jsonrpc: '2.0',
          id: 99,
          method: 'tools/list',
          params: {},
        },
      });

      expect(res.statusCode).toBe(406);
    });

    it('handles tools/list and returns all 20 Docmost MCP tools', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: mcpHeaders,
        payload: {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/list',
          params: {},
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.result.tools).toHaveLength(20);
      const returnedNames = body.result.tools.map((t: any) => t.name);
      expect(returnedNames).toEqual(
        OPEN_MCP_TOOL_DEFINITIONS.map((d) => d.name),
      );
    });

    it('handles tools/call for get_current_user over WebStandardStreamableHTTPServerTransport', async () => {
      const executeSpy = jest.spyOn(toolsService, 'executeTool');

      const res = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: mcpHeaders,
        payload: {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'get_current_user',
            arguments: {},
          },
        },
      });

      expect(res.statusCode).toBe(200);
      expect(executeSpy).toHaveBeenCalledTimes(1);
      const body = res.json();
      expect(body.result.isError).toBeUndefined();
      const text = body.result.content[0].text;
      expect(text).toContain('Ada Lovelace');
      expect(text).toContain('ada@example.com');
      expect(text).toContain('Acme Docs');
      expect(text).toContain(BASE_URL);
    });

    it('blocks write tools with isError: true insufficient_scope over HTTP when OAuth token is read-only', async () => {
      authService.authenticate.mockResolvedValueOnce({
        ok: true,
        authContext: createAuthContext({ scopes: ['read'] }),
      });

      const res = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: mcpHeaders,
        payload: {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'create_space',
            arguments: { name: 'Engineering' },
          },
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.result).toEqual({
        isError: true,
        content: [
          {
            type: 'text',
            text: "Error (insufficient_scope): Tool 'create_space' requires the 'write' scope, but this connection is authorized in read-only mode.",
          },
        ],
      });
    });

    it('handles MCP 2026-07-28 single-POST server/discover, tools/list, and tools/call without 400 fallback', async () => {
      const modernMeta = {
        [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
        [CLIENT_CAPABILITIES_META_KEY]: {},
        [CLIENT_INFO_META_KEY]: {
          name: 'Google Antigravity',
          version: '2.0.0',
        },
      };

      const discoverRes = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          ...mcpHeaders,
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'server/discover',
        },
        payload: {
          jsonrpc: '2.0',
          id: 101,
          method: 'server/discover',
          params: { _meta: modernMeta },
        },
      });

      expect(discoverRes.statusCode).toBe(200);
      expect(discoverRes.headers['content-type']).toContain('application/json');
      const discoverBody = discoverRes.json();
      expect(discoverBody.result.supportedVersions).toContain('2026-07-28');
      expect(discoverBody.result.capabilities.tools).toBeDefined();

      const listRes = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          ...mcpHeaders,
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'tools/list',
        },
        payload: {
          jsonrpc: '2.0',
          id: 102,
          method: 'tools/list',
          params: { _meta: modernMeta },
        },
      });

      expect(listRes.statusCode).toBe(200);
      expect(listRes.headers['content-type']).toContain('application/json');
      const listBody = listRes.json();
      expect(listBody.result.tools).toHaveLength(20);
      expect(listBody.result.tools.map((t: any) => t.name)).toEqual(
        OPEN_MCP_TOOL_DEFINITIONS.map((d) => d.name),
      );

      const callRes = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          ...mcpHeaders,
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'tools/call',
          'mcp-name': 'get_current_user',
        },
        payload: {
          jsonrpc: '2.0',
          id: 103,
          method: 'tools/call',
          params: {
            name: 'get_current_user',
            arguments: {},
            _meta: modernMeta,
          },
        },
      });

      expect(callRes.statusCode).toBe(200);
      expect(callRes.headers['content-type']).toContain('application/json');
      const callBody = callRes.json();
      expect(callBody.result.isError).toBeUndefined();
      expect(callBody.result.content[0].text).toContain('Ada Lovelace');
    });

    it('preserves backwards compatibility with 2025-11-25 initialize handshake', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: mcpHeaders,
        payload: {
          jsonrpc: '2.0',
          id: 201,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'antigravity-legacy', version: '1.0.0' },
          },
        },
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('application/json');
      const body = res.json();
      expect(body.result.protocolVersion).toBe('2025-11-25');
      expect(body.result.serverInfo).toEqual({
        name: 'docmost',
        version: '0.97.0',
      });
    });
  });
});
