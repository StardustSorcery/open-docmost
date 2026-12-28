import { Module } from '@nestjs/common';
import { TokenModule } from '../../core/auth/token.module';
import { CommentModule } from '../../core/comment/comment.module';
import { PageModule } from '../../core/page/page.module';
import { SearchModule } from '../../core/search/search.module';
import { SpaceModule } from '../../core/space/space.module';
import { WorkspaceModule } from '../../core/workspace/workspace.module';
import { OpenApiKeyModule } from '../api-key/open-api-key.module';
import { OpenOAuthModule } from '../oauth/open-oauth.module';
import { OpenMcpController } from './controllers/open-mcp.controller';
import { OpenMcpAuthService } from './services/open-mcp-auth.service';
import { OpenMcpBaseToolsService } from './services/open-mcp-base-tools.service';
import { OpenMcpServerFactory } from './services/open-mcp-server.factory';
import { OpenMcpToolsService } from './services/open-mcp-tools.service';

@Module({
  imports: [
    PageModule,
    SpaceModule,
    CommentModule,
    SearchModule,
    WorkspaceModule,
    TokenModule,
    OpenApiKeyModule,
    OpenOAuthModule,
  ],
  controllers: [OpenMcpController],
  providers: [
    OpenMcpAuthService,
    OpenMcpBaseToolsService,
    OpenMcpToolsService,
    OpenMcpServerFactory,
  ],
  exports: [
    OpenMcpAuthService,
    OpenMcpBaseToolsService,
    OpenMcpToolsService,
    OpenMcpServerFactory,
  ],
})
export class OpenMcpServerModule {}
