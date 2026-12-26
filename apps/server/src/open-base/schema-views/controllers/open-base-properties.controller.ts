import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { User, Workspace } from '@docmost/db/types/entity.types';
import { AuthUser } from '../../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../../common/decorators/auth-workspace.decorator';
import { OAuthScope } from '../../../common/decorators/oauth-scope.decorator';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import type {
  IBasePropertyDeleteResponse,
  IBasePropertyMoveResponse,
  IBasePropertyMutationResponse,
} from '../../open-base.interfaces';
import {
  CreateBasePropertyDto,
  DeleteBasePropertyDto,
  MoveBasePropertyDto,
  UpdateBasePropertyDto,
} from '../dto/open-base-schema-views.dto';
import { OpenBaseSchemaService } from '../services/open-base-schema.service';

@Controller('bases/properties')
@UseGuards(JwtAuthGuard)
export class OpenBasePropertiesController {
  constructor(private readonly schemaService: OpenBaseSchemaService) {}

  @Post('create')
  @HttpCode(HttpStatus.OK)
  @OAuthScope('write')
  async createProperty(
    @Body() dto: CreateBasePropertyDto,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ): Promise<IBasePropertyMutationResponse> {
    return this.schemaService.createProperty(user, workspace, dto);
  }

  @Post('update')
  @HttpCode(HttpStatus.OK)
  @OAuthScope('write')
  async updateProperty(
    @Body() dto: UpdateBasePropertyDto,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ): Promise<IBasePropertyMutationResponse> {
    return this.schemaService.updateProperty(user, workspace, dto);
  }

  @Post('move')
  @HttpCode(HttpStatus.OK)
  @OAuthScope('write')
  async moveProperty(
    @Body() dto: MoveBasePropertyDto,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ): Promise<IBasePropertyMoveResponse> {
    return this.schemaService.moveProperty(user, workspace, dto);
  }

  @Post('delete')
  @HttpCode(HttpStatus.OK)
  @OAuthScope('write')
  async deleteProperty(
    @Body() dto: DeleteBasePropertyDto,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ): Promise<IBasePropertyDeleteResponse> {
    return this.schemaService.deleteProperty(user, workspace, dto);
  }
}
