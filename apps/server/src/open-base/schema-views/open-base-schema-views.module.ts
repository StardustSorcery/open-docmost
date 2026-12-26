import { Global, Module } from '@nestjs/common';
import { TokenModule } from '../../core/auth/token.module';
import { PageModule } from '../../core/page/page.module';
import { PublicSpaceModule } from '../../core/public-space/public-space.module';
import { ShareModule } from '../../core/share/share.module';
import { SpaceModule } from '../../core/space/space.module';
import { WorkspaceModule } from '../../core/workspace/workspace.module';
import { OPEN_BASE_ACCESS_SERVICE } from '../open-base.interfaces';
import { OpenBasePropertiesController } from './controllers/open-base-properties.controller';
import { OpenBaseSchemaController } from './controllers/open-base-schema.controller';
import { OpenBaseViewsController } from './controllers/open-base-views.controller';
import { OpenBaseReadAuthGuard } from './guards/open-base-read-auth.guard';
import { OpenBaseSchemaViewsRepo } from './repos/open-base-schema-views.repo';
import { OpenBaseAccessService } from './services/open-base-access.service';
import { OpenBaseSchemaService } from './services/open-base-schema.service';
import { OpenBaseViewsService } from './services/open-base-views.service';

@Global()
@Module({
  imports: [
    PageModule,
    SpaceModule,
    ShareModule,
    PublicSpaceModule,
    TokenModule,
    WorkspaceModule,
  ],
  controllers: [
    OpenBaseSchemaController,
    OpenBasePropertiesController,
    OpenBaseViewsController,
  ],
  providers: [
    OpenBaseReadAuthGuard,
    OpenBaseSchemaViewsRepo,
    OpenBaseAccessService,
    {
      provide: OPEN_BASE_ACCESS_SERVICE,
      useExisting: OpenBaseAccessService,
    },
    OpenBaseSchemaService,
    OpenBaseViewsService,
  ],
  exports: [
    OPEN_BASE_ACCESS_SERVICE,
    OpenBaseAccessService,
    OpenBaseReadAuthGuard,
    OpenBaseSchemaViewsRepo,
    OpenBaseSchemaService,
    OpenBaseViewsService,
  ],
})
export class OpenBaseSchemaViewsModule {}
