import {
  FormulaErrorCode,
  FormulaErrorValue,
} from '../../open-base.interfaces';

export const MAX_FORMULA_LENGTH = 4096;

export type FormulaOperatorTokenValue =
  | '+'
  | '-'
  | '*'
  | '/'
  | '%'
  | '=='
  | '!='
  | '<'
  | '<='
  | '>'
  | '>='
  | '&&'
  | '||'
  | '!';

export type FormulaToken =
  | { kind: 'number'; value: number; pos: number }
  | { kind: 'string'; value: string; pos: number }
  | { kind: 'identifier'; value: string; pos: number }
  | { kind: 'operator'; value: FormulaOperatorTokenValue; pos: number }
  | { kind: 'lparen'; pos: number }
  | { kind: 'rparen'; pos: number }
  | { kind: 'comma'; pos: number }
  | { kind: 'eof'; pos: number };

export interface LexResult {
  ok: boolean;
  tokens?: FormulaToken[];
  error?: FormulaErrorValue;
}

export function createFormulaError(
  code: FormulaErrorCode,
  message: string,
): FormulaErrorValue {
  return {
    __formulaError: true,
    code,
    message,
  };
}

export function isFormulaError(value: unknown): value is FormulaErrorValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as FormulaErrorValue).__formulaError === true &&
    typeof (value as FormulaErrorValue).code === 'string'
  );
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function isIdentStart(ch: string): boolean {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || isDigit(ch);
}

export function tokenizeFormula(expression: string): LexResult {
  if (expression.length > MAX_FORMULA_LENGTH) {
    return {
      ok: false,
      error: createFormulaError('#SYNTAX!', 'Formula exceeds complexity limit'),
    };
  }

  const tokens: FormulaToken[] = [];
  const len = expression.length;
  let i = 0;

  while (i < len) {
    const ch = expression[i];

    // Skip whitespace
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }

    // Numbers: 42, 3.14, .5, 1e-3
    if (
      isDigit(ch) ||
      (ch === '.' && i + 1 < len && isDigit(expression[i + 1]))
    ) {
      const start = i;
      let hasDot = false;

      if (expression[i] === '.') {
        hasDot = true;
        i++;
      }

      while (i < len && isDigit(expression[i])) {
        i++;
      }

      if (i < len && expression[i] === '.') {
        if (hasDot) {
          return {
            ok: false,
            error: createFormulaError(
              '#SYNTAX!',
              `Invalid numeric literal at position ${start}`,
            ),
          };
        }
        hasDot = true;
        i++;
        if (i >= len || !isDigit(expression[i])) {
          return {
            ok: false,
            error: createFormulaError(
              '#SYNTAX!',
              `Expected digits after decimal point at position ${start}`,
            ),
          };
        }
        while (i < len && isDigit(expression[i])) {
          i++;
        }
      }

      if (i < len && (expression[i] === 'e' || expression[i] === 'E')) {
        i++;
        if (i < len && (expression[i] === '+' || expression[i] === '-')) {
          i++;
        }
        if (i >= len || !isDigit(expression[i])) {
          return {
            ok: false,
            error: createFormulaError(
              '#SYNTAX!',
              `Invalid exponent in numeric literal at position ${start}`,
            ),
          };
        }
        while (i < len && isDigit(expression[i])) {
          i++;
        }
      }

      if (i < len && (isIdentStart(expression[i]) || expression[i] === '.')) {
        return {
          ok: false,
          error: createFormulaError(
            '#SYNTAX!',
            `Unexpected character after numeric literal at position ${i}`,
          ),
        };
      }

      const raw = expression.slice(start, i);
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) {
        return {
          ok: false,
          error: createFormulaError(
            '#SYNTAX!',
            `Numeric literal out of range at position ${start}`,
          ),
        };
      }

      tokens.push({ kind: 'number', value: parsed, pos: start });
      continue;
    }

    // String literals: "..." or '...'
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      i++;
      let value = '';
      let closed = false;

      while (i < len) {
        const cur = expression[i];
        if (cur === quote) {
          i++;
          closed = true;
          break;
        }
        if (cur === '\\') {
          i++;
          if (i >= len) {
            return {
              ok: false,
              error: createFormulaError(
                '#SYNTAX!',
                `Unterminated escape sequence at position ${start}`,
              ),
            };
          }
          const esc = expression[i];
          switch (esc) {
            case 'n':
              value += '\n';
              break;
            case 'r':
              value += '\r';
              break;
            case 't':
              value += '\t';
              break;
            case '\\':
              value += '\\';
              break;
            case '"':
              value += '"';
              break;
            case "'":
              value += "'";
              break;
            case 'u': {
              const hex = expression.slice(i + 1, i + 5);
              if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
                return {
                  ok: false,
                  error: createFormulaError(
                    '#SYNTAX!',
                    `Invalid unicode escape at position ${i}`,
                  ),
                };
              }
              value += String.fromCharCode(Number.parseInt(hex, 16));
              i += 4;
              break;
            }
            default:
              value += esc;
              break;
          }
          i++;
          continue;
        }

        value += cur;
        i++;
      }

      if (!closed) {
        return {
          ok: false,
          error: createFormulaError(
            '#SYNTAX!',
            `Unterminated string literal starting at position ${start}`,
          ),
        };
      }

      tokens.push({ kind: 'string', value, pos: start });
      continue;
    }

    // Identifiers and keywords
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < len && isIdentPart(expression[i])) {
        i++;
      }
      tokens.push({
        kind: 'identifier',
        value: expression.slice(start, i),
        pos: start,
      });
      continue;
    }

    // Two-character operators
    const twoChar = expression.slice(i, i + 2);
    if (
      twoChar === '||' ||
      twoChar === '&&' ||
      twoChar === '==' ||
      twoChar === '!=' ||
      twoChar === '<=' ||
      twoChar === '>='
    ) {
      tokens.push({ kind: 'operator', value: twoChar, pos: i });
      i += 2;
      continue;
    }

    // Punctuation
    if (ch === '(') {
      tokens.push({ kind: 'lparen', pos: i });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen', pos: i });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ kind: 'comma', pos: i });
      i++;
      continue;
    }

    // Single-character operators
    if (
      ch === '+' ||
      ch === '-' ||
      ch === '*' ||
      ch === '/' ||
      ch === '%' ||
      ch === '<' ||
      ch === '>' ||
      ch === '!'
    ) {
      tokens.push({ kind: 'operator', value: ch, pos: i });
      i++;
      continue;
    }

    return {
      ok: false,
      error: createFormulaError(
        '#SYNTAX!',
        `Unexpected character "${ch}" at position ${i}`,
      ),
    };
  }

  tokens.push({ kind: 'eof', pos: len });
  return { ok: true, tokens };
}
