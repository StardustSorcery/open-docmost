import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RequireSessionAuth } from '../../../common/decorators/require-session-auth.decorator';
import { AuthUser } from '../../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../../common/decorators/auth-workspace.decorator';
import { OpenApiKeyService } from '../services/open-api-key.service';
import {
  CreateApiKeyDto,
  ListApiKeysDto,
  RevokeApiKeyDto,
  UpdateApiKeyDto,
} from '../dto/open-api-key.dto';

@Controller('api-keys')
@UseGuards(JwtAuthGuard)
@RequireSessionAuth()
export class OpenApiKeyController {
  constructor(private readonly openApiKeyService: OpenApiKeyService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async listApiKeys(
    @Body() dto: ListApiKeysDto,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ) {
    return this.openApiKeyService.listApiKeys(user, workspace, dto);
  }

  @Post('create')
  @HttpCode(HttpStatus.OK)
  async createApiKey(
    @Body() dto: CreateApiKeyDto,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ) {
    return this.openApiKeyService.createApiKey(user, workspace, dto);
  }

  @Post('update')
  @HttpCode(HttpStatus.OK)
  async updateApiKey(
    @Body() dto: UpdateApiKeyDto,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ) {
    return this.openApiKeyService.updateApiKey(user, workspace, dto);
  }

  @Post('revoke')
  @HttpCode(HttpStatus.OK)
  async revokeApiKey(
    @Body() dto: RevokeApiKeyDto,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ) {
    return this.openApiKeyService.revokeApiKey(user, workspace, dto);
  }
}
