import { Module } from '@nestjs/common';
import { OpenApiKeyModule } from './api-key/open-api-key.module';
import { OpenMcpServerModule } from './mcp/open-mcp-server.module';
import { OpenOAuthModule } from './oauth/open-oauth.module';

@Module({
  imports: [OpenApiKeyModule, OpenOAuthModule, OpenMcpServerModule],
  exports: [OpenApiKeyModule, OpenOAuthModule, OpenMcpServerModule],
})
export class OpenMcpModule {}
