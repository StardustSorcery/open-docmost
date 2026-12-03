import { Global, Module } from '@nestjs/common';
import { OPEN_OAUTH_VALIDATOR } from '../open-mcp.interfaces';
import { OpenOAuthMetadataController } from './controllers/open-oauth-metadata.controller';
import { OpenOAuthProtocolController } from './controllers/open-oauth-protocol.controller';
import { OpenOAuthConsentController } from './controllers/open-oauth-consent.controller';
import { OpenOAuthService } from './services/open-oauth.service';
import { OpenOAuthPasswordResetListener } from './listeners/open-oauth-password-reset.listener';
import { OpenOAuthRepo } from './repos/open-oauth.repo';

@Global()
@Module({
  controllers: [
    OpenOAuthMetadataController,
    OpenOAuthProtocolController,
    OpenOAuthConsentController,
  ],
  providers: [
    OpenOAuthRepo,
    OpenOAuthService,
    OpenOAuthPasswordResetListener,
    {
      provide: OPEN_OAUTH_VALIDATOR,
      useExisting: OpenOAuthService,
    },
  ],
  exports: [OpenOAuthService, OPEN_OAUTH_VALIDATOR],
})
export class OpenOAuthModule {}
