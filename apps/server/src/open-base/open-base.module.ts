import { Module } from '@nestjs/common';
import { OpenBaseFormulaRealtimeModule } from './formula-realtime/open-base-formula-realtime.module';
import { OpenBaseRowsExportModule } from './rows-export/open-base-rows-export.module';
import { OpenBaseSchemaViewsModule } from './schema-views/open-base-schema-views.module';

@Module({
  imports: [
    OpenBaseFormulaRealtimeModule,
    OpenBaseSchemaViewsModule,
    OpenBaseRowsExportModule,
  ],
  exports: [
    OpenBaseFormulaRealtimeModule,
    OpenBaseSchemaViewsModule,
    OpenBaseRowsExportModule,
  ],
})
export class OpenBaseModule {}
