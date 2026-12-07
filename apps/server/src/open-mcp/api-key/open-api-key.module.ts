import { Global, Module } from '@nestjs/common';
import { TokenModule } from '../../core/auth/token.module';
import { OPEN_API_KEY_VALIDATOR } from '../open-mcp.interfaces';
import { OpenApiKeyController } from './controllers/open-api-key.controller';
import { OpenApiKeyRepo } from './repos/open-api-key.repo';
import { OpenApiKeyService } from './services/open-api-key.service';

@Global()
@Module({
  imports: [TokenModule],
  controllers: [OpenApiKeyController],
  providers: [
    OpenApiKeyRepo,
    OpenApiKeyService,
    {
      provide: OPEN_API_KEY_VALIDATOR,
      useExisting: OpenApiKeyService,
    },
  ],
  exports: [OpenApiKeyService, OPEN_API_KEY_VALIDATOR],
})
export class OpenApiKeyModule {}
