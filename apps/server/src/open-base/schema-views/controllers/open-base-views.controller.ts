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
  IBaseViewDeleteResponse,
  IBaseViewMutationResponse,
} from '../../open-base.interfaces';
import {
  CreateBaseViewDto,
  DeleteBaseViewDto,
  UpdateBaseViewDto,
} from '../dto/open-base-schema-views.dto';
import { OpenBaseViewsService } from '../services/open-base-views.service';

@Controller('bases/views')
@UseGuards(JwtAuthGuard)
export class OpenBaseViewsController {
  constructor(private readonly viewsService: OpenBaseViewsService) {}

  @Post('create')
  @HttpCode(HttpStatus.OK)
  @OAuthScope('write')
  async createView(
    @Body() dto: CreateBaseViewDto,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ): Promise<IBaseViewMutationResponse> {
    return this.viewsService.createView(user, workspace, dto);
  }

  @Post('update')
  @HttpCode(HttpStatus.OK)
  @OAuthScope('write')
  async updateView(
    @Body() dto: UpdateBaseViewDto,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ): Promise<IBaseViewMutationResponse> {
    return this.viewsService.updateView(user, workspace, dto);
  }

  @Post('delete')
  @HttpCode(HttpStatus.OK)
  @OAuthScope('write')
  async deleteView(
    @Body() dto: DeleteBaseViewDto,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ): Promise<IBaseViewDeleteResponse> {
    return this.viewsService.deleteView(user, workspace, dto);
  }
}
