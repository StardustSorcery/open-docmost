import {
  Body,
  Controller,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  Injectable,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { User, Workspace } from '@docmost/db/types/entity.types';
import { AuthUser } from '../../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../../common/decorators/auth-workspace.decorator';
import { OAuthScope } from '../../../common/decorators/oauth-scope.decorator';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { extractBearerTokenFromHeader } from '../../../common/helpers';
import {
  IBaseRowByBodyPageResponse,
  IBaseRowEnsurePageResponse,
  IBaseRowMutationResponse,
  IBaseRowPageContentResponse,
  IBaseRowsDeleteResponse,
  IBaseRowsQueryResponse,
} from '../../open-base.interfaces';
import {
  CreateBaseRowDto,
  DeleteBaseRowsDto,
  EnsureBaseRowPageDto,
  GetBaseRowByBodyPageDto,
  GetBaseRowPageContentDto,
  MoveBaseRowDto,
  QueryBaseRowsDto,
  UpdateBaseRowCellsDto,
} from '../dto/open-base-rows-export.dto';
import { OpenBaseRowsService } from '../services/open-base-rows.service';

export const OptionalAuthUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): User | null => {
    const request = ctx.switchToHttp().getRequest();
    return request?.user?.user ?? null;
  },
);

function hasPublicReadContext(req: any): boolean {
  const body = req?.body;
  if (typeof body !== 'object' || body === null) {
    return false;
  }
  const hasShare =
    typeof body.shareId === 'string' && body.shareId.trim().length > 0;
  const hasSpace =
    typeof body.spaceSlug === 'string' && body.spaceSlug.trim().length > 0;
  return hasShare || hasSpace;
}

/**
 * Dual authenticated + public-share/public-space read guard for `/rows/query`
 * and `/export-csv`, implemented cleanly inside `rows-export/` without
 * cross-slice imports.
 */
@Injectable()
export class OpenBaseRowsReadAuthGuard extends JwtAuthGuard {
  override async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context
      .switchToHttp()
      .getRequest<FastifyRequest & { user?: any }>();
    const hasCredentials = Boolean(
      (req as any)?.cookies?.authToken || extractBearerTokenFromHeader(req),
    );

    if (!hasCredentials) {
      if (hasPublicReadContext(req)) {
        req.user = null;
        return true;
      }
      throw new UnauthorizedException();
    }

    return (await super.canActivate(context)) as boolean;
  }

  override handleRequest(
    err: any,
    user: any,
    info: any,
    ctx: ExecutionContext,
  ) {
    if (err instanceof ForbiddenException) {
      throw err;
    }

    if (err || !user) {
      const req = ctx.switchToHttp().getRequest();
      if (hasPublicReadContext(req)) {
        return null;
      }
      throw err || new UnauthorizedException();
    }

    return super.handleRequest(err, user, info, ctx);
  }
}

@Controller('bases/rows')
export class OpenBaseRowsController {
  constructor(private readonly rowsService: OpenBaseRowsService) {}

  @UseGuards(OpenBaseRowsReadAuthGuard)
  @OAuthScope('read')
  @HttpCode(HttpStatus.OK)
  @Post('query')
  async queryRows(
    @Body() dto: QueryBaseRowsDto,
    @AuthWorkspace() workspace: Workspace,
    @OptionalAuthUser() user: User | null,
  ): Promise<IBaseRowsQueryResponse> {
    return this.rowsService.queryRows(dto, workspace, user);
  }

  @UseGuards(JwtAuthGuard)
  @OAuthScope('write')
  @HttpCode(HttpStatus.OK)
  @Post('create')
  async createRow(
    @Body() dto: CreateBaseRowDto,
    @AuthWorkspace() workspace: Workspace,
    @AuthUser() user: User,
  ): Promise<IBaseRowMutationResponse> {
    return this.rowsService.createRow(dto, workspace, user);
  }

  @UseGuards(JwtAuthGuard)
  @OAuthScope('write')
  @HttpCode(HttpStatus.OK)
  @Post('update-cells')
  async updateCells(
    @Body() dto: UpdateBaseRowCellsDto,
    @AuthWorkspace() workspace: Workspace,
    @AuthUser() user: User,
  ): Promise<IBaseRowMutationResponse> {
    return this.rowsService.updateCells(dto, workspace, user);
  }

  @UseGuards(JwtAuthGuard)
  @OAuthScope('write')
  @HttpCode(HttpStatus.OK)
  @Post('move')
  async moveRow(
    @Body() dto: MoveBaseRowDto,
    @AuthWorkspace() workspace: Workspace,
    @AuthUser() user: User,
  ): Promise<IBaseRowMutationResponse> {
    return this.rowsService.moveRow(dto, workspace, user);
  }

  @UseGuards(JwtAuthGuard)
  @OAuthScope('write')
  @HttpCode(HttpStatus.OK)
  @Post('delete')
  async deleteRows(
    @Body() dto: DeleteBaseRowsDto,
    @AuthWorkspace() workspace: Workspace,
    @AuthUser() user: User,
  ): Promise<IBaseRowsDeleteResponse> {
    return this.rowsService.deleteRows(dto, workspace, user);
  }

  @UseGuards(JwtAuthGuard)
  @OAuthScope('write')
  @HttpCode(HttpStatus.OK)
  @Post('ensure-page')
  async ensureRowPage(
    @Body() dto: EnsureBaseRowPageDto,
    @AuthWorkspace() workspace: Workspace,
    @AuthUser() user: User,
  ): Promise<IBaseRowEnsurePageResponse> {
    return this.rowsService.ensureRowPage(dto, workspace, user);
  }

  @UseGuards(OpenBaseRowsReadAuthGuard)
  @OAuthScope('read')
  @HttpCode(HttpStatus.OK)
  @Post('page-content')
  async getRowPageContent(
    @Body() dto: GetBaseRowPageContentDto,
    @AuthWorkspace() workspace: Workspace,
    @OptionalAuthUser() user: User | null,
  ): Promise<IBaseRowPageContentResponse> {
    return this.rowsService.getRowPageContent(dto, workspace, user);
  }

  @UseGuards(OpenBaseRowsReadAuthGuard)
  @OAuthScope('read')
  @HttpCode(HttpStatus.OK)
  @Post('by-body-page')
  async findRowByBodyPage(
    @Body() dto: GetBaseRowByBodyPageDto,
    @AuthWorkspace() workspace: Workspace,
    @OptionalAuthUser() user: User | null,
  ): Promise<IBaseRowByBodyPageResponse> {
    return this.rowsService.findRowByBodyPage(dto, workspace, user);
  }
}
