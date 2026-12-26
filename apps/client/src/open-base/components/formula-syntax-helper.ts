import type {
  FormulaErrorCode,
  FormulaPropertyOptions,
  IBaseProperty,
} from "../types/open-base.types";

/**
 * Clean-room UI formula syntax & `prop("...")` dependency checker for `<BaseColumnHeader />`.
 * Keeps `components/` 100% self-contained with zero cross-slice imports.
 */

export type FormulaTranslateFn = (
  key: string,
  opts?: Record<string, unknown>,
) => string;

const defaultFormulaTranslate: FormulaTranslateFn = (key, opts) => {
  if (!opts) return key;
  return Object.entries(opts).reduce(
    (acc, [k, v]) =>
      acc.replace(new RegExp(`{{\\s*${k}\\s*}}`, "g"), String(v)),
    key,
  );
};

export interface FormulaValidationResult {
  valid: boolean;
  referencedPropertyIds?: string[];
  code?: FormulaErrorCode;
  message?: string;
}

type TokenType =
  | "number"
  | "string"
  | "ident"
  | "op"
  | "lparen"
  | "rparen"
  | "comma"
  | "eof";

interface Token {
  type: TokenType;
  value: string;
}

const MAX_FORMULA_CHARS = 4096;
const MAX_AST_DEPTH = 64;
const MAX_AST_NODES = 512;

function tokenizeFormula(
  src: string,
  t: FormulaTranslateFn = defaultFormulaTranslate,
): Token[] | { error: string } {
  const tokens: Token[] = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (ch === "(") {
      tokens.push({ type: "lparen", value: "(" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen", value: ")" });
      i += 1;
      continue;
    }
    if (ch === ",") {
      tokens.push({ type: "comma", value: "," });
      i += 1;
      continue;
    }

    // String literal
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let val = "";
      let closed = false;
      while (i < src.length) {
        const c = src[i];
        if (c === "\\") {
          if (i + 1 >= src.length) {
            return { error: t("Unterminated escape in string literal") };
          }
          val += src[i + 1];
          i += 2;
          continue;
        }
        if (c === quote) {
          closed = true;
          i += 1;
          break;
        }
        val += c;
        i += 1;
      }
      if (!closed) {
        return { error: t("Unterminated string literal") };
      }
      tokens.push({ type: "string", value: val });
      continue;
    }

    // Multi-char operators
    const two = src.slice(i, i + 2);
    if (
      two === "||" ||
      two === "&&" ||
      two === "==" ||
      two === "!=" ||
      two === "<=" ||
      two === ">="
    ) {
      tokens.push({ type: "op", value: two });
      i += 2;
      continue;
    }

    if ("+-*/%<>!".includes(ch)) {
      tokens.push({ type: "op", value: ch });
      i += 1;
      continue;
    }

    // Number literal
    if (/\d/.test(ch) || (ch === "." && /\d/.test(src[i + 1] ?? ""))) {
      let num = "";
      let dots = 0;
      while (i < src.length && (/\d/.test(src[i]) || src[i] === ".")) {
        if (src[i] === ".") dots += 1;
        if (dots > 1) return { error: t("Invalid numeric literal") };
        num += src[i];
        i += 1;
      }
      tokens.push({ type: "number", value: num });
      continue;
    }

    // Identifier / keyword
    if (/[A-Za-z_]/.test(ch)) {
      let ident = "";
      while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) {
        ident += src[i];
        i += 1;
      }
      const lower = ident.toLowerCase();
      if (lower === "and" || lower === "or" || lower === "not") {
        tokens.push({ type: "op", value: lower });
      } else {
        tokens.push({ type: "ident", value: ident });
      }
      continue;
    }

    return { error: t('Unexpected character "{{char}}"', { char: ch }) };
  }

  tokens.push({ type: "eof", value: "" });
  return tokens;
}

interface ParseState {
  tokens: Token[];
  pos: number;
  nodeCount: number;
  propNames: string[];
  t: FormulaTranslateFn;
}

function bumpNode(state: ParseState, depth: number): string | null {
  state.nodeCount += 1;
  if (depth > MAX_AST_DEPTH || state.nodeCount > MAX_AST_NODES) {
    return state.t("Formula exceeds complexity limit");
  }
  return null;
}

function parseExpression(state: ParseState, depth: number): string | null {
  return parseOr(state, depth + 1);
}

function parseOr(state: ParseState, depth: number): string | null {
  let err = parseAnd(state, depth + 1);
  if (err) return err;
  while (
    state.tokens[state.pos]?.type === "op" &&
    (state.tokens[state.pos].value === "||" ||
      state.tokens[state.pos].value === "or")
  ) {
    state.pos += 1;
    err = bumpNode(state, depth);
    if (err) return err;
    err = parseAnd(state, depth + 1);
    if (err) return err;
  }
  return null;
}

function parseAnd(state: ParseState, depth: number): string | null {
  let err = parseEquality(state, depth + 1);
  if (err) return err;
  while (
    state.tokens[state.pos]?.type === "op" &&
    (state.tokens[state.pos].value === "&&" ||
      state.tokens[state.pos].value === "and")
  ) {
    state.pos += 1;
    err = bumpNode(state, depth);
    if (err) return err;
    err = parseEquality(state, depth + 1);
    if (err) return err;
  }
  return null;
}

function parseEquality(state: ParseState, depth: number): string | null {
  let err = parseRel(state, depth + 1);
  if (err) return err;
  while (
    state.tokens[state.pos]?.type === "op" &&
    (state.tokens[state.pos].value === "==" ||
      state.tokens[state.pos].value === "!=")
  ) {
    state.pos += 1;
    err = bumpNode(state, depth);
    if (err) return err;
    err = parseRel(state, depth + 1);
    if (err) return err;
  }
  return null;
}

function parseRel(state: ParseState, depth: number): string | null {
  let err = parseAdd(state, depth + 1);
  if (err) return err;
  while (
    state.tokens[state.pos]?.type === "op" &&
    ["<", "<=", ">", ">="].includes(state.tokens[state.pos].value)
  ) {
    state.pos += 1;
    err = bumpNode(state, depth);
    if (err) return err;
    err = parseAdd(state, depth + 1);
    if (err) return err;
  }
  return null;
}

function parseAdd(state: ParseState, depth: number): string | null {
  let err = parseMul(state, depth + 1);
  if (err) return err;
  while (
    state.tokens[state.pos]?.type === "op" &&
    (state.tokens[state.pos].value === "+" ||
      state.tokens[state.pos].value === "-")
  ) {
    state.pos += 1;
    err = bumpNode(state, depth);
    if (err) return err;
    err = parseMul(state, depth + 1);
    if (err) return err;
  }
  return null;
}

function parseMul(state: ParseState, depth: number): string | null {
  let err = parseUnary(state, depth + 1);
  if (err) return err;
  while (
    state.tokens[state.pos]?.type === "op" &&
    ["*", "/", "%"].includes(state.tokens[state.pos].value)
  ) {
    state.pos += 1;
    err = bumpNode(state, depth);
    if (err) return err;
    err = parseUnary(state, depth + 1);
    if (err) return err;
  }
  return null;
}

function parseUnary(state: ParseState, depth: number): string | null {
  const tok = state.tokens[state.pos];
  if (tok?.type === "op" && ["-", "+", "!", "not"].includes(tok.value)) {
    state.pos += 1;
    const err = bumpNode(state, depth);
    if (err) return err;
    return parseUnary(state, depth + 1);
  }
  return parsePrimary(state, depth + 1);
}

function parsePrimary(state: ParseState, depth: number): string | null {
  const err = bumpNode(state, depth);
  if (err) return err;

  const tok = state.tokens[state.pos];
  if (!tok || tok.type === "eof") {
    return state.t("Unexpected end of formula");
  }

  if (tok.type === "number" || tok.type === "string") {
    state.pos += 1;
    return null;
  }

  if (tok.type === "lparen") {
    state.pos += 1;
    const innerErr = parseExpression(state, depth + 1);
    if (innerErr) return innerErr;
    if (state.tokens[state.pos]?.type !== "rparen") {
      return state.t('Expected closing ")"');
    }
    state.pos += 1;
    return null;
  }

  if (tok.type === "ident") {
    const lower = tok.value.toLowerCase();
    if (lower === "true" || lower === "false" || lower === "null") {
      if (state.tokens[state.pos + 1]?.type !== "lparen") {
        state.pos += 1;
        return null;
      }
    }

    state.pos += 1;
    if (state.tokens[state.pos]?.type !== "lparen") {
      return state.t(
        'Unexpected identifier "{{ident}}" (use prop("{{ident}}") to reference a column)',
        { ident: tok.value },
      );
    }
    state.pos += 1; // consume '('

    const isPropFn = lower === "prop";
    let argCount = 0;
    let firstStringArg: string | null = null;

    if (state.tokens[state.pos]?.type !== "rparen") {
      while (true) {
        if (
          argCount === 0 &&
          state.tokens[state.pos]?.type === "string" &&
          state.tokens[state.pos + 1]?.type === "rparen"
        ) {
          firstStringArg = state.tokens[state.pos].value;
        }
        const argErr = parseExpression(state, depth + 1);
        if (argErr) return argErr;
        argCount += 1;
        if (state.tokens[state.pos]?.type === "comma") {
          state.pos += 1;
          continue;
        }
        break;
      }
    }

    if (state.tokens[state.pos]?.type !== "rparen") {
      return state.t('Expected closing ")" in {{fn}}(...)', { fn: tok.value });
    }
    state.pos += 1;

    if (isPropFn) {
      if (argCount !== 1) {
        return state.t('prop("...") requires exactly 1 property name argument');
      }
      if (firstStringArg !== null) {
        state.propNames.push(firstStringArg);
      }
    }

    return null;
  }

  return state.t('Unexpected token "{{token}}"', { token: tok.value });
}

function extractFormulaPropReferences(expression: string): string[] {
  const tokenized = tokenizeFormula(expression);
  if (!Array.isArray(tokenized)) return [];
  const state: ParseState = {
    tokens: tokenized,
    pos: 0,
    nodeCount: 0,
    propNames: [],
    t: defaultFormulaTranslate,
  };
  const err = parseExpression(state, 0);
  if (err || state.tokens[state.pos]?.type !== "eof") return [];
  return state.propNames;
}

export function validateFormulaSyntax(
  expression: string,
  properties: IBaseProperty[],
  currentPropertyId?: string,
  t: FormulaTranslateFn = defaultFormulaTranslate,
): FormulaValidationResult {
  if (expression.length > MAX_FORMULA_CHARS) {
    return {
      valid: false,
      code: "#SYNTAX!",
      message: t("Formula exceeds complexity limit"),
    };
  }

  const trimmed = expression.trim();
  if (!trimmed) {
    return { valid: true, referencedPropertyIds: [] };
  }

  const tokenized = tokenizeFormula(trimmed, t);
  if (!Array.isArray(tokenized)) {
    return {
      valid: false,
      code: "#SYNTAX!",
      message: tokenized.error,
    };
  }

  const state: ParseState = {
    tokens: tokenized,
    pos: 0,
    nodeCount: 0,
    propNames: [],
    t,
  };

  const syntaxErr = parseExpression(state, 0);
  if (syntaxErr) {
    return {
      valid: false,
      code: "#SYNTAX!",
      message: syntaxErr,
    };
  }

  if (state.tokens[state.pos]?.type !== "eof") {
    return {
      valid: false,
      code: "#SYNTAX!",
      message: t('Unexpected trailing token "{{token}}"', {
        token: state.tokens[state.pos].value,
      }),
    };
  }

  const propByNormalizedName = new Map(
    properties.map((p) => [p.name.trim().toLowerCase(), p]),
  );
  const referencedIds: string[] = [];

  for (const name of state.propNames) {
    const target = propByNormalizedName.get(name.trim().toLowerCase());
    if (!target) {
      return {
        valid: false,
        code: "#REF!",
        message: t("Unknown property: {{name}}", { name }),
      };
    }
    referencedIds.push(target.id);
  }

  // Check direct or transitive formula cycles when editing an existing property
  if (currentPropertyId) {
    const visited = new Set<string>();
    const hasCycleToCurrent = (candidateIds: string[]): boolean => {
      for (const id of candidateIds) {
        if (id === currentPropertyId) return true;
        if (visited.has(id)) continue;
        visited.add(id);
        const targetProp = properties.find((p) => p.id === id);
        if (targetProp?.type === "formula") {
          const expr =
            (targetProp.typeOptions as FormulaPropertyOptions | null)
              ?.expression ?? "";
          const nestedNames = extractFormulaPropReferences(expr);
          const nestedIds = nestedNames
            .map((n) => propByNormalizedName.get(n.trim().toLowerCase())?.id)
            .filter((v): v is string => Boolean(v));
          if (hasCycleToCurrent(nestedIds)) {
            return true;
          }
        }
      }
      return false;
    };

    if (hasCycleToCurrent(referencedIds)) {
      return {
        valid: false,
        code: "#CYCLE!",
        message: t("Circular reference detected"),
      };
    }
  }

  return {
    valid: true,
    referencedPropertyIds: Array.from(new Set(referencedIds)),
  };
}
