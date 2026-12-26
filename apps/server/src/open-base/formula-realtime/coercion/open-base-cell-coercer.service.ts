import { BadRequestException, Injectable } from '@nestjs/common';
import { generateBaseChoiceId } from '../../../common/helpers/nanoid.utils';
import {
  BASE_COMPUTED_PROPERTY_TYPES,
  BASE_OPTION_COLORS,
  BaseCellPatchValue,
  BaseCellValue,
  BaseComputedPropertyType,
  BaseOptionColor,
  BasePropertyTypeOptions,
  BaseSelectOption,
  BaseStatusGroup,
  CoercePropertyCellsParams,
  CoercePropertyCellsResult,
  IBaseProperty,
  IOpenBaseCellCoercer,
  MultiSelectPropertyOptions,
  SelectPropertyOptions,
  StatusPropertyOptions,
} from '../../open-base.interfaces';
import { daysInUtcMonth } from '../formula/formula-functions';

const MAX_TEXT_LENGTH = 50_000;
const MAX_URL_LENGTH = 2048;
const MAX_EMAIL_LENGTH = 320;
const MAX_AUTO_CREATED_OPTIONS = 100;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNAMBIGUOUS_NUMERIC_STRING_REGEX =
  /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const ISO_DATE_CAPTURE_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

const COMPUTED_TYPES_SET = new Set<string>(BASE_COMPUTED_PROPERTY_TYPES);

@Injectable()
export class OpenBaseCellCoercerService implements IOpenBaseCellCoercer {
  normalizeAndValidateCellPatch(
    property: Pick<IBaseProperty, 'id' | 'name' | 'type' | 'typeOptions'>,
    rawValue: unknown,
  ): BaseCellPatchValue {
    if (COMPUTED_TYPES_SET.has(property.type)) {
      throw new BadRequestException(
        `Cannot write directly to computed property "${property.name}" (${property.type})`,
      );
    }

    switch (property.type) {
      case 'text':
        return this.validateText(rawValue, property.name);

      case 'number':
        return this.validateNumber(rawValue, property.name);

      case 'select':
        return this.validateSelect(rawValue, property);

      case 'multi_select':
        return this.validateMultiSelect(rawValue, property);

      case 'status':
        return this.validateStatus(rawValue, property);

      case 'date':
        return this.validateDate(rawValue, property.name);

      case 'checkbox':
        return this.validateCheckbox(rawValue, property.name);

      case 'url':
        return this.validateUrl(rawValue, property.name);

      case 'email':
        return this.validateEmail(rawValue, property.name);

      case 'person':
      case 'page':
      case 'relation':
        return this.validateEntityIds(rawValue, property);

      default:
        throw new BadRequestException(
          `Unsupported property type "${String(property.type)}"`,
        );
    }
  }

  coerceColumnCells(
    params: CoercePropertyCellsParams,
  ): CoercePropertyCellsResult {
    const { previousProperty, nextType, nextTypeOptions, rows } = params;
    const prevWithPrimary = previousProperty as Pick<
      IBaseProperty,
      'id' | 'type' | 'typeOptions'
    > & { isPrimary?: boolean };

    if (prevWithPrimary.isPrimary === true && nextType !== 'text') {
      throw new BadRequestException('Primary property type cannot be changed');
    }

    const propId = previousProperty.id;

    // 2. Target is computed/system -> clear every row containing cells[propId]
    if (this.isComputedType(nextType)) {
      const rowPatches: Array<{ rowId: string; patch: BaseCellPatchValue }> =
        [];
      for (const row of rows) {
        if (this.hasStoredCell(row.cells, propId)) {
          rowPatches.push({ rowId: row.id, patch: null });
        }
      }
      return {
        updatedTypeOptions: nextTypeOptions,
        rowPatches,
      };
    }

    // 7. Target is select or multi_select
    if (nextType === 'select' || nextType === 'multi_select') {
      return this.coerceToSelectOrMultiSelect(params, nextType);
    }

    // 8. Target is status
    if (nextType === 'status') {
      return this.coerceToStatus(params);
    }

    const rowPatches: Array<{ rowId: string; patch: BaseCellPatchValue }> = [];
    for (const row of rows) {
      if (!this.hasStoredCell(row.cells, propId)) continue;
      const prevVal = row.cells[propId];
      const nextVal = this.coerceSingleScalarOrEntityCell(
        prevVal,
        previousProperty,
        nextType,
        nextTypeOptions,
      );
      if (!this.areCellValuesEqual(prevVal, nextVal)) {
        rowPatches.push({ rowId: row.id, patch: nextVal });
      }
    }

    return {
      updatedTypeOptions: nextTypeOptions,
      rowPatches,
    };
  }

  private validateText(raw: unknown, propName: string): string | null {
    if (raw === null || raw === undefined || raw === '') return null;
    if (typeof raw !== 'string') {
      throw new BadRequestException(
        `Property "${propName}" expects a text string`,
      );
    }
    if (raw.length > MAX_TEXT_LENGTH) {
      throw new BadRequestException(
        `Property "${propName}" exceeds maximum length of ${MAX_TEXT_LENGTH} characters`,
      );
    }
    return raw;
  }

  private validateNumber(raw: unknown, propName: string): number | null {
    if (raw === null || raw === undefined || raw === '') return null;
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw)) {
        throw new BadRequestException(
          `Property "${propName}" requires a finite number`,
        );
      }
      return Object.is(raw, -0) ? 0 : raw;
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (trimmed === '') return null;
      if (UNAMBIGUOUS_NUMERIC_STRING_REGEX.test(trimmed)) {
        const parsed = Number(trimmed);
        if (Number.isFinite(parsed)) {
          return Object.is(parsed, -0) ? 0 : parsed;
        }
      }
    }
    throw new BadRequestException(
      `Property "${propName}" expects a valid finite number`,
    );
  }

  private validateSelect(
    raw: unknown,
    property: Pick<IBaseProperty, 'name' | 'typeOptions'>,
  ): string | null {
    if (raw === null || raw === undefined || raw === '') return null;
    if (typeof raw !== 'string') {
      throw new BadRequestException(
        `Property "${property.name}" expects a select option string`,
      );
    }
    const options = this.extractOptions(property.typeOptions);
    const byId = options.find((o) => o.id === raw);
    if (byId) return byId.id;
    const byName = options.find((o) => o.name === raw);
    if (byName) return byName.id;
    throw new BadRequestException(
      `Unknown option "${raw}" for property "${property.name}"`,
    );
  }

  private validateMultiSelect(
    raw: unknown,
    property: Pick<IBaseProperty, 'name' | 'typeOptions'>,
  ): string[] | null {
    if (raw === null || raw === undefined) return null;
    if (!Array.isArray(raw)) {
      throw new BadRequestException(
        `Property "${property.name}" expects an array of option IDs`,
      );
    }
    if (raw.length === 0) return null;

    const validOptionIds = new Set(
      this.extractOptions(property.typeOptions).map((o) => o.id),
    );
    const deduped: string[] = [];
    const seen = new Set<string>();

    for (const item of raw) {
      if (typeof item !== 'string' || !validOptionIds.has(item)) {
        throw new BadRequestException(
          `Invalid multi_select option "${String(item)}" for property "${property.name}"`,
        );
      }
      if (!seen.has(item)) {
        seen.add(item);
        deduped.push(item);
      }
    }

    return deduped.length > 0 ? deduped : null;
  }

  private validateStatus(
    raw: unknown,
    property: Pick<IBaseProperty, 'name' | 'typeOptions'>,
  ): string | null {
    if (raw === null || raw === undefined || raw === '') return null;
    if (typeof raw !== 'string') {
      throw new BadRequestException(
        `Property "${property.name}" expects a status option ID`,
      );
    }
    const options = this.extractOptions(property.typeOptions);
    const matched = options.find((o) => o.id === raw);
    if (!matched) {
      throw new BadRequestException(
        `Unknown status option "${raw}" for property "${property.name}"`,
      );
    }
    return matched.id;
  }

  private validateDate(raw: unknown, propName: string): string | null {
    if (raw === null || raw === undefined || raw === '') return null;
    if (typeof raw !== 'string') {
      throw new BadRequestException(
        `Property "${propName}" expects an ISO date string`,
      );
    }
    const trimmed = raw.trim();
    if (trimmed === '') return null;

    if (!this.isValidIsoCalendarDateString(trimmed)) {
      throw new BadRequestException(
        `Invalid ISO calendar date "${raw}" for property "${propName}"`,
      );
    }
    return trimmed;
  }

  private validateCheckbox(raw: unknown, propName: string): boolean | null {
    if (raw === null || raw === undefined) return null;
    if (typeof raw !== 'boolean') {
      throw new BadRequestException(
        `Property "${propName}" expects a boolean value`,
      );
    }
    return raw;
  }

  private validateUrl(raw: unknown, propName: string): string | null {
    if (raw === null || raw === undefined) return null;
    if (typeof raw !== 'string') {
      throw new BadRequestException(
        `Property "${propName}" expects a URL string`,
      );
    }
    const trimmed = raw.trim();
    if (trimmed === '') return null;
    if (trimmed.length > MAX_URL_LENGTH) {
      throw new BadRequestException(
        `Property "${propName}" exceeds maximum URL length of ${MAX_URL_LENGTH} characters`,
      );
    }
    if (this.hasDangerousUrlScheme(trimmed)) {
      throw new BadRequestException(
        `Unsafe URL scheme rejected for property "${propName}"`,
      );
    }
    return trimmed;
  }

  private validateEmail(raw: unknown, propName: string): string | null {
    if (raw === null || raw === undefined) return null;
    if (typeof raw !== 'string') {
      throw new BadRequestException(
        `Property "${propName}" expects an email string`,
      );
    }
    const trimmed = raw.trim();
    if (trimmed === '') return null;
    if (trimmed.length > MAX_EMAIL_LENGTH) {
      throw new BadRequestException(
        `Property "${propName}" exceeds maximum email length of ${MAX_EMAIL_LENGTH} characters`,
      );
    }
    return trimmed;
  }

  private validateEntityIds(
    raw: unknown,
    property: Pick<IBaseProperty, 'name' | 'type' | 'typeOptions'>,
  ): string[] | null {
    if (raw === null || raw === undefined) return null;
    if (!Array.isArray(raw)) {
      throw new BadRequestException(
        `Property "${property.name}" expects an array of UUIDs`,
      );
    }
    if (raw.length === 0) return null;

    const deduped: string[] = [];
    const seenLower = new Set<string>();
    for (const item of raw) {
      if (typeof item !== 'string') {
        throw new BadRequestException(
          `Property "${property.name}" expects UUID string items`,
        );
      }
      const trimmed = item.trim();
      if (!UUID_REGEX.test(trimmed)) {
        throw new BadRequestException(
          `Invalid UUID "${item}" for property "${property.name}"`,
        );
      }
      const lower = trimmed.toLowerCase();
      if (!seenLower.has(lower)) {
        seenLower.add(lower);
        deduped.push(trimmed);
      }
    }

    const allowMultiple = (
      property.typeOptions as { allowMultiple?: boolean } | null
    )?.allowMultiple;
    if (allowMultiple === false && deduped.length > 1) {
      throw new BadRequestException(
        `Property "${property.name}" does not allow multiple values`,
      );
    }

    return deduped.length > 0 ? deduped : null;
  }

  private coerceSingleScalarOrEntityCell(
    val: BaseCellValue,
    previousProperty: Pick<IBaseProperty, 'id' | 'type' | 'typeOptions'>,
    nextType: Exclude<
      IBaseProperty['type'],
      BaseComputedPropertyType | 'select' | 'multi_select' | 'status'
    >,
    nextTypeOptions: BasePropertyTypeOptions,
  ): BaseCellPatchValue {
    const prevType = previousProperty.type;

    // 3. Target is text, url, or email
    if (nextType === 'text' || nextType === 'url' || nextType === 'email') {
      let strVal: string | null = null;
      if (
        prevType === 'text' ||
        prevType === 'url' ||
        prevType === 'email' ||
        prevType === 'date'
      ) {
        strVal = typeof val === 'string' ? val : null;
      } else if (prevType === 'number' || prevType === 'checkbox') {
        strVal =
          typeof val === 'number' || typeof val === 'boolean'
            ? String(val)
            : null;
      } else if (prevType === 'select' || prevType === 'status') {
        if (typeof val === 'string') {
          const prevOpts = this.extractOptions(previousProperty.typeOptions);
          strVal = prevOpts.find((o) => o.id === val)?.name ?? null;
        }
      } else if (prevType === 'multi_select') {
        if (Array.isArray(val)) {
          const prevOpts = this.extractOptions(previousProperty.typeOptions);
          const nameById = new Map(prevOpts.map((o) => [o.id, o.name]));
          const names = val
            .map((id) => nameById.get(id))
            .filter((n): n is string => Boolean(n));
          strVal = names.length > 0 ? names.join(', ') : null;
        }
      }

      if (!strVal) return null;

      if (nextType === 'text') {
        return strVal.length > 0 ? strVal.slice(0, MAX_TEXT_LENGTH) : null;
      }
      if (nextType === 'url') {
        const trimmed = strVal.trim();
        if (
          !trimmed ||
          trimmed.length > MAX_URL_LENGTH ||
          this.hasDangerousUrlScheme(trimmed)
        ) {
          return null;
        }
        return trimmed;
      }
      // email
      const trimmedEmail = strVal.trim();
      if (!trimmedEmail || trimmedEmail.length > MAX_EMAIL_LENGTH) {
        return null;
      }
      return trimmedEmail;
    }

    // 4. Target is number
    if (nextType === 'number') {
      if (prevType === 'number' && typeof val === 'number') {
        return Number.isFinite(val) ? val : null;
      }
      if (prevType === 'checkbox' && typeof val === 'boolean') {
        return val ? 1 : 0;
      }
      if (
        (prevType === 'text' || prevType === 'url' || prevType === 'email') &&
        typeof val === 'string'
      ) {
        const cleaned = val.trim().replace(/[,$%\s]/g, '');
        if (!cleaned) return null;
        const parsed = Number(cleaned);
        return Number.isFinite(parsed)
          ? Object.is(parsed, -0)
            ? 0
            : parsed
          : null;
      }
      return null;
    }

    // 5. Target is checkbox
    if (nextType === 'checkbox') {
      if (prevType === 'checkbox' && typeof val === 'boolean') {
        return val;
      }
      if (prevType === 'number' && typeof val === 'number') {
        return val !== 0;
      }
      if (prevType === 'text' && typeof val === 'string') {
        const token = val.trim().toLowerCase();
        if (
          token === 'true' ||
          token === '1' ||
          token === 'yes' ||
          token === 'y' ||
          token === 'on'
        ) {
          return true;
        }
        if (
          token === 'false' ||
          token === '0' ||
          token === 'no' ||
          token === 'n' ||
          token === 'off'
        ) {
          return false;
        }
      }
      return null;
    }

    // 6. Target is date
    if (nextType === 'date') {
      if (prevType === 'date' && typeof val === 'string') {
        const trimmed = val.trim();
        return this.isValidIsoCalendarDateString(trimmed) ? trimmed : null;
      }
      if (prevType === 'text' && typeof val === 'string') {
        const trimmed = val.trim();
        return this.isValidIsoCalendarDateString(trimmed) ? trimmed : null;
      }
      return null;
    }

    // Target is person, page, or relation
    if (
      nextType === 'person' ||
      nextType === 'page' ||
      nextType === 'relation'
    ) {
      if (prevType === nextType && Array.isArray(val)) {
        const validIds = val.filter(
          (id): id is string => typeof id === 'string' && UUID_REGEX.test(id),
        );
        if (validIds.length === 0) return null;
        const allowMultiple = (
          nextTypeOptions as { allowMultiple?: boolean } | null
        )?.allowMultiple;
        return allowMultiple === false ? [validIds[0]] : validIds;
      }
      return null;
    }

    return null;
  }

  private coerceToSelectOrMultiSelect(
    params: CoercePropertyCellsParams,
    nextType: 'select' | 'multi_select',
  ): CoercePropertyCellsResult {
    const { previousProperty, nextTypeOptions, rows } = params;
    const propId = previousProperty.id;
    const prevType = previousProperty.type;

    const explicitNextOptions = (
      nextTypeOptions as
        | SelectPropertyOptions
        | MultiSelectPropertyOptions
        | null
    )?.options;
    const hasExplicitNextOptions = Array.isArray(explicitNextOptions);

    let options: BaseSelectOption[];
    if (
      (prevType === 'select' ||
        prevType === 'status' ||
        prevType === 'multi_select') &&
      (!hasExplicitNextOptions || explicitNextOptions.length === 0)
    ) {
      options = this.normalizeOptionList(
        this.extractOptions(previousProperty.typeOptions),
      );
    } else {
      options = this.normalizeOptionList(explicitNextOptions ?? []);
    }

    const optionById = new Map<string, BaseSelectOption>(
      options.map((o) => [o.id, o]),
    );
    const optionByLowerName = new Map<string, BaseSelectOption>(
      options.map((o) => [o.name.trim().toLowerCase(), o]),
    );
    const prevOptionById = new Map<string, BaseSelectOption>(
      this.extractOptions(previousProperty.typeOptions).map((o) => [o.id, o]),
    );

    let autoCreatedCount = 0;
    const findOrCreateOptionByName = (
      rawToken: string,
    ): BaseSelectOption | null => {
      const trimmed = rawToken.trim();
      if (!trimmed) return null;
      const existing = optionByLowerName.get(trimmed.toLowerCase());
      if (existing) return existing;
      if (autoCreatedCount >= MAX_AUTO_CREATED_OPTIONS) return null;

      const color: BaseOptionColor =
        BASE_OPTION_COLORS[options.length % BASE_OPTION_COLORS.length];
      const created: BaseSelectOption = {
        id: generateBaseChoiceId(),
        name: trimmed,
        color,
      };
      options.push(created);
      optionById.set(created.id, created);
      optionByLowerName.set(trimmed.toLowerCase(), created);
      autoCreatedCount++;
      return created;
    };

    const resolveChoiceId = (prevOptId: string): string | null => {
      if (optionById.has(prevOptId)) return prevOptId;
      const prevOpt = prevOptionById.get(prevOptId);
      if (!prevOpt) return null;
      return (
        optionByLowerName.get(prevOpt.name.trim().toLowerCase())?.id ?? null
      );
    };

    const rowPatches: Array<{ rowId: string; patch: BaseCellPatchValue }> = [];

    for (const row of rows) {
      if (!this.hasStoredCell(row.cells, propId)) continue;
      const prevVal = row.cells[propId];
      let nextVal: BaseCellPatchValue = null;

      if (prevType === 'select' || prevType === 'status') {
        if (typeof prevVal === 'string') {
          const resolvedId = resolveChoiceId(prevVal);
          nextVal =
            nextType === 'select'
              ? resolvedId
              : resolvedId
                ? [resolvedId]
                : null;
        }
      } else if (prevType === 'multi_select') {
        if (Array.isArray(prevVal)) {
          const resolvedIds: string[] = [];
          const seen = new Set<string>();
          for (const id of prevVal) {
            if (typeof id !== 'string') continue;
            const resolved = resolveChoiceId(id);
            if (resolved && !seen.has(resolved)) {
              seen.add(resolved);
              resolvedIds.push(resolved);
            }
          }
          nextVal =
            nextType === 'multi_select'
              ? resolvedIds.length > 0
                ? resolvedIds
                : null
              : (resolvedIds[0] ?? null);
        }
      } else if (prevType === 'text') {
        if (typeof prevVal === 'string') {
          if (nextType === 'select') {
            const opt = findOrCreateOptionByName(prevVal);
            nextVal = opt ? opt.id : null;
          } else {
            const tokens = prevVal
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean);
            const ids: string[] = [];
            const seen = new Set<string>();
            for (const token of tokens) {
              const opt = findOrCreateOptionByName(token);
              if (opt && !seen.has(opt.id)) {
                seen.add(opt.id);
                ids.push(opt.id);
              }
            }
            nextVal = ids.length > 0 ? ids : null;
          }
        }
      }

      if (!this.areCellValuesEqual(prevVal, nextVal)) {
        rowPatches.push({ rowId: row.id, patch: nextVal });
      }
    }

    const baseOpts =
      nextTypeOptions && typeof nextTypeOptions === 'object'
        ? nextTypeOptions
        : {};

    return {
      updatedTypeOptions: {
        ...baseOpts,
        options,
      },
      rowPatches,
    };
  }

  private coerceToStatus(
    params: CoercePropertyCellsParams,
  ): CoercePropertyCellsResult {
    const { previousProperty, nextTypeOptions, rows } = params;
    const propId = previousProperty.id;
    const prevType = previousProperty.type;

    const updatedStatusOptions = this.ensureCanonicalStatusOptions(
      nextTypeOptions as Partial<StatusPropertyOptions> | null,
    );

    const statusById = new Map(
      updatedStatusOptions.options.map((o) => [o.id, o]),
    );
    const statusByLowerName = new Map(
      updatedStatusOptions.options.map((o) => [o.name.trim().toLowerCase(), o]),
    );
    const prevOptionById = new Map(
      this.extractOptions(previousProperty.typeOptions).map((o) => [o.id, o]),
    );

    const resolveToStatusId = (candidateIdOrName: string): string | null => {
      if (statusById.has(candidateIdOrName)) return candidateIdOrName;
      const prevOpt = prevOptionById.get(candidateIdOrName);
      const lookupName = prevOpt ? prevOpt.name : candidateIdOrName;
      return statusByLowerName.get(lookupName.trim().toLowerCase())?.id ?? null;
    };

    const rowPatches: Array<{ rowId: string; patch: BaseCellPatchValue }> = [];

    for (const row of rows) {
      if (!this.hasStoredCell(row.cells, propId)) continue;
      const prevVal = row.cells[propId];
      let nextVal: BaseCellPatchValue = null;

      if (
        (prevType === 'status' ||
          prevType === 'select' ||
          prevType === 'text') &&
        typeof prevVal === 'string'
      ) {
        nextVal = resolveToStatusId(prevVal);
      } else if (prevType === 'multi_select' && Array.isArray(prevVal)) {
        for (const item of prevVal) {
          if (typeof item !== 'string') continue;
          const matched = resolveToStatusId(item);
          if (matched) {
            nextVal = matched;
            break;
          }
        }
      }

      if (!this.areCellValuesEqual(prevVal, nextVal)) {
        rowPatches.push({ rowId: row.id, patch: nextVal });
      }
    }

    return {
      updatedTypeOptions: updatedStatusOptions,
      rowPatches,
    };
  }

  private ensureCanonicalStatusOptions(
    candidate: Partial<StatusPropertyOptions> | null | undefined,
  ): StatusPropertyOptions {
    if (
      !candidate ||
      !Array.isArray(candidate.options) ||
      candidate.options.length === 0
    ) {
      const optTodo: BaseSelectOption = {
        id: generateBaseChoiceId(),
        name: 'Not started',
        color: 'gray',
      };
      const optDoing: BaseSelectOption = {
        id: generateBaseChoiceId(),
        name: 'In progress',
        color: 'blue',
      };
      const optDone: BaseSelectOption = {
        id: generateBaseChoiceId(),
        name: 'Done',
        color: 'green',
      };
      return {
        options: [optTodo, optDoing, optDone],
        groups: [
          { key: 'todo', name: 'To-do', optionIds: [optTodo.id] },
          { key: 'in_progress', name: 'In progress', optionIds: [optDoing.id] },
          { key: 'complete', name: 'Complete', optionIds: [optDone.id] },
        ],
        defaultOptionId: optTodo.id,
      };
    }

    const options = this.normalizeOptionList(candidate.options);
    const validIds = new Set(options.map((o) => o.id));
    const assignedIds = new Set<string>();

    const existingGroupByKey = new Map(
      (Array.isArray(candidate.groups) ? candidate.groups : []).map((g) => [
        g.key,
        g,
      ]),
    );

    const canonicalDefs: Array<{
      key: BaseStatusGroup['key'];
      name: string;
    }> = [
      { key: 'todo', name: 'To-do' },
      { key: 'in_progress', name: 'In progress' },
      { key: 'complete', name: 'Complete' },
    ];

    const groups: BaseStatusGroup[] = canonicalDefs.map((def) => {
      const existing = existingGroupByKey.get(def.key);
      const optionIds: string[] = [];
      for (const id of existing?.optionIds ?? []) {
        if (validIds.has(id) && !assignedIds.has(id)) {
          assignedIds.add(id);
          optionIds.push(id);
        }
      }
      return {
        key: def.key,
        name: existing?.name || def.name,
        optionIds,
      };
    });

    for (const opt of options) {
      if (!assignedIds.has(opt.id)) {
        groups[0].optionIds.push(opt.id);
        assignedIds.add(opt.id);
      }
    }

    const defaultOptionId =
      candidate.defaultOptionId && validIds.has(candidate.defaultOptionId)
        ? candidate.defaultOptionId
        : options[0].id;

    return {
      options,
      groups,
      defaultOptionId,
    };
  }

  private normalizeOptionList(
    rawOptions: readonly Partial<BaseSelectOption>[],
  ): BaseSelectOption[] {
    const normalized: BaseSelectOption[] = [];
    const seenIds = new Set<string>();
    const colorSet = new Set<string>(BASE_OPTION_COLORS);

    for (let i = 0; i < rawOptions.length; i++) {
      const opt = rawOptions[i];
      if (!opt || typeof opt.name !== 'string' || !opt.name.trim()) continue;
      const id =
        typeof opt.id === 'string' && opt.id.trim() && !seenIds.has(opt.id)
          ? opt.id
          : generateBaseChoiceId();
      seenIds.add(id);
      const color: BaseOptionColor =
        typeof opt.color === 'string' && colorSet.has(opt.color)
          ? (opt.color as BaseOptionColor)
          : BASE_OPTION_COLORS[normalized.length % BASE_OPTION_COLORS.length];

      normalized.push({
        id,
        name: opt.name.trim(),
        color,
      });
    }

    return normalized;
  }

  private extractOptions(
    typeOptions: BasePropertyTypeOptions,
  ): BaseSelectOption[] {
    const opts = (
      typeOptions as
        | SelectPropertyOptions
        | MultiSelectPropertyOptions
        | StatusPropertyOptions
        | null
    )?.options;
    return Array.isArray(opts) ? opts : [];
  }

  private isComputedType(
    type: IBaseProperty['type'],
  ): type is BaseComputedPropertyType {
    return COMPUTED_TYPES_SET.has(type);
  }

  private hasStoredCell(
    cells: Record<string, BaseCellValue> | undefined,
    propId: string,
  ): boolean {
    return Boolean(
      cells &&
      Object.prototype.hasOwnProperty.call(cells, propId) &&
      cells[propId] !== undefined,
    );
  }

  private areCellValuesEqual(
    a: BaseCellPatchValue,
    b: BaseCellPatchValue,
  ): boolean {
    if (a === b) return true;
    if (Array.isArray(a) && Array.isArray(b)) {
      return a.length === b.length && a.every((v, idx) => v === b[idx]);
    }
    return false;
  }

  private isValidIsoCalendarDateString(value: string): boolean {
    const match = ISO_DATE_CAPTURE_REGEX.exec(value);
    if (!match) return false;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > daysInUtcMonth(year, month)
    ) {
      return false;
    }

    if (match[4] !== undefined) {
      const hour = Number(match[4]);
      const minute = Number(match[5]);
      const second = match[6] !== undefined ? Number(match[6]) : 0;
      if (
        hour < 0 ||
        hour > 23 ||
        minute < 0 ||
        minute > 59 ||
        second < 0 ||
        second > 59
      ) {
        return false;
      }
    }

    return !Number.isNaN(Date.parse(value));
  }

  private hasDangerousUrlScheme(value: string): boolean {
    // Strip ASCII control characters and whitespace (code <= 0x20) to defeat obfuscated `java\tscript:` payloads
    let prefix = '';
    for (let i = 0; i < value.length && prefix.length < 16; i++) {
      if (value.charCodeAt(i) > 0x20) {
        prefix += value[i];
      }
    }
    const lower = prefix.toLowerCase();
    return (
      lower.startsWith('javascript:') ||
      lower.startsWith('data:') ||
      lower.startsWith('vbscript:')
    );
  }
}
