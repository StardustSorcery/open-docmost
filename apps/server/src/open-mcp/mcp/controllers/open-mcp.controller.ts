import { Controller, Delete, Get, Post, Req, Res } from '@nestjs/common';
import {
  createMcpHandler,
  isLegacyRequest,
  McpServer,
  WebStandardStreamableHTTPServerTransport,
} from '@modelcontextprotocol/server';
import { FastifyReply, FastifyRequest } from 'fastify';
import { Public } from '../../../common/decorators/public.decorator';
import { SkipTransform } from '../../../common/decorators/skip-transform.decorator';
import {
  isMcpAuthFailure,
  McpAuthFailure,
  OpenMcpAuthService,
} from '../services/open-mcp-auth.service';
import { OpenMcpServerFactory } from '../services/open-mcp-server.factory';

@Public()
@SkipTransform()
@Controller('mcp')
export class OpenMcpController {
  constructor(
    private readonly openMcpAuthService: OpenMcpAuthService,
    private readonly openMcpServerFactory: OpenMcpServerFactory,
  ) {}

  @Post()
  async handlePost(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    const authResult = await this.openMcpAuthService.authenticate(req);
    if (isMcpAuthFailure(authResult)) {
      return this.sendAuthFailure(reply, authResult);
    }

    const { authContext } = authResult;
    const webRequest = this.buildWebRequest(req);
    const authInfo = {
      token: authContext.token,
      clientId:
        authContext.clientId ?? authContext.apiKeyId ?? authContext.user.id,
      scopes: authContext.scopes,
      expiresAt: authContext.expiresAt ?? Math.floor(Date.now() / 1000) + 3600,
    };

    const legacy = await isLegacyRequest(webRequest, req.body);
    if (!legacy) {
      let modernServer: McpServer | undefined;
      const handler = createMcpHandler(
        () => {
          modernServer = this.openMcpServerFactory.createServer(authContext);
          return modernServer;
        },
        { legacy: 'reject' },
      );

      try {
        const webResponse = await handler.fetch(webRequest, {
          parsedBody: req.body,
          authInfo,
        });
        return await this.sendWebResponse(reply, webResponse);
      } finally {
        await handler.close().catch(() => undefined);
        await modernServer?.close().catch(() => undefined);
      }
    }

    const server = this.openMcpServerFactory.createServer(authContext);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    try {
      await server.connect(transport);
      const webResponse = await transport.handleRequest(webRequest, {
        parsedBody: req.body,
        authInfo,
      });
      return await this.sendWebResponse(reply, webResponse);
    } finally {
      await transport.close().catch(() => undefined);
      await server.close().catch(() => undefined);
    }
  }

  private async sendWebResponse(reply: FastifyReply, webResponse: Response) {
    webResponse.headers.forEach((value, key) => {
      reply.header(key, value);
    });

    const responseText = await webResponse.text();
    if (responseText.length > 0) {
      return reply.status(webResponse.status).send(responseText);
    }
    return reply.status(webResponse.status).send();
  }

  @Get()
  async handleGet(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    return this.handleMethodNotAllowed(req, reply);
  }

  @Delete()
  async handleDelete(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    return this.handleMethodNotAllowed(req, reply);
  }

  private async handleMethodNotAllowed(
    req: FastifyRequest,
    reply: FastifyReply,
  ) {
    const authResult = await this.openMcpAuthService.authenticate(req);
    if (isMcpAuthFailure(authResult)) {
      return this.sendAuthFailure(reply, authResult);
    }

    return reply
      .header('Allow', 'POST')
      .header('Content-Type', 'application/json')
      .status(405)
      .send({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Method not allowed.',
        },
        id: null,
      });
  }

  private sendAuthFailure(reply: FastifyReply, failure: McpAuthFailure) {
    if (failure.headers) {
      for (const [key, value] of Object.entries(failure.headers)) {
        reply.header(key, value);
      }
    }
    return reply
      .header('Content-Type', 'application/json')
      .status(failure.status)
      .send(failure.body);
  }

  private buildWebRequest(req: FastifyRequest): Request {
    const forwardedProto = req.headers['x-forwarded-proto'];
    const protocol =
      (typeof forwardedProto === 'string'
        ? forwardedProto.split(',')[0]?.trim()
        : undefined) ||
      req.protocol ||
      'http';
    const host = req.headers.host || 'localhost';
    const path = req.url || '/mcp';
    const fullUrl = `${protocol}://${host}${path.startsWith('/') ? path : `/${path}`}`;

    const headers = new Headers();
    for (const [key, rawValue] of Object.entries(req.headers)) {
      if (rawValue === undefined || key.toLowerCase() === 'content-length') {
        continue;
      }
      if (Array.isArray(rawValue)) {
        for (const item of rawValue) {
          headers.append(key, item);
        }
      } else {
        headers.set(key, rawValue);
      }
    }

    if (!headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }

    const bodyText =
      typeof req.body === 'string'
        ? req.body
        : req.body !== undefined
          ? JSON.stringify(req.body)
          : '';

    return new Request(fullUrl, {
      method: 'POST',
      headers,
      body: bodyText,
    });
  }
}
