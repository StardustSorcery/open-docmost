import { Injectable } from '@nestjs/common';
import type { Page, User, Workspace } from '@docmost/db/types/entity.types';
import { sanitizeFileName } from '../../../common/helpers';
import {
  BaseDateFormat,
  BaseNumberFormat,
  BaseSelectOption,
  DatePropertyOptions,
  ExportBaseCsvRequest,
  FormulaErrorValue,
  FormulaPropertyOptions,
  IBaseProperty,
  IBaseRelationRowSummary,
  IBaseRow,
  IBaseUserSummary,
  IBaseView,
  NumberPropertyOptions,
  SelectPropertyOptions,
  StatusPropertyOptions,
} from '../../open-base.interfaces';
import { OpenBaseRowsService } from './open-base-rows.service';

const NEEDS_CSV_QUOTES_RE = /[,"\r\n]|^\s|\s$/;

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
  CAD: 'CA$',
  AUD: 'A$',
};

const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function isFormulaError(value: unknown): value is FormulaErrorValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as FormulaErrorValue).__formulaError === true
  );
}

export function escapeCsvField(raw: string): string {
  if (raw.length === 0) {
    return '';
  }
  if (NEEDS_CSV_QUOTES_RE.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

function addThousandsCommas(numStr: string): string {
  const [intPart, decPart] = numStr.split('.');
  const sign = intPart.startsWith('-') ? '-' : '';
  const digits = sign ? intPart.slice(1) : intPart;
  const withCommas = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return decPart !== undefined
    ? `${sign}${withCommas}.${decPart}`
    : `${sign}${withCommas}`;
}

function formatNumberValue(
  value: number,
  format?: BaseNumberFormat,
  precision?: number,
  currencyCode?: string,
): string {
  if (!Number.isFinite(value)) {
    return '';
  }
  const clampedPrecision =
    typeof precision === 'number' && Number.isInteger(precision)
      ? Math.min(20, Math.max(0, precision))
      : undefined;

  switch (format) {
    case 'commas': {
      const fixed =
        clampedPrecision !== undefined
          ? value.toFixed(clampedPrecision)
          : String(value);
      return addThousandsCommas(fixed);
    }
    case 'percent': {
      const fixed =
        clampedPrecision !== undefined
          ? value.toFixed(clampedPrecision)
          : String(value);
      return `${fixed}%`;
    }
    case 'currency': {
      const places = clampedPrecision ?? 2;
      const code = (currencyCode || 'USD').toUpperCase();
      const symbol = CURRENCY_SYMBOLS[code] ?? `${code} `;
      const absFormatted = addThousandsCommas(Math.abs(value).toFixed(places));
      return value < 0
        ? `-${symbol}${absFormatted}`
        : `${symbol}${absFormatted}`;
    }
    case 'plain':
    default:
      return clampedPrecision !== undefined
        ? value.toFixed(clampedPrecision)
        : String(value);
  }
}

function formatDateValue(
  raw: string,
  dateFormat?: BaseDateFormat,
  includeTime?: boolean,
  timeFormat?: '24h' | '12h',
): string {
  if (!raw) {
    return '';
  }
  if (!dateFormat || dateFormat === 'iso') {
    return raw;
  }

  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  const parsed = new Date(
    dateOnlyMatch ? `${raw.trim()}T00:00:00.000Z` : raw.trim(),
  );
  if (Number.isNaN(parsed.getTime())) {
    return raw;
  }

  const year = parsed.getUTCFullYear();
  const monthIdx = parsed.getUTCMonth();
  const month2 = String(monthIdx + 1).padStart(2, '0');
  const day = parsed.getUTCDate();
  const day2 = String(day).padStart(2, '0');

  let formattedDate: string;
  switch (dateFormat) {
    case 'us':
      formattedDate = `${month2}/${day2}/${year}`;
      break;
    case 'eu':
      formattedDate = `${day2}/${month2}/${year}`;
      break;
    case 'friendly':
      formattedDate = `${MONTH_SHORT_NAMES[monthIdx]} ${day}, ${year}`;
      break;
    default:
      formattedDate = raw;
  }

  if (!includeTime || dateOnlyMatch) {
    return formattedDate;
  }

  const hours24 = parsed.getUTCHours();
  const minutes2 = String(parsed.getUTCMinutes()).padStart(2, '0');
  if (timeFormat === '12h') {
    const suffix = hours24 >= 12 ? 'PM' : 'AM';
    const hours12 = hours24 % 12 || 12;
    return `${formattedDate} ${hours12}:${minutes2} ${suffix}`;
  }
  return `${formattedDate} ${String(hours24).padStart(2, '0')}:${minutes2}`;
}

export interface ExportCsvResult {
  page: Page;
  fileName: string;
  csv: string;
}

@Injectable()
export class OpenBaseExportService {
  constructor(private readonly rowsService: OpenBaseRowsService) {}

  async exportCsv(
    dto: ExportBaseCsvRequest,
    workspace: Workspace,
    user?: User | null,
  ): Promise<ExportCsvResult> {
    const resolved = await this.rowsService.queryAllMatchingRowsForExport(
      {
        pageId: dto.pageId,
        viewId: dto.viewId,
        filters: dto.filters,
        filterConjunction: dto.filterConjunction,
        sorts: dto.sorts,
        search: dto.search,
        shareId: dto.shareId,
        spaceSlug: dto.spaceSlug,
      },
      workspace,
      user,
    );

    const orderedColumns = this.resolveOrderedExportColumns(
      resolved.properties,
      resolved.view,
      dto.visiblePropertyIds,
    );

    const lines: string[] = [];
    lines.push(orderedColumns.map((col) => escapeCsvField(col.name)).join(','));

    for (const row of resolved.rows) {
      const cells = orderedColumns.map((col) =>
        escapeCsvField(
          this.formatCellForCsv(
            col,
            row,
            resolved.usersById,
            resolved.pageTitlesById,
            resolved.relationTitles,
          ),
        ),
      );
      lines.push(cells.join(','));
    }

    const sanitizedBase =
      sanitizeFileName(resolved.page.title || 'untitled-base', {
        preserveSpaces: true,
      }) || 'untitled-base';

    return {
      page: resolved.page,
      fileName: `${sanitizedBase}.csv`,
      csv: lines.join('\r\n'),
    };
  }

  private resolveOrderedExportColumns(
    properties: readonly IBaseProperty[],
    view: IBaseView | null,
    visiblePropertyIds?: readonly string[],
  ): IBaseProperty[] {
    const aliveById = new Map(properties.map((p) => [p.id, p]));

    if (visiblePropertyIds !== undefined) {
      const seen = new Set<string>();
      const cols: IBaseProperty[] = [];
      for (const id of visiblePropertyIds) {
        if (seen.has(id)) continue;
        const prop = aliveById.get(id);
        if (prop) {
          seen.add(id);
          cols.push(prop);
        }
      }
      return cols;
    }

    if (view) {
      const hiddenSet = new Set(view.config?.hiddenPropertyIds ?? []);
      const orderedIds = view.config?.columnOrder ?? [];
      if (orderedIds.length > 0) {
        const seen = new Set<string>();
        const cols: IBaseProperty[] = [];
        for (const id of orderedIds) {
          if (seen.has(id) || hiddenSet.has(id)) continue;
          const prop = aliveById.get(id);
          if (prop) {
            seen.add(id);
            cols.push(prop);
          }
        }
        for (const prop of properties) {
          if (!seen.has(prop.id) && !hiddenSet.has(prop.id)) {
            seen.add(prop.id);
            cols.push(prop);
          }
        }
        return cols;
      }
      return properties.filter((p) => !hiddenSet.has(p.id));
    }

    return [...properties];
  }

  private formatCellForCsv(
    prop: IBaseProperty,
    row: IBaseRow,
    usersById: ReadonlyMap<string, IBaseUserSummary>,
    pageTitlesById: ReadonlyMap<string, string>,
    relationTitles: Record<string, IBaseRelationRowSummary>,
  ): string {
    switch (prop.type) {
      case 'text':
      case 'url':
      case 'email': {
        const val = row.cells[prop.id];
        return typeof val === 'string' ? val : '';
      }
      case 'number': {
        const val = row.cells[prop.id];
        if (typeof val !== 'number' || !Number.isFinite(val)) {
          return '';
        }
        const opts = prop.typeOptions as NumberPropertyOptions | null;
        return formatNumberValue(
          val,
          opts?.format,
          opts?.precision,
          opts?.currencyCode,
        );
      }
      case 'checkbox': {
        return row.cells[prop.id] === true ? 'true' : 'false';
      }
      case 'select':
      case 'status': {
        const val = row.cells[prop.id];
        if (typeof val !== 'string' || !val) {
          return '';
        }
        const opts = prop.typeOptions as
          | SelectPropertyOptions
          | StatusPropertyOptions
          | null;
        const options: BaseSelectOption[] = Array.isArray(opts?.options)
          ? opts.options
          : [];
        return options.find((o) => o.id === val)?.name ?? val;
      }
      case 'multi_select': {
        const val = row.cells[prop.id];
        if (!Array.isArray(val) || val.length === 0) {
          return '';
        }
        const opts = prop.typeOptions as SelectPropertyOptions | null;
        const optionMap = new Map(
          (Array.isArray(opts?.options) ? opts.options : []).map((o) => [
            o.id,
            o.name,
          ]),
        );
        return val
          .filter((item): item is string => typeof item === 'string')
          .map((id) => optionMap.get(id) ?? id)
          .join(', ');
      }
      case 'date': {
        const val = row.cells[prop.id];
        if (typeof val !== 'string' || !val) {
          return '';
        }
        const opts = prop.typeOptions as DatePropertyOptions | null;
        return formatDateValue(
          val,
          opts?.dateFormat,
          opts?.includeTime,
          opts?.timeFormat,
        );
      }
      case 'person': {
        const val = row.cells[prop.id];
        if (!Array.isArray(val) || val.length === 0) {
          return '';
        }
        return val
          .filter((item): item is string => typeof item === 'string')
          .map((uid) => usersById.get(uid)?.name ?? uid)
          .join(', ');
      }
      case 'page': {
        const val = row.cells[prop.id];
        if (!Array.isArray(val) || val.length === 0) {
          return '';
        }
        return val
          .filter((item): item is string => typeof item === 'string')
          .map((pid) => pageTitlesById.get(pid) ?? pid)
          .join(', ');
      }
      case 'relation': {
        const val = row.cells[prop.id];
        if (!Array.isArray(val) || val.length === 0) {
          return '';
        }
        return val
          .filter((item): item is string => typeof item === 'string')
          .map((rid) => relationTitles[rid]?.title)
          .filter((title): title is string => Boolean(title))
          .join(', ');
      }
      case 'created_time':
        return row.createdAt ?? '';
      case 'last_edited_time':
        return row.updatedAt ?? '';
      case 'created_by':
        return row.creator?.name ?? '';
      case 'last_edited_by':
        return row.lastUpdatedBy?.name ?? '';
      case 'formula': {
        const computed = row.computedCells?.[prop.id];
        if (computed === null || computed === undefined) {
          return '';
        }
        if (isFormulaError(computed)) {
          return computed.code;
        }
        if (Array.isArray(computed)) {
          return computed.join(', ');
        }
        if (typeof computed === 'boolean') {
          return computed ? 'true' : 'false';
        }
        if (typeof computed === 'number') {
          const opts = prop.typeOptions as FormulaPropertyOptions | null;
          if (opts?.resultFormat === 'percent') {
            return formatNumberValue(computed, 'percent', opts.precision);
          }
          if (opts?.resultFormat === 'currency') {
            return formatNumberValue(
              computed,
              'currency',
              opts.precision,
              opts.currencyCode,
            );
          }
          return formatNumberValue(computed, 'plain', opts?.precision);
        }
        return String(computed);
      }
      default:
        return '';
    }
  }
}
