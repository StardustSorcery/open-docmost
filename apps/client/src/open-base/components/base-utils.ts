import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  IconAlignLeft,
  IconArrowsLeftRight,
  IconCalculator,
  IconCalendar,
  IconCheckbox,
  IconCircleDot,
  IconClock,
  IconFileText,
  IconHash,
  IconLink,
  IconMail,
  IconTag,
  IconTags,
  IconUser,
  type TablerIcon,
} from "@tabler/icons-react";
import {
  BASE_OPTION_COLORS,
  isFormulaErrorValue,
  type BaseCellPatchMap,
  type BaseEditablePropertyType,
  type BaseFilterOperator,
  type BaseOptionColor,
  type BasePropertyType,
  type BasePropertyTypeOptions,
  type BaseSelectOption,
  type BaseStatusGroupKey,
  type BaseViewConfig,
  type DatePropertyOptions,
  type FormulaEvaluatedValue,
  type FormulaErrorValue,
  type FormulaPropertyOptions,
  type IBaseProperty,
  type IBaseRow,
  type IBaseRowGroupSummary,
  type IBaseUserSummary,
  type MultiSelectPropertyOptions,
  type NumberPropertyOptions,
  type SelectPropertyOptions,
  type StatusPropertyOptions,
} from "../types/open-base.types";

export interface PropertyTypeMeta {
  type: BasePropertyType;
  label: string;
  icon: TablerIcon;
  isComputed: boolean;
  isSystem: boolean;
}

export const USER_CREATABLE_PROPERTY_TYPES: BasePropertyType[] = [
  "text",
  "number",
  "select",
  "multi_select",
  "status",
  "date",
  "checkbox",
  "url",
  "email",
  "person",
  "page",
  "relation",
  "formula",
];

export const SYSTEM_PROPERTY_TYPES: BasePropertyType[] = [
  "created_time",
  "last_edited_time",
  "created_by",
  "last_edited_by",
];

export const GROUPABLE_PROPERTY_TYPES: BasePropertyType[] = [
  "status",
  "select",
  "checkbox",
  "person",
];

export const BOARD_GROUPABLE_PROPERTY_TYPES: BasePropertyType[] = [
  "status",
  "select",
];

export const PROPERTY_TYPE_META: Record<BasePropertyType, PropertyTypeMeta> = {
  text: {
    type: "text",
    label: "Text",
    icon: IconAlignLeft,
    isComputed: false,
    isSystem: false,
  },
  number: {
    type: "number",
    label: "Number",
    icon: IconHash,
    isComputed: false,
    isSystem: false,
  },
  select: {
    type: "select",
    label: "Select",
    icon: IconTag,
    isComputed: false,
    isSystem: false,
  },
  multi_select: {
    type: "multi_select",
    label: "Multi-select",
    icon: IconTags,
    isComputed: false,
    isSystem: false,
  },
  status: {
    type: "status",
    label: "Status",
    icon: IconCircleDot,
    isComputed: false,
    isSystem: false,
  },
  date: {
    type: "date",
    label: "Date",
    icon: IconCalendar,
    isComputed: false,
    isSystem: false,
  },
  checkbox: {
    type: "checkbox",
    label: "Checkbox",
    icon: IconCheckbox,
    isComputed: false,
    isSystem: false,
  },
  url: {
    type: "url",
    label: "URL",
    icon: IconLink,
    isComputed: false,
    isSystem: false,
  },
  email: {
    type: "email",
    label: "Email",
    icon: IconMail,
    isComputed: false,
    isSystem: false,
  },
  person: {
    type: "person",
    label: "Person",
    icon: IconUser,
    isComputed: false,
    isSystem: false,
  },
  page: {
    type: "page",
    label: "Page",
    icon: IconFileText,
    isComputed: false,
    isSystem: false,
  },
  relation: {
    type: "relation",
    label: "Relation",
    icon: IconArrowsLeftRight,
    isComputed: false,
    isSystem: false,
  },
  formula: {
    type: "formula",
    label: "Formula",
    icon: IconCalculator,
    isComputed: true,
    isSystem: false,
  },
  created_time: {
    type: "created_time",
    label: "Created time",
    icon: IconClock,
    isComputed: true,
    isSystem: true,
  },
  last_edited_time: {
    type: "last_edited_time",
    label: "Last edited time",
    icon: IconClock,
    isComputed: true,
    isSystem: true,
  },
  created_by: {
    type: "created_by",
    label: "Created by",
    icon: IconUser,
    isComputed: true,
    isSystem: true,
  },
  last_edited_by: {
    type: "last_edited_by",
    label: "Last edited by",
    icon: IconUser,
    isComputed: true,
    isSystem: true,
  },
};

const ALPHANUMERIC = "0123456789abcdefghijklmnopqrstuvwxyz";

function randomChars(length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += ALPHANUMERIC[Math.floor(Math.random() * ALPHANUMERIC.length)];
  }
  return out;
}

export function generateClientChoiceId(): string {
  return `opt${randomChars(9)}`;
}

export function generateClientFilterId(): string {
  return `flt_${randomChars(10)}`;
}

export function pickNextOptionColor(index: number): BaseOptionColor {
  return BASE_OPTION_COLORS[Math.abs(index) % BASE_OPTION_COLORS.length];
}

export const OPTION_COLOR_LABELS: Record<BaseOptionColor, string> = {
  gray: "Gray",
  brown: "Brown",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  teal: "Teal",
  blue: "Blue",
  indigo: "Indigo",
  violet: "Violet",
  purple: "Purple",
  pink: "Pink",
  red: "Red",
};

export function getOptionBadgeProps(color: BaseOptionColor | undefined): {
  color: string;
  style?: CSSProperties;
} {
  if (!color) {
    return { color: "gray" };
  }
  if (color === "purple") {
    return { color: "grape" };
  }
  if (color === "brown") {
    return {
      color: "orange",
      style: {
        backgroundColor: "light-dark(#f3ebe4, #3d2c20)",
        color: "light-dark(#6b4423, #e5c3a6)",
      },
    };
  }
  return { color };
}

export function createDefaultStatusOptions(): StatusPropertyOptions {
  const optTodo = generateClientChoiceId();
  const optDoing = generateClientChoiceId();
  const optDone = generateClientChoiceId();
  return {
    options: [
      { id: optTodo, name: "Not started", color: "gray" },
      { id: optDoing, name: "In progress", color: "blue" },
      { id: optDone, name: "Done", color: "green" },
    ],
    groups: [
      { key: "todo", name: "To-do", optionIds: [optTodo] },
      { key: "in_progress", name: "In progress", optionIds: [optDoing] },
      { key: "complete", name: "Complete", optionIds: [optDone] },
    ],
    defaultOptionId: optTodo,
  };
}

export function getDefaultTypeOptionsForType(
  type: BasePropertyType,
  previousOptions?: BasePropertyTypeOptions,
  fallbackTargetPageId?: string,
): BasePropertyTypeOptions {
  const prevChoiceOptions = (
    previousOptions as SelectPropertyOptions | undefined
  )?.options;

  switch (type) {
    case "text":
      return { multiline: false };
    case "number":
      return { format: "plain" };
    case "select":
    case "multi_select":
      return {
        options: Array.isArray(prevChoiceOptions) ? [...prevChoiceOptions] : [],
      };
    case "status": {
      const prevStatus = previousOptions as StatusPropertyOptions | undefined;
      if (
        Array.isArray(prevStatus?.options) &&
        prevStatus.options.length > 0 &&
        Array.isArray(prevStatus?.groups) &&
        prevStatus.groups.length > 0
      ) {
        return prevStatus;
      }
      return createDefaultStatusOptions();
    }
    case "date":
      return { includeTime: false, dateFormat: "iso", timeFormat: "24h" };
    case "person":
    case "page":
      return { allowMultiple: true };
    case "relation":
      return {
        targetPageId: fallbackTargetPageId ?? "",
        allowMultiple: true,
        syncedPropertyId: null,
      };
    case "formula":
      return { expression: "", resultFormat: "auto" };
    default:
      return null;
  }
}

export function isEditablePropertyType(
  type: BasePropertyType,
): type is BaseEditablePropertyType {
  return !PROPERTY_TYPE_META[type]?.isComputed;
}

/**
 * Returns `true` while an Input Method Editor (IME) composition is active,
 * including Safari's post-`compositionend` confirming `Enter` keystroke where
 * `isComposing` has already reset to `false` but `keyCode` is `229`
 * (`VK_PROCESSKEY`, WebKit bug 165004).
 */
export function isImeComposing(
  event: ReactKeyboardEvent<HTMLElement> | KeyboardEvent,
): boolean {
  const native = "nativeEvent" in event ? event.nativeEvent : event;
  return Boolean(
    native.isComposing ||
    ("isComposing" in event && event.isComposing) ||
    native.keyCode === 229 ||
    event.keyCode === 229,
  );
}

/**
 * Strictly allows only `http:`, `https:`, and `mailto:` URLs.
 * Rejects `javascript:`, `data:`, `vbscript:`, `file:`, and malformed URLs.
 */
export function isSafeExternalUrl(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (!/^(https?:\/\/|mailto:)/i.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    return (
      protocol === "http:" || protocol === "https:" || protocol === "mailto:"
    );
  } catch {
    return false;
  }
}

/**
 * Converts a plain email address into a safe `mailto:` href, blocking unsafe schemes or injection.
 */
export function toSafeMailtoHref(
  email: string | null | undefined,
): string | null {
  if (!email || typeof email !== "string") return null;
  const trimmed = email.trim();
  if (!trimmed) return null;
  if (/^(javascript|data|vbscript):/i.test(trimmed)) return null;
  if (trimmed.toLowerCase().startsWith("mailto:")) {
    return isSafeExternalUrl(trimmed) ? trimmed : null;
  }
  if (!/^[^\s@<>:"'\\]+@[^\s@<>:"'\\]+\.[^\s@<>:"'\\]+$/.test(trimmed)) {
    return null;
  }
  return `mailto:${trimmed}`;
}

export function formatBaseNumber(
  value: number | null | undefined,
  options?: NumberPropertyOptions | null,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "";
  }
  const format = options?.format ?? "plain";
  const precision =
    typeof options?.precision === "number" &&
    options.precision >= 0 &&
    options.precision <= 10
      ? options.precision
      : undefined;

  if (format === "currency") {
    const currency = options?.currencyCode || "USD";
    try {
      return new Intl.NumberFormat("en-US", {
        style: "currency",
        currency,
        ...(precision !== undefined
          ? {
              minimumFractionDigits: precision,
              maximumFractionDigits: precision,
            }
          : {}),
      }).format(value);
    } catch {
      const numPart =
        precision !== undefined ? value.toFixed(precision) : String(value);
      return `${currency} ${numPart}`;
    }
  }

  if (format === "percent") {
    const numPart =
      precision !== undefined ? value.toFixed(precision) : String(value);
    return `${numPart}%`;
  }

  if (format === "commas") {
    return new Intl.NumberFormat("en-US", {
      ...(precision !== undefined
        ? {
            minimumFractionDigits: precision,
            maximumFractionDigits: precision,
          }
        : { maximumFractionDigits: 6 }),
    }).format(value);
  }

  return precision !== undefined ? value.toFixed(precision) : String(value);
}

export function formatBaseDate(
  value: string | null | undefined,
  options?: DatePropertyOptions | null,
): string {
  if (!value || typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";

  const dateFormat = options?.dateFormat ?? "iso";
  const includeTime = Boolean(options?.includeTime);

  // Preserve plain YYYY-MM-DD when ISO without timezone shifts
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed) && !includeTime) {
    if (dateFormat === "iso") return trimmed;
    const [yyyy, mm, dd] = trimmed.split("-");
    if (dateFormat === "us") return `${mm}/${dd}/${yyyy}`;
    if (dateFormat === "eu") return `${dd}/${mm}/${yyyy}`;
    const parsedUtc = new Date(`${trimmed}T00:00:00Z`);
    if (!Number.isNaN(parsedUtc.getTime())) {
      return parsedUtc.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      });
    }
    return trimmed;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed;

  const yyyy = String(parsed.getFullYear());
  const mm = String(parsed.getMonth() + 1).padStart(2, "0");
  const dd = String(parsed.getDate()).padStart(2, "0");

  let datePart = `${yyyy}-${mm}-${dd}`;
  if (dateFormat === "us") {
    datePart = `${mm}/${dd}/${yyyy}`;
  } else if (dateFormat === "eu") {
    datePart = `${dd}/${mm}/${yyyy}`;
  } else if (dateFormat === "friendly") {
    datePart = parsed.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  }

  if (!includeTime) return datePart;

  const hour12 = options?.timeFormat === "12h";
  const timePart = parsed.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12,
  });
  return `${datePart} ${timePart}`;
}

export function formatFormulaValue(
  value: FormulaEvaluatedValue | undefined,
  options?: FormulaPropertyOptions | null,
  t: (key: string) => string = (k) => k,
): {
  text: string;
  isError: boolean;
  error?: FormulaErrorValue;
} {
  if (value === undefined || value === null) {
    return { text: "", isError: false };
  }
  if (isFormulaErrorValue(value)) {
    return { text: value.code, isError: true, error: value };
  }

  const resultFormat = options?.resultFormat ?? "auto";
  if (typeof value === "number") {
    if (resultFormat === "currency") {
      return {
        text: formatBaseNumber(value, {
          format: "currency",
          currencyCode: options?.currencyCode,
          precision: options?.precision,
        }),
        isError: false,
      };
    }
    if (resultFormat === "percent") {
      return {
        text: formatBaseNumber(value, {
          format: "percent",
          precision: options?.precision,
        }),
        isError: false,
      };
    }
    if (resultFormat === "number") {
      return {
        text: formatBaseNumber(value, {
          format: "commas",
          precision: options?.precision,
        }),
        isError: false,
      };
    }
    return {
      text: formatBaseNumber(value, {
        format: "plain",
        precision: options?.precision,
      }),
      isError: false,
    };
  }

  if (typeof value === "boolean") {
    return { text: value ? t("True") : t("False"), isError: false };
  }

  if (Array.isArray(value)) {
    return { text: value.join(", "), isError: false };
  }

  if (typeof value === "string") {
    if (resultFormat === "date") {
      return {
        text: formatBaseDate(value, { dateFormat: "friendly" }),
        isError: false,
      };
    }
    return { text: value, isError: false };
  }

  return { text: String(value), isError: false };
}

export function getOrderedProperties(
  properties: IBaseProperty[],
  config?: BaseViewConfig,
): {
  orderedAll: IBaseProperty[];
  visibleProperties: IBaseProperty[];
  primaryProperty: IBaseProperty | null;
} {
  const byId = new Map(properties.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const orderedAll: IBaseProperty[] = [];

  if (Array.isArray(config?.columnOrder)) {
    for (const propId of config.columnOrder) {
      const found = byId.get(propId);
      if (found && !seen.has(propId)) {
        orderedAll.push(found);
        seen.add(propId);
      }
    }
  }

  for (const prop of properties) {
    if (!seen.has(prop.id)) {
      orderedAll.push(prop);
      seen.add(prop.id);
    }
  }

  const hiddenSet = new Set(config?.hiddenPropertyIds ?? []);
  const visibleProperties = orderedAll.filter(
    (p) => p.isPrimary || !hiddenSet.has(p.id),
  );
  const primaryProperty =
    orderedAll.find((p) => p.isPrimary) ?? orderedAll[0] ?? null;

  return {
    orderedAll,
    visibleProperties,
    primaryProperty,
  };
}

export function getRowTitle(
  row: IBaseRow,
  primaryProperty: IBaseProperty | null,
  fallback = "Untitled",
): string {
  if (!primaryProperty) return fallback;
  const raw = row.cells?.[primaryProperty.id];
  if (typeof raw === "string" && raw.trim().length > 0) {
    return raw.trim();
  }
  return fallback;
}

export function getPropertyChoiceOptions(
  property: IBaseProperty,
): BaseSelectOption[] {
  const opts = (
    property.typeOptions as
      | SelectPropertyOptions
      | MultiSelectPropertyOptions
      | StatusPropertyOptions
      | null
      | undefined
  )?.options;
  return Array.isArray(opts) ? opts : [];
}

export function getOptionStatusGroupKey(
  property: IBaseProperty,
  optionId: string,
): BaseStatusGroupKey | null {
  if (property.type !== "status") return null;
  const groups = (property.typeOptions as StatusPropertyOptions | undefined)
    ?.groups;
  if (!Array.isArray(groups)) return null;
  for (const group of groups) {
    if (group.optionIds.includes(optionId)) {
      return group.key;
    }
  }
  return null;
}

export type FilterValueKind =
  | "none"
  | "text"
  | "number"
  | "boolean"
  | "choice"
  | "multi_choice"
  | "date"
  | "days"
  | "person"
  | "page";

export interface OperatorDescriptor {
  value: BaseFilterOperator;
  label: string;
  valueKind: FilterValueKind;
}

export function getOperatorsForPropertyType(
  type: BasePropertyType,
): OperatorDescriptor[] {
  switch (type) {
    case "number":
      return [
        { value: "eq", label: "Is", valueKind: "number" },
        { value: "neq", label: "Is not", valueKind: "number" },
        { value: "gt", label: "Greater than", valueKind: "number" },
        { value: "gte", label: "Greater than or equal", valueKind: "number" },
        { value: "lt", label: "Less than", valueKind: "number" },
        { value: "lte", label: "Less than or equal", valueKind: "number" },
        { value: "is_empty", label: "Is empty", valueKind: "none" },
        { value: "is_not_empty", label: "Is not empty", valueKind: "none" },
      ];
    case "checkbox":
      return [
        { value: "eq", label: "Is", valueKind: "boolean" },
        { value: "neq", label: "Is not", valueKind: "boolean" },
      ];
    case "select":
    case "status":
      return [
        { value: "eq", label: "Is", valueKind: "choice" },
        { value: "neq", label: "Is not", valueKind: "choice" },
        { value: "is_any_of", label: "Is any of", valueKind: "multi_choice" },
        { value: "is_none_of", label: "Is none of", valueKind: "multi_choice" },
        { value: "is_empty", label: "Is empty", valueKind: "none" },
        { value: "is_not_empty", label: "Is not empty", valueKind: "none" },
      ];
    case "multi_select":
      return [
        { value: "contains", label: "Contains", valueKind: "choice" },
        {
          value: "not_contains",
          label: "Doesn't contain",
          valueKind: "choice",
        },
        { value: "is_any_of", label: "Is any of", valueKind: "multi_choice" },
        { value: "is_none_of", label: "Is none of", valueKind: "multi_choice" },
        { value: "is_empty", label: "Is empty", valueKind: "none" },
        { value: "is_not_empty", label: "Is not empty", valueKind: "none" },
      ];
    case "date":
    case "created_time":
    case "last_edited_time":
      return [
        { value: "eq", label: "Is", valueKind: "date" },
        { value: "gt", label: "Is after", valueKind: "date" },
        { value: "gte", label: "Is on or after", valueKind: "date" },
        { value: "lt", label: "Is before", valueKind: "date" },
        { value: "lte", label: "Is on or before", valueKind: "date" },
        { value: "date_is_today", label: "Is today", valueKind: "none" },
        { value: "date_is_past", label: "Is in the past", valueKind: "none" },
        {
          value: "date_is_future",
          label: "Is in the future",
          valueKind: "none",
        },
        {
          value: "date_within_past_days",
          label: "Within past N days",
          valueKind: "days",
        },
        {
          value: "date_within_next_days",
          label: "Within next N days",
          valueKind: "days",
        },
        { value: "is_empty", label: "Is empty", valueKind: "none" },
        { value: "is_not_empty", label: "Is not empty", valueKind: "none" },
      ];
    case "person":
    case "created_by":
    case "last_edited_by":
      return [
        { value: "contains", label: "Contains", valueKind: "person" },
        {
          value: "not_contains",
          label: "Doesn't contain",
          valueKind: "person",
        },
        { value: "is_empty", label: "Is empty", valueKind: "none" },
        { value: "is_not_empty", label: "Is not empty", valueKind: "none" },
      ];
    case "page":
      return [
        { value: "contains", label: "Contains", valueKind: "page" },
        { value: "not_contains", label: "Doesn't contain", valueKind: "page" },
        { value: "is_empty", label: "Is empty", valueKind: "none" },
        { value: "is_not_empty", label: "Is not empty", valueKind: "none" },
      ];
    case "relation":
      return [
        { value: "contains", label: "Contains", valueKind: "text" },
        { value: "not_contains", label: "Doesn't contain", valueKind: "text" },
        { value: "is_empty", label: "Is empty", valueKind: "none" },
        { value: "is_not_empty", label: "Is not empty", valueKind: "none" },
      ];
    default:
      return [
        { value: "contains", label: "Contains", valueKind: "text" },
        { value: "not_contains", label: "Doesn't contain", valueKind: "text" },
        { value: "eq", label: "Is", valueKind: "text" },
        { value: "neq", label: "Is not", valueKind: "text" },
        { value: "starts_with", label: "Starts with", valueKind: "text" },
        { value: "ends_with", label: "Ends with", valueKind: "text" },
        { value: "is_empty", label: "Is empty", valueKind: "none" },
        { value: "is_not_empty", label: "Is not empty", valueKind: "none" },
      ];
  }
}

export interface ComputedRowGroupBucket {
  key: string;
  label: string;
  color?: BaseOptionColor;
  rows: IBaseRow[];
  totalCount: number;
  defaultCellPatch: BaseCellPatchMap;
}

export function buildRowGroups(
  rows: IBaseRow[],
  groupByProperty: IBaseProperty,
  members: IBaseUserSummary[],
  serverGroups?: IBaseRowGroupSummary[],
  includeEmptyOptionBuckets = true,
  t: (key: string) => string = (k) => k,
): ComputedRowGroupBucket[] {
  const serverCountByKey = new Map(
    (serverGroups ?? []).map((g) => [g.key, g.count]),
  );

  if (groupByProperty.type === "status" || groupByProperty.type === "select") {
    const options = getPropertyChoiceOptions(groupByProperty);
    const buckets = new Map<string, ComputedRowGroupBucket>();

    for (const opt of options) {
      buckets.set(opt.id, {
        key: opt.id,
        label: opt.name,
        color: opt.color,
        rows: [],
        totalCount: 0,
        defaultCellPatch: { [groupByProperty.id]: opt.id },
      });
    }

    const emptyRows: IBaseRow[] = [];
    for (const row of rows) {
      const val = row.cells?.[groupByProperty.id];
      const bucket = typeof val === "string" ? buckets.get(val) : undefined;
      if (bucket) {
        bucket.rows.push(row);
      } else {
        emptyRows.push(row);
      }
    }

    const result: ComputedRowGroupBucket[] = [];
    for (const bucket of buckets.values()) {
      bucket.totalCount =
        serverCountByKey.get(bucket.key) ?? bucket.rows.length;
      if (includeEmptyOptionBuckets || bucket.rows.length > 0) {
        result.push(bucket);
      }
    }

    if (emptyRows.length > 0 || serverCountByKey.has("__empty__")) {
      result.push({
        key: "__empty__",
        label: t("No value"),
        color: "gray",
        rows: emptyRows,
        totalCount: serverCountByKey.get("__empty__") ?? emptyRows.length,
        defaultCellPatch: { [groupByProperty.id]: null },
      });
    }

    return result;
  }

  if (groupByProperty.type === "checkbox") {
    const checkedRows = rows.filter((r) =>
      Boolean(r.cells?.[groupByProperty.id]),
    );
    const uncheckedRows = rows.filter((r) => !r.cells?.[groupByProperty.id]);
    return [
      {
        key: "true",
        label: t("True"),
        color: "green",
        rows: checkedRows,
        totalCount: serverCountByKey.get("true") ?? checkedRows.length,
        defaultCellPatch: { [groupByProperty.id]: true },
      },
      {
        key: "false",
        label: t("False"),
        color: "gray",
        rows: uncheckedRows,
        totalCount: serverCountByKey.get("false") ?? uncheckedRows.length,
        defaultCellPatch: { [groupByProperty.id]: false },
      },
    ];
  }

  if (groupByProperty.type === "person") {
    const memberMap = new Map(members.map((m) => [m.id, m]));
    const buckets = new Map<string, ComputedRowGroupBucket>();
    const unassigned: IBaseRow[] = [];

    for (const row of rows) {
      const val = row.cells?.[groupByProperty.id];
      const ids = Array.isArray(val) ? val : [];
      if (ids.length === 0) {
        unassigned.push(row);
        continue;
      }
      for (const userId of ids) {
        let bucket = buckets.get(userId);
        if (!bucket) {
          const member = memberMap.get(userId);
          bucket = {
            key: userId,
            label: member?.name ?? userId,
            color: "blue",
            rows: [],
            totalCount: 0,
            defaultCellPatch: { [groupByProperty.id]: [userId] },
          };
          buckets.set(userId, bucket);
        }
        bucket.rows.push(row);
      }
    }

    const result = Array.from(buckets.values()).map((b) => ({
      ...b,
      totalCount: serverCountByKey.get(b.key) ?? b.rows.length,
    }));

    if (unassigned.length > 0 || result.length === 0) {
      result.push({
        key: "__empty__",
        label: t("No value"),
        color: "gray",
        rows: unassigned,
        totalCount: serverCountByKey.get("__empty__") ?? unassigned.length,
        defaultCellPatch: { [groupByProperty.id]: null },
      });
    }

    return result;
  }

  return [
    {
      key: "__all__",
      label: groupByProperty.name,
      rows,
      totalCount: rows.length,
      defaultCellPatch: {},
    },
  ];
}
