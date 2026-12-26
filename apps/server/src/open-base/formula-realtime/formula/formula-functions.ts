import {
  FormulaAstNode,
  FormulaEvalContext,
  FormulaEvaluatedValue,
  FormulaErrorValue,
} from '../../open-base.interfaces';
import { createFormulaError, isFormulaError } from './formula-lexer';

export interface FunctionAritySpec {
  min: number;
  max: number;
}

const FUNCTION_ARITIES: Readonly<Record<string, FunctionAritySpec>> = {
  // Logic & Null
  if: { min: 2, max: 3 },
  ifs: { min: 2, max: Number.POSITIVE_INFINITY },
  and: { min: 1, max: Number.POSITIVE_INFINITY },
  or: { min: 1, max: Number.POSITIVE_INFINITY },
  not: { min: 1, max: 1 },
  empty: { min: 1, max: 1 },
  coalesce: { min: 1, max: Number.POSITIVE_INFINITY },

  // Math
  round: { min: 1, max: 2 },
  floor: { min: 1, max: 1 },
  ceil: { min: 1, max: 1 },
  abs: { min: 1, max: 1 },
  min: { min: 1, max: Number.POSITIVE_INFINITY },
  max: { min: 1, max: Number.POSITIVE_INFINITY },
  sum: { min: 1, max: Number.POSITIVE_INFINITY },
  pow: { min: 2, max: 2 },
  sqrt: { min: 1, max: 1 },
  mod: { min: 2, max: 2 },
  tonumber: { min: 1, max: 1 },
  pi: { min: 0, max: 0 },
  e: { min: 0, max: 0 },

  // String & List
  concat: { min: 1, max: Number.POSITIVE_INFINITY },
  join: { min: 1, max: Number.POSITIVE_INFINITY },
  length: { min: 1, max: 1 },
  lower: { min: 1, max: 1 },
  upper: { min: 1, max: 1 },
  trim: { min: 1, max: 1 },
  contains: { min: 2, max: 2 },
  startswith: { min: 2, max: 2 },
  endswith: { min: 2, max: 2 },
  replace: { min: 3, max: 3 },
  replaceall: { min: 3, max: 3 },
  slice: { min: 2, max: 3 },
  tostring: { min: 1, max: 1 },
  format: { min: 1, max: 1 },

  // Date
  now: { min: 0, max: 0 },
  today: { min: 0, max: 0 },
  datebetween: { min: 3, max: 3 },
  dateadd: { min: 3, max: 3 },
  datesubtract: { min: 3, max: 3 },
  formatdate: { min: 2, max: 2 },
  year: { min: 1, max: 1 },
  month: { min: 1, max: 1 },
  day: { min: 1, max: 1 },
};

export function getFunctionAritySpec(
  lowerName: string,
): FunctionAritySpec | undefined {
  return FUNCTION_ARITIES[lowerName];
}

export function isTruthyFormulaValue(val: FormulaEvaluatedValue): boolean {
  if (val === null || isFormulaError(val)) return false;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0 && !Number.isNaN(val);
  if (typeof val === 'string') return val.length > 0;
  if (Array.isArray(val)) return val.length > 0;
  return false;
}

export function formulaValueToString(val: FormulaEvaluatedValue): string {
  if (val === null || isFormulaError(val)) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) return val.join(', ');
  return '';
}

function asStrictNumber(
  val: FormulaEvaluatedValue,
  fnName: string,
): number | FormulaErrorValue {
  if (val === null) return 0;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return createFormulaError('#TYPE!', `${fnName}() expects a numeric argument`);
}

function asStrictString(
  val: FormulaEvaluatedValue,
  fnName: string,
): string | FormulaErrorValue {
  if (val === null) return '';
  if (typeof val === 'string') return val;
  return createFormulaError('#TYPE!', `${fnName}() expects a string argument`);
}

export function daysInUtcMonth(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

interface ParsedFormulaDate {
  date: Date;
  dateOnly: boolean;
}

function parseFormulaDate(
  val: FormulaEvaluatedValue,
  fnName: string,
): ParsedFormulaDate | null | FormulaErrorValue {
  if (val === null || val === '') return null;
  if (typeof val !== 'string') {
    return createFormulaError('#TYPE!', `${fnName}() expects a date string`);
  }

  const trimmed = val.trim();
  if (trimmed === '') return null;

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})(T.+)?$/.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > daysInUtcMonth(year, month)
    ) {
      return createFormulaError('#TYPE!', `Invalid calendar date "${trimmed}"`);
    }

    if (!isoMatch[4]) {
      return {
        date: new Date(Date.UTC(year, month - 1, day)),
        dateOnly: true,
      };
    }

    const parsedMs = Date.parse(trimmed);
    if (Number.isNaN(parsedMs)) {
      return createFormulaError('#TYPE!', `Invalid ISO datetime "${trimmed}"`);
    }
    return {
      date: new Date(parsedMs),
      dateOnly: false,
    };
  }

  const fallbackMs = Date.parse(trimmed);
  if (Number.isNaN(fallbackMs)) {
    return createFormulaError('#TYPE!', `Invalid date "${trimmed}"`);
  }
  return {
    date: new Date(fallbackMs),
    dateOnly: false,
  };
}

type CanonicalDateUnit =
  | 'years'
  | 'months'
  | 'weeks'
  | 'days'
  | 'hours'
  | 'minutes'
  | 'seconds';

function normalizeDateUnit(
  raw: FormulaEvaluatedValue,
  fnName: string,
): CanonicalDateUnit | FormulaErrorValue {
  if (typeof raw !== 'string') {
    return createFormulaError('#TYPE!', `${fnName}() unit must be a string`);
  }
  switch (raw.trim().toLowerCase()) {
    case 'years':
    case 'year':
      return 'years';
    case 'months':
    case 'month':
      return 'months';
    case 'weeks':
    case 'week':
      return 'weeks';
    case 'days':
    case 'day':
      return 'days';
    case 'hours':
    case 'hour':
      return 'hours';
    case 'minutes':
    case 'minute':
      return 'minutes';
    case 'seconds':
    case 'second':
      return 'seconds';
    default:
      return createFormulaError(
        '#TYPE!',
        `Unsupported date unit "${raw}" in ${fnName}()`,
      );
  }
}

function addUtcMonthsClamped(base: Date, deltaMonths: number): Date {
  const startYear = base.getUTCFullYear();
  const startMonth = base.getUTCMonth();
  const startDay = base.getUTCDate();

  const totalMonths = startYear * 12 + startMonth + deltaMonths;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth0 = ((totalMonths % 12) + 12) % 12;
  const maxDay = daysInUtcMonth(targetYear, targetMonth0 + 1);
  const clampedDay = Math.min(startDay, maxDay);

  return new Date(
    Date.UTC(
      targetYear,
      targetMonth0,
      clampedDay,
      base.getUTCHours(),
      base.getUTCMinutes(),
      base.getUTCSeconds(),
      base.getUTCMilliseconds(),
    ),
  );
}

function shiftDate(
  parsed: ParsedFormulaDate,
  amount: number,
  unit: CanonicalDateUnit,
): string {
  let result: Date;
  let keepDateOnly = parsed.dateOnly && Number.isInteger(amount);

  switch (unit) {
    case 'years':
      result = addUtcMonthsClamped(parsed.date, Math.trunc(amount) * 12);
      break;
    case 'months':
      result = addUtcMonthsClamped(parsed.date, Math.trunc(amount));
      break;
    case 'weeks':
      result = new Date(parsed.date.getTime() + amount * 7 * 86_400_000);
      break;
    case 'days':
      result = new Date(parsed.date.getTime() + amount * 86_400_000);
      break;
    case 'hours':
      keepDateOnly = false;
      result = new Date(parsed.date.getTime() + amount * 3_600_000);
      break;
    case 'minutes':
      keepDateOnly = false;
      result = new Date(parsed.date.getTime() + amount * 60_000);
      break;
    case 'seconds':
      keepDateOnly = false;
      result = new Date(parsed.date.getTime() + amount * 1_000);
      break;
  }

  return keepDateOnly
    ? result.toISOString().slice(0, 10)
    : result.toISOString();
}

function computeCalendarMonthsBetween(d1: Date, d2: Date): number {
  const sign = d1.getTime() >= d2.getTime() ? 1 : -1;
  const later = sign === 1 ? d1 : d2;
  const earlier = sign === 1 ? d2 : d1;

  let months =
    (later.getUTCFullYear() - earlier.getUTCFullYear()) * 12 +
    (later.getUTCMonth() - earlier.getUTCMonth());

  const anchor = addUtcMonthsClamped(earlier, months);
  if (anchor.getTime() > later.getTime()) {
    months--;
  }

  return months === 0 ? 0 : sign * months;
}

export function evaluateBuiltinFunction(
  calleeLower: string,
  argNodes: readonly FormulaAstNode[],
  evalNode: (node: FormulaAstNode) => FormulaEvaluatedValue,
  context?: FormulaEvalContext,
): FormulaEvaluatedValue {
  // 1. Lazy functions
  switch (calleeLower) {
    case 'if': {
      const cond = evalNode(argNodes[0]);
      if (isFormulaError(cond)) return cond;
      if (isTruthyFormulaValue(cond)) {
        return evalNode(argNodes[1]);
      }
      return argNodes.length >= 3 ? evalNode(argNodes[2]) : null;
    }

    case 'ifs': {
      const pairLimit = Math.floor(argNodes.length / 2) * 2;
      for (let i = 0; i < pairLimit; i += 2) {
        const cond = evalNode(argNodes[i]);
        if (isFormulaError(cond)) return cond;
        if (isTruthyFormulaValue(cond)) {
          return evalNode(argNodes[i + 1]);
        }
      }
      if (argNodes.length % 2 === 1) {
        return evalNode(argNodes[argNodes.length - 1]);
      }
      return null;
    }

    case 'and': {
      for (const argNode of argNodes) {
        const val = evalNode(argNode);
        if (isFormulaError(val)) return val;
        if (!isTruthyFormulaValue(val)) return false;
      }
      return true;
    }

    case 'or': {
      for (const argNode of argNodes) {
        const val = evalNode(argNode);
        if (isFormulaError(val)) return val;
        if (isTruthyFormulaValue(val)) return true;
      }
      return false;
    }

    case 'coalesce': {
      for (const argNode of argNodes) {
        const val = evalNode(argNode);
        if (isFormulaError(val)) return val;
        if (val !== null) return val;
      }
      return null;
    }
  }

  // 2. Eager functions: evaluate all args & propagate first error
  const args: FormulaEvaluatedValue[] = [];
  for (const argNode of argNodes) {
    const val = evalNode(argNode);
    if (isFormulaError(val)) return val;
    args.push(val);
  }

  switch (calleeLower) {
    case 'not':
      return !isTruthyFormulaValue(args[0]);

    case 'empty': {
      const x = args[0];
      return x === null || x === '' || (Array.isArray(x) && x.length === 0);
    }

    // Math functions
    case 'round': {
      const n = asStrictNumber(args[0], 'round');
      if (isFormulaError(n)) return n;
      const prec = args.length >= 2 ? asStrictNumber(args[1], 'round') : 0;
      if (isFormulaError(prec)) return prec;
      const intPrec = Math.trunc(prec);
      if (intPrec < -15 || intPrec > 15) {
        return createFormulaError('#ERROR!', 'round() precision out of range');
      }
      const factor = Math.pow(10, intPrec);
      const rounded =
        intPrec >= 0
          ? Math.round((n + Number.EPSILON * Math.sign(n || 1)) * factor) /
            factor
          : Math.round(n * factor) / factor;
      return Object.is(rounded, -0) ? 0 : rounded;
    }

    case 'floor': {
      const n = asStrictNumber(args[0], 'floor');
      return isFormulaError(n) ? n : Math.floor(n);
    }

    case 'ceil': {
      const n = asStrictNumber(args[0], 'ceil');
      return isFormulaError(n) ? n : Math.ceil(n);
    }

    case 'abs': {
      const n = asStrictNumber(args[0], 'abs');
      return isFormulaError(n) ? n : Math.abs(n);
    }

    case 'min': {
      const nums: number[] = [];
      for (const a of args) {
        if (a === null) continue;
        const n = asStrictNumber(a, 'min');
        if (isFormulaError(n)) return n;
        nums.push(n);
      }
      return nums.length === 0 ? null : Math.min(...nums);
    }

    case 'max': {
      const nums: number[] = [];
      for (const a of args) {
        if (a === null) continue;
        const n = asStrictNumber(a, 'max');
        if (isFormulaError(n)) return n;
        nums.push(n);
      }
      return nums.length === 0 ? null : Math.max(...nums);
    }

    case 'sum': {
      let total = 0;
      for (const a of args) {
        if (a === null) continue;
        const n = asStrictNumber(a, 'sum');
        if (isFormulaError(n)) return n;
        total += n;
      }
      return total;
    }

    case 'pow': {
      const base = asStrictNumber(args[0], 'pow');
      if (isFormulaError(base)) return base;
      const exp = asStrictNumber(args[1], 'pow');
      if (isFormulaError(exp)) return exp;
      const res = Math.pow(base, exp);
      if (!Number.isFinite(res)) {
        return createFormulaError('#ERROR!', 'pow() result is not finite');
      }
      return res;
    }

    case 'sqrt': {
      const n = asStrictNumber(args[0], 'sqrt');
      if (isFormulaError(n)) return n;
      if (n < 0) {
        return createFormulaError(
          '#ERROR!',
          'sqrt() of negative number is undefined',
        );
      }
      return Math.sqrt(n);
    }

    case 'mod': {
      const a = asStrictNumber(args[0], 'mod');
      if (isFormulaError(a)) return a;
      const b = asStrictNumber(args[1], 'mod');
      if (isFormulaError(b)) return b;
      if (b === 0) {
        return createFormulaError('#DIV/0!', 'Division by zero in mod()');
      }
      const res = a % b;
      return Object.is(res, -0) ? 0 : res;
    }

    case 'tonumber': {
      const x = args[0];
      if (x === null || x === '') return null;
      if (typeof x === 'number') {
        return Number.isFinite(x)
          ? x
          : createFormulaError('#ERROR!', 'Invalid number');
      }
      if (typeof x === 'boolean') return x ? 1 : 0;
      if (typeof x === 'string') {
        const trimmed = x.trim();
        if (trimmed === '') return null;
        const parsed = Number(trimmed);
        if (Number.isFinite(parsed)) return parsed;
        return createFormulaError('#TYPE!', `Cannot convert "${x}" to number`);
      }
      return createFormulaError('#TYPE!', 'Cannot convert list to number');
    }

    case 'pi':
      return Math.PI;

    case 'e':
      return Math.E;

    // String & List functions
    case 'concat': {
      if (args.length > 0 && args.every((a) => Array.isArray(a))) {
        return (args as string[][]).flat();
      }
      return args.map((a) => formulaValueToString(a)).join('');
    }

    case 'join': {
      const sep = asStrictString(args[0], 'join');
      if (isFormulaError(sep)) return sep;
      const items: string[] = [];
      for (let i = 1; i < args.length; i++) {
        const item = args[i];
        if (item === null) continue;
        if (Array.isArray(item)) {
          items.push(...item);
        } else {
          items.push(formulaValueToString(item));
        }
      }
      return items.join(sep);
    }

    case 'length': {
      const x = args[0];
      if (x === null) return 0;
      if (typeof x === 'string' || Array.isArray(x)) return x.length;
      return createFormulaError('#TYPE!', 'length() expects a string or list');
    }

    case 'lower': {
      const s = asStrictString(args[0], 'lower');
      return isFormulaError(s) ? s : s.toLowerCase();
    }

    case 'upper': {
      const s = asStrictString(args[0], 'upper');
      return isFormulaError(s) ? s : s.toUpperCase();
    }

    case 'trim': {
      const s = asStrictString(args[0], 'trim');
      return isFormulaError(s) ? s : s.trim();
    }

    case 'contains': {
      const haystack = args[0];
      const needle = args[1];
      if (haystack === null || needle === null) return false;
      const needleStr = formulaValueToString(needle);
      if (Array.isArray(haystack)) {
        return haystack.includes(needleStr);
      }
      if (typeof haystack === 'string') {
        return haystack.includes(needleStr);
      }
      return createFormulaError(
        '#TYPE!',
        'contains() expects a string or list as first argument',
      );
    }

    case 'startswith': {
      if (args[0] === null || args[1] === null) return false;
      const s = asStrictString(args[0], 'startsWith');
      if (isFormulaError(s)) return s;
      const prefix = asStrictString(args[1], 'startsWith');
      if (isFormulaError(prefix)) return prefix;
      return s.startsWith(prefix);
    }

    case 'endswith': {
      if (args[0] === null || args[1] === null) return false;
      const s = asStrictString(args[0], 'endsWith');
      if (isFormulaError(s)) return s;
      const suffix = asStrictString(args[1], 'endsWith');
      if (isFormulaError(suffix)) return suffix;
      return s.endsWith(suffix);
    }

    case 'replace': {
      const s = asStrictString(args[0], 'replace');
      if (isFormulaError(s)) return s;
      const search = asStrictString(args[1], 'replace');
      if (isFormulaError(search)) return search;
      const replacement = asStrictString(args[2], 'replace');
      if (isFormulaError(replacement)) return replacement;
      if (search === '') return replacement + s;
      const idx = s.indexOf(search);
      if (idx === -1) return s;
      return s.slice(0, idx) + replacement + s.slice(idx + search.length);
    }

    case 'replaceall': {
      const s = asStrictString(args[0], 'replaceAll');
      if (isFormulaError(s)) return s;
      const search = asStrictString(args[1], 'replaceAll');
      if (isFormulaError(search)) return search;
      const replacement = asStrictString(args[2], 'replaceAll');
      if (isFormulaError(replacement)) return replacement;
      return s.split(search).join(replacement);
    }

    case 'slice': {
      const target = args[0];
      const start = asStrictNumber(args[1], 'slice');
      if (isFormulaError(start)) return start;
      let endIdx: number | undefined;
      if (args.length >= 3 && args[2] !== null) {
        const endVal = asStrictNumber(args[2], 'slice');
        if (isFormulaError(endVal)) return endVal;
        endIdx = Math.trunc(endVal);
      }
      if (target === null) return '';
      if (typeof target === 'string' || Array.isArray(target)) {
        return target.slice(Math.trunc(start), endIdx);
      }
      return createFormulaError('#TYPE!', 'slice() expects a string or list');
    }

    case 'tostring':
    case 'format':
      return formulaValueToString(args[0]);

    // Date functions
    case 'now':
      return (context?.now ?? new Date()).toISOString();

    case 'today':
      return (context?.now ?? new Date()).toISOString().slice(0, 10);

    case 'dateadd':
    case 'datesubtract': {
      const fnLabel = calleeLower === 'dateadd' ? 'dateAdd' : 'dateSubtract';
      const parsed = parseFormulaDate(args[0], fnLabel);
      if (parsed === null) return null;
      if (isFormulaError(parsed)) return parsed;
      const amount = asStrictNumber(args[1], fnLabel);
      if (isFormulaError(amount)) return amount;
      const unit = normalizeDateUnit(args[2], fnLabel);
      if (isFormulaError(unit)) return unit;
      const signedAmount = calleeLower === 'dateadd' ? amount : -amount;
      return shiftDate(parsed, signedAmount, unit);
    }

    case 'datebetween': {
      const d1 = parseFormulaDate(args[0], 'dateBetween');
      if (d1 === null) return null;
      if (isFormulaError(d1)) return d1;
      const d2 = parseFormulaDate(args[1], 'dateBetween');
      if (d2 === null) return null;
      if (isFormulaError(d2)) return d2;
      const unit = normalizeDateUnit(args[2], 'dateBetween');
      if (isFormulaError(unit)) return unit;

      const diffMs = d1.date.getTime() - d2.date.getTime();
      let res: number;
      switch (unit) {
        case 'seconds':
          res = Math.trunc(diffMs / 1_000);
          break;
        case 'minutes':
          res = Math.trunc(diffMs / 60_000);
          break;
        case 'hours':
          res = Math.trunc(diffMs / 3_600_000);
          break;
        case 'days':
          res = Math.trunc(diffMs / 86_400_000);
          break;
        case 'weeks':
          res = Math.trunc(diffMs / (7 * 86_400_000));
          break;
        case 'months':
          res = computeCalendarMonthsBetween(d1.date, d2.date);
          break;
        case 'years':
          res = Math.trunc(computeCalendarMonthsBetween(d1.date, d2.date) / 12);
          break;
      }
      return Object.is(res, -0) ? 0 : res;
    }

    case 'formatdate': {
      const parsed = parseFormulaDate(args[0], 'formatDate');
      if (parsed === null) return null;
      if (isFormulaError(parsed)) return parsed;
      if (typeof args[1] !== 'string') {
        return createFormulaError(
          '#TYPE!',
          'formatDate() pattern must be a string',
        );
      }
      const dt = parsed.date;
      const tokens: Record<string, string> = {
        YYYY: String(dt.getUTCFullYear()).padStart(4, '0'),
        MM: String(dt.getUTCMonth() + 1).padStart(2, '0'),
        DD: String(dt.getUTCDate()).padStart(2, '0'),
        HH: String(dt.getUTCHours()).padStart(2, '0'),
        mm: String(dt.getUTCMinutes()).padStart(2, '0'),
        ss: String(dt.getUTCSeconds()).padStart(2, '0'),
      };
      return args[1].replace(
        /YYYY|MM|DD|HH|mm|ss/g,
        (match) => tokens[match] ?? match,
      );
    }

    case 'year': {
      const parsed = parseFormulaDate(args[0], 'year');
      if (parsed === null) return null;
      if (isFormulaError(parsed)) return parsed;
      return parsed.date.getUTCFullYear();
    }

    case 'month': {
      const parsed = parseFormulaDate(args[0], 'month');
      if (parsed === null) return null;
      if (isFormulaError(parsed)) return parsed;
      return parsed.date.getUTCMonth() + 1;
    }

    case 'day': {
      const parsed = parseFormulaDate(args[0], 'day');
      if (parsed === null) return null;
      if (isFormulaError(parsed)) return parsed;
      return parsed.date.getUTCDate();
    }

    default:
      return createFormulaError('#SYNTAX!', `Unknown function: ${calleeLower}`);
  }
}
