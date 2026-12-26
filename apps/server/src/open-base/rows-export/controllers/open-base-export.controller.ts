import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { User, Workspace } from '@docmost/db/types/entity.types';
import { AuthWorkspace } from '../../../common/decorators/auth-workspace.decorator';
import { OAuthScope } from '../../../common/decorators/oauth-scope.decorator';
import { SkipTransform } from '../../../common/decorators/skip-transform.decorator';
import { AuditEvent, AuditResource } from '../../../common/events/audit-events';
import { getPageTitle, sanitizeFileName } from '../../../common/helpers';
import {
  AUDIT_SERVICE,
  IAuditService,
} from '../../../integrations/audit/audit.service';
import { ExportBaseCsvDto } from '../dto/open-base-rows-export.dto';
import { OpenBaseExportService } from '../services/open-base-export.service';
import {
  OpenBaseRowsReadAuthGuard,
  OptionalAuthUser,
} from './open-base-rows.controller';

@Controller('bases')
export class OpenBaseExportController {
  constructor(
    private readonly exportService: OpenBaseExportService,
    @Inject(AUDIT_SERVICE) private readonly auditService: IAuditService,
  ) {}

  @SkipTransform()
  @UseGuards(OpenBaseRowsReadAuthGuard)
  @OAuthScope('read')
  @HttpCode(HttpStatus.OK)
  @Post('export-csv')
  async exportCsv(
    @Body() dto: ExportBaseCsvDto,
    @AuthWorkspace() workspace: Workspace,
    @OptionalAuthUser() user: User | null,
    @Res() res: FastifyReply,
  ): Promise<void> {
    const result = await this.exportService.exportCsv(dto, workspace, user);

    if (user) {
      this.auditService.log({
        event: AuditEvent.PAGE_EXPORTED,
        resourceType: AuditResource.PAGE,
        resourceId: result.page.id,
        spaceId: result.page.spaceId,
        metadata: {
          title: getPageTitle(result.page.title),
          format: 'csv',
          spaceId: result.page.spaceId,
        },
      });
    }

    const sanitizedTitle =
      sanitizeFileName(result.page.title || 'untitled-base', {
        preserveSpaces: true,
      }) || 'untitled-base';
    const fileName = `${sanitizedTitle}.csv`;

    res.headers({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${encodeURIComponent(fileName)}"`,
    });

    res.send(result.csv);
  }
}
