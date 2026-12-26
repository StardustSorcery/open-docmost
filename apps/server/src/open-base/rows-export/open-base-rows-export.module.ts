import { Module } from '@nestjs/common';
import { OpenBaseExportController } from './controllers/open-base-export.controller';
import {
  OpenBaseRowsController,
  OpenBaseRowsReadAuthGuard,
} from './controllers/open-base-rows.controller';
import { OpenBaseRowsRepo } from './repos/open-base-rows.repo';
import { OpenBaseExportService } from './services/open-base-export.service';
import { OpenBaseRowsService } from './services/open-base-rows.service';

@Module({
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
