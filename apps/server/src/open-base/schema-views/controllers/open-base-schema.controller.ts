import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { User, Workspace } from '@docmost/db/types/entity.types';
import { AuthUser } from '../../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../../common/decorators/auth-workspace.decorator';
import { OAuthScope } from '../../../common/decorators/oauth-scope.decorator';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import type {
  IBaseConvertResponse,
  IBaseCreateResponse,
  IBaseInfoResponse,
} from '../../open-base.interfaces';
import {
  ConvertPageToBaseDto,
  CreateBaseDto,
  GetBaseInfoDto,
} from '../dto/open-base-schema-views.dto';
import { OpenBaseReadAuthGuard } from '../guards/open-base-read-auth.guard';
import { OpenBaseSchemaService } from '../services/open-base-schema.service';

@Controller('bases')
export class OpenBaseSchemaController {
  constructor(private readonly schemaService: OpenBaseSchemaService) {}

  @Post('create')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @OAuthScope('write')
  async createBase(
    @Body() dto: CreateBaseDto,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ): Promise<IBaseCreateResponse> {
    return this.schemaService.createBase(user, workspace, dto);
  }

  @Post('convert')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @OAuthScope('write')
  async convertPageToBase(
    @Body() dto: ConvertPageToBaseDto,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ): Promise<IBaseConvertResponse> {
    return this.schemaService.convertPageToBase(user, workspace, dto);
  }

  @Post('info')
  @HttpCode(HttpStatus.OK)
  @UseGuards(OpenBaseReadAuthGuard)
  @OAuthScope('read')
  async getBaseInfo(
    @Body() dto: GetBaseInfoDto,
    @AuthWorkspace() workspace: Workspace,
    @Req() req: FastifyRequest,
  ): Promise<IBaseInfoResponse> {
    const reqUser: User | null = (req as any)?.user?.user ?? null;
    return this.schemaService.getBaseInfo(reqUser, workspace, dto);
  }
}
