import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { AuthUser } from '../../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../../common/decorators/auth-workspace.decorator';
import { RequireSessionAuth } from '../../../common/decorators/require-session-auth.decorator';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import {
  ALL_NAMED_THROTTLERS_SKIPPED,
  OAUTH_AUTHORIZE_THROTTLER,
} from '../../../integrations/throttle/throttler-names';
import {
  ApproveAuthorizeDto,
  AuthorizeInfoDto,
  RevokeGrantDto,
} from '../dto/open-oauth.dto';
import { OpenOAuthService } from '../services/open-oauth.service';

@UseGuards(JwtAuthGuard)
@RequireSessionAuth()
@Controller('oauth')
export class OpenOAuthConsentController {
  constructor(private readonly openOAuthService: OpenOAuthService) {}

  @HttpCode(HttpStatus.OK)
  @Post('authorize-info')
  async authorizeInfo(
    @AuthWorkspace() workspace: Workspace,
    @Body() dto: AuthorizeInfoDto,
  ) {
    return this.openOAuthService.getAuthorizeInfo(workspace, dto);
  }

  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  @RequireSessionAuth()
  @SkipThrottle({
    ...ALL_NAMED_THROTTLERS_SKIPPED,
    [OAUTH_AUTHORIZE_THROTTLER]: false,
  })
  @HttpCode(HttpStatus.OK)
  @Post('authorize')
  async authorize(
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
    @Body() dto: ApproveAuthorizeDto,
  ) {
    return this.openOAuthService.authorize(user, workspace, dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('grants')
  async listGrants(
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ) {
    return this.openOAuthService.listActiveGrants(user.id, workspace.id);
  }

  @HttpCode(HttpStatus.OK)
  @Post('grants/revoke')
  async revokeGrant(
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
    @Body() dto: RevokeGrantDto,
  ) {
    return this.openOAuthService.revokeUserGrant(
      user.id,
      workspace.id,
      dto.grantId,
    );
  }
}
