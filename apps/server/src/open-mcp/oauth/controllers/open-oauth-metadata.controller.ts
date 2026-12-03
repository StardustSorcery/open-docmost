import { Controller, Get, Req } from '@nestjs/common';
import { FastifyRequest } from 'fastify';
import { Public } from '../../../common/decorators/public.decorator';
import { SkipTransform } from '../../../common/decorators/skip-transform.decorator';
import { DomainService } from '../../../integrations/environment/domain.service';
import { EnvironmentService } from '../../../integrations/environment/environment.service';
import { MCP_SCOPES } from '../../open-mcp.interfaces';

@Public()
@SkipTransform()
@Controller('.well-known')
export class OpenOAuthMetadataController {
  constructor(
    private readonly domainService: DomainService,
    private readonly environmentService: EnvironmentService,
  ) {}

  @Public()
  @SkipTransform()
  @Get('oauth-protected-resource')
  getProtectedResourceMetadata(@Req() req: FastifyRequest) {
    const baseUrl = this.resolveBaseUrl(req);
    return {
      resource: baseUrl,
      authorization_servers: [baseUrl],
      scopes_supported: [...MCP_SCOPES],
      bearer_methods_supported: ['header'],
      resource_name: 'Docmost',
    };
  }

  @Public()
  @SkipTransform()
  @Get('oauth-protected-resource/mcp')
  getMcpProtectedResourceMetadata(@Req() req: FastifyRequest) {
    const baseUrl = this.resolveBaseUrl(req);
    return {
      resource: `${baseUrl}/mcp`,
      authorization_servers: [baseUrl],
      scopes_supported: [...MCP_SCOPES],
      bearer_methods_supported: ['header'],
      resource_name: 'Docmost MCP',
    };
  }

  @Public()
  @SkipTransform()
  @Get('oauth-authorization-server')
  getAuthorizationServerMetadata(@Req() req: FastifyRequest) {
    const baseUrl = this.resolveBaseUrl(req);
    return {
      issuer: baseUrl,
      authorization_endpoint: `${baseUrl}/api/oauth/authorize`,
      token_endpoint: `${baseUrl}/api/oauth/token`,
      registration_endpoint: `${baseUrl}/api/oauth/register`,
      revocation_endpoint: `${baseUrl}/api/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: [
        'none',
        'client_secret_post',
        'client_secret_basic',
      ],
      revocation_endpoint_auth_methods_supported: [
        'none',
        'client_secret_post',
        'client_secret_basic',
      ],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: [...MCP_SCOPES],
    };
  }

  private resolveBaseUrl(req: FastifyRequest): string {
    const workspace = (req.raw as any)?.workspace;
    const raw = workspace
      ? this.domainService.getWorkspaceUrl(workspace)
      : this.environmentService.getAppUrl();
    return raw.replace(/\/+$/, '');
  }
}
