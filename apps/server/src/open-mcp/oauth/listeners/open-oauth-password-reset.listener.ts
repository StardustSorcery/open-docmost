import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { EventName } from '../../../common/events/event.contants';
import { OpenOAuthService } from '../services/open-oauth.service';

@Injectable()
export class OpenOAuthPasswordResetListener {
  constructor(private readonly openOAuthService: OpenOAuthService) {}

  @OnEvent(EventName.USER_PASSWORD_RESET)
  async handleUserPasswordReset(payload: {
    userId: string;
    workspaceId: string;
  }): Promise<void> {
    await this.openOAuthService.revokeAllUserGrants(
      payload.userId,
      payload.workspaceId,
    );
  }
}
