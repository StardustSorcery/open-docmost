import { Global, Module } from '@nestjs/common';
import {
  OPEN_BASE_CELL_COERCER,
  OPEN_BASE_FORMULA_ENGINE,
  OPEN_BASE_REALTIME_PUBLISHER,
  OPEN_BASE_WS_SERVICE,
} from '../open-base.interfaces';
import { OpenBaseCellCoercerService } from './coercion/open-base-cell-coercer.service';
import { OpenBaseFormulaService } from './formula/open-base-formula.service';
import { OpenBaseWsService } from './realtime/open-base-ws.service';

@Global()
@Module({
  providers: [
    OpenBaseFormulaService,
    OpenBaseCellCoercerService,
    OpenBaseWsService,
    {
      provide: OPEN_BASE_FORMULA_ENGINE,
      useExisting: OpenBaseFormulaService,
    },
    {
      provide: OPEN_BASE_CELL_COERCER,
      useExisting: OpenBaseCellCoercerService,
    },
    {
      provide: OPEN_BASE_WS_SERVICE,
      useExisting: OpenBaseWsService,
    },
    {
      provide: OPEN_BASE_REALTIME_PUBLISHER,
      useExisting: OpenBaseWsService,
    },
  ],
  exports: [
    OpenBaseFormulaService,
    OpenBaseCellCoercerService,
    OpenBaseWsService,
    OPEN_BASE_FORMULA_ENGINE,
    OPEN_BASE_CELL_COERCER,
    OPEN_BASE_WS_SERVICE,
    OPEN_BASE_REALTIME_PUBLISHER,
  ],
})
export class OpenBaseFormulaRealtimeModule {}
