import { Global, Module } from '@nestjs/common';
import { PageModule } from '../../core/page/page.module';
import { OpenBaseExportController } from './controllers/open-base-export.controller';
import {
  OpenBaseRowsController,
  OpenBaseRowsReadAuthGuard,
} from './controllers/open-base-rows.controller';
import { OpenBaseRowsRepo } from './repos/open-base-rows.repo';
import { OpenBaseExportService } from './services/open-base-export.service';
import { OpenBaseRowsService } from './services/open-base-rows.service';

@Global()
@Module({
  imports: [PageModule],
  controllers: [OpenBaseRowsController, OpenBaseExportController],
  providers: [
    OpenBaseRowsRepo,
    OpenBaseRowsService,
    OpenBaseExportService,
    OpenBaseRowsReadAuthGuard,
  ],
  exports: [OpenBaseRowsService, OpenBaseExportService, OpenBaseRowsRepo],
})
export class OpenBaseRowsExportModule {}
