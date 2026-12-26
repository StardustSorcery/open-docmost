import {
  isFormulaErrorValue,
  type BaseCellsMap,
  type FormulaErrorCode,
  type FormulaErrorValue,
  type FormulaEvaluatedValue,
  type FormulaPropertyOptions,
  type IBaseProperty,
  type IBaseRow,
  type MultiSelectPropertyOptions,
  type SelectPropertyOptions,
  type StatusPropertyOptions,
} from "../../types/open-base.types";

/**
 * Clean-room GNU AGPL-3.0 client formula syntax & `prop("...")` validator + preview evaluator.
 * Implemented strictly from `docs/v1-2-0/spec-open-base.md` §4 with zero dependency on
 * proprietary modules.
 */

const MAX_EXPRESSION_LENGTH = 4096;
const MAX_AST_DEPTH = 64;
const MAX_AST_NODES = 512;

export type ClientFormulaAstNode =
  | { kind: "literal"; value: string | number | boolean | null }
  | { kind: "prop"; propertyName: string }
  | { kind: "unary"; operator: "-" | "+" | "!"; operand: ClientFormulaAstNode }
  | {
      kind: "binary";
      operator:
        | "+"
        | "-"
        | "*"
        | "/"
        | "%"
        | "=="
        | "!="
        | "<"
        | "<="
        | ">"
        | ">="
        | "&&"
        | "||";
      left: ClientFormulaAstNode;
      right: ClientFormulaAstNode;
    }
  | { kind: "call"; callee: string; args: ClientFormulaAstNode[] };

export interface ClientFormulaValidationOptions {
  availableProperties?: ReadonlyArray<
    Pick<IBaseProperty, "id" | "name" | "type" | "typeOptions">
  >;
  /** When editing an existing formula column, detects self/mutual `#CYCLE!` references. */
  currentPropertyId?: string;
}

export interface ClientFormulaValidationResult {
  valid: boolean;
  referencedPropertyNames: string[];
  error?: FormulaErrorValue;
  ast?: ClientFormulaAstNode | null;
}

export interface ClientFormulaEvalContext {
  now?: Date;
  userNamesById?: ReadonlyMap<string, string>;
  pageTitlesById?: ReadonlyMap<string, string>;
  relationTitlesByRowId?: ReadonlyMap<string, string>;
}

export type ClientFormulaSampleRow = Pick<
  IBaseRow,
  "id" | "cells" | "creatorId" | "lastUpdatedById" | "createdAt" | "updatedAt"
>;

export interface ClientFormulaPreviewOptions extends ClientFormulaValidationOptions {
  sampleRow?: ClientFormulaSampleRow | null;
  formulaOptions?: Partial<FormulaPropertyOptions>;
  evalContext?: ClientFormulaEvalContext;
}

export interface ClientFormulaPreviewResult {
  validation: ClientFormulaValidationResult;
  value: FormulaEvaluatedValue;
  formatted: string;
}

function makeFormulaError(
  code: FormulaErrorCode,
  message: string,
): FormulaErrorValue {
  return {
    __formulaError: true,
    code,
    message,
  };
}

class FormulaParseException extends Error {
  readonly formulaError: FormulaErrorValue;

  constructor(code: FormulaErrorCode, message: string) {
    super(message);
    this.formulaError = makeFormulaError(code, message);
  }
}

type Token =
  | { type: "number"; value: number }
  | { type: "string"; value: string }
  | { type: "ident"; value: string; lower: string }
  | { type: "op"; value: string }
  | { type: "lparen" }
  | { type: "rparen" }
  | { type: "comma" }
  | { type: "eof" };

const BUILTIN_FUNCTION_ARITY: Record<string, { min: number; max: number }> = {
  prop: { min: 1, max: 1 },
  if: { min: 2, max: 3 },
  ifs: { min: 2, max: 64 },
  and: { min: 1, max: 64 },
  or: { min: 1, max: 64 },
  not: { min: 1, max: 1 },
  empty: { min: 1, max: 1 },
  coalesce: { min: 1, max: 64 },
  round: { min: 1, max: 2 },
  floor: { min: 1, max: 1 },
  ceil: { min: 1, max: 1 },
  abs: { min: 1, max: 1 },
  min: { min: 1, max: 64 },
  max: { min: 1, max: 64 },
  sum: { min: 1, max: 64 },
  pow: { min: 2, max: 2 },
  sqrt: { min: 1, max: 1 },
  mod: { min: 2, max: 2 },
  tonumber: { min: 1, max: 1 },
  pi: { min: 0, max: 0 },
  e: { min: 0, max: 0 },
  concat: { min: 1, max: 64 },
  join: { min: 2, max: 64 },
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

function tokenizeFormula(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = source.length;

  while (i < len) {
    const ch = source[i];
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i++;
      continue;
    }

    if (ch === "(") {
      tokens.push({ type: "lparen" });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen" });
      i++;
      continue;
    }
    if (ch === ",") {
      tokens.push({ type: "comma" });
      i++;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let str = "";
      let closed = false;
      while (i < len) {
        const cur = source[i];
        if (cur === "\\") {
          i++;
          if (i >= len) {
            throw new FormulaParseException(
              "#SYNTAX!",
              "Unterminated escape sequence in string literal",
            );
          }
          const esc = source[i];
          if (esc === "n") str += "\n";
          else if (esc === "r") str += "\r";
          else if (esc === "t") str += "\t";
          else str += esc;
          i++;
          continue;
        }
        if (cur === quote) {
          closed = true;
          i++;
          break;
        }
        str += cur;
        i++;
      }
      if (!closed) {
        throw new FormulaParseException(
          "#SYNTAX!",
          "Unterminated string literal",
        );
      }
      tokens.push({ type: "string", value: str });
      continue;
    }

    if (
      (ch >= "0" && ch <= "9") ||
      (ch === "." &&
        i + 1 < len &&
        source[i + 1] >= "0" &&
        source[i + 1] <= "9")
    ) {
      const start = i;
      let hasDot = false;
      while (i < len) {
        const c = source[i];
        if (c >= "0" && c <= "9") {
          i++;
        } else if (c === "." && !hasDot) {
          hasDot = true;
          i++;
        } else {
          break;
        }
      }
      const rawNum = source.slice(start, i);
      const parsed = Number(rawNum);
      if (!Number.isFinite(parsed)) {
        throw new FormulaParseException(
          "#SYNTAX!",
          `Invalid number literal: ${rawNum}`,
        );
      }
      tokens.push({ type: "number", value: parsed });
      continue;
    }

    const twoChar = source.slice(i, i + 2);
    if (
      twoChar === "||" ||
      twoChar === "&&" ||
      twoChar === "==" ||
      twoChar === "!=" ||
      twoChar === "<=" ||
      twoChar === ">="
    ) {
      tokens.push({ type: "op", value: twoChar });
      i += 2;
      continue;
    }

    if (
      ch === "+" ||
      ch === "-" ||
      ch === "*" ||
      ch === "/" ||
      ch === "%" ||
      ch === "!" ||
      ch === "<" ||
      ch === ">"
    ) {
      tokens.push({ type: "op", value: ch });
      i++;
      continue;
    }

    if ((ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z") || ch === "_") {
      const start = i;
      while (i < len) {
        const c = source[i];
        if (
          (c >= "A" && c <= "Z") ||
          (c >= "a" && c <= "z") ||
          (c >= "0" && c <= "9") ||
          c === "_"
        ) {
          i++;
        } else {
          break;
        }
      }
      const ident = source.slice(start, i);
      tokens.push({
        type: "ident",
        value: ident,
        lower: ident.toLowerCase(),
      });
      continue;
    }

    throw new FormulaParseException(
      "#SYNTAX!",
      `Unexpected character '${ch}' at position ${i}`,
    );
  }

  tokens.push({ type: "eof" });
  return tokens;
}

class FormulaParser {
  private pos = 0;
  private nodeCount = 0;
  readonly referencedPropertyNames: string[] = [];

  constructor(private readonly tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.pos] ?? { type: "eof" };
  }

  private next(): Token {
    const tok = this.peek();
    if (this.pos < this.tokens.length - 1) {
      this.pos++;
    }
    return tok;
  }

  private checkDepth(depth: number): void {
    if (depth > MAX_AST_DEPTH) {
      throw new FormulaParseException(
        "#SYNTAX!",
        "Formula exceeds complexity limit",
      );
    }
  }

  private registerNode<T extends ClientFormulaAstNode>(node: T): T {
    this.nodeCount++;
    if (this.nodeCount > MAX_AST_NODES) {
      throw new FormulaParseException(
        "#SYNTAX!",
        "Formula exceeds complexity limit",
      );
    }
    return node;
  }

  parse(): ClientFormulaAstNode {
    const expr = this.parseOr(1);
    if (this.peek().type !== "eof") {
      throw new FormulaParseException(
        "#SYNTAX!",
        "Unexpected trailing tokens in formula",
      );
    }
    return expr;
  }

  private parseOr(depth: number): ClientFormulaAstNode {
    this.checkDepth(depth);
    let left = this.parseAnd(depth);
    while (true) {
      const tok = this.peek();
      if (
        (tok.type === "op" && tok.value === "||") ||
        (tok.type === "ident" && tok.lower === "or")
      ) {
        this.next();
        const right = this.parseAnd(depth + 1);
        left = this.registerNode({
          kind: "binary",
          operator: "||",
          left,
          right,
        });
      } else {
        break;
      }
    }
    return left;
  }

  private parseAnd(depth: number): ClientFormulaAstNode {
    this.checkDepth(depth);
    let left = this.parseEquality(depth);
    while (true) {
      const tok = this.peek();
      if (
        (tok.type === "op" && tok.value === "&&") ||
        (tok.type === "ident" && tok.lower === "and")
      ) {
        this.next();
        const right = this.parseEquality(depth + 1);
        left = this.registerNode({
          kind: "binary",
          operator: "&&",
          left,
          right,
        });
      } else {
        break;
      }
    }
    return left;
  }

  private parseEquality(depth: number): ClientFormulaAstNode {
    this.checkDepth(depth);
    let left = this.parseRelational(depth);
    while (true) {
      const tok = this.peek();
      if (tok.type === "op" && (tok.value === "==" || tok.value === "!=")) {
        const operator = tok.value;
        this.next();
        const right = this.parseRelational(depth + 1);
        left = this.registerNode({
          kind: "binary",
          operator,
          left,
          right,
        });
      } else {
        break;
      }
    }
    return left;
  }

  private parseRelational(depth: number): ClientFormulaAstNode {
    this.checkDepth(depth);
    let left = this.parseAdditive(depth);
    while (true) {
      const tok = this.peek();
      if (
        tok.type === "op" &&
        (tok.value === "<" ||
          tok.value === "<=" ||
          tok.value === ">" ||
          tok.value === ">=")
      ) {
        const operator = tok.value;
        this.next();
        const right = this.parseAdditive(depth + 1);
        left = this.registerNode({
          kind: "binary",
          operator,
          left,
          right,
        });
      } else {
        break;
      }
    }
    return left;
  }

  private parseAdditive(depth: number): ClientFormulaAstNode {
    this.checkDepth(depth);
    let left = this.parseMultiplicative(depth);
    while (true) {
      const tok = this.peek();
      if (tok.type === "op" && (tok.value === "+" || tok.value === "-")) {
        const operator = tok.value;
        this.next();
        const right = this.parseMultiplicative(depth + 1);
        left = this.registerNode({
          kind: "binary",
          operator,
          left,
          right,
        });
      } else {
        break;
      }
    }
    return left;
  }

  private parseMultiplicative(depth: number): ClientFormulaAstNode {
    this.checkDepth(depth);
    let left = this.parseUnary(depth);
    while (true) {
      const tok = this.peek();
      if (
        tok.type === "op" &&
        (tok.value === "*" || tok.value === "/" || tok.value === "%")
      ) {
        const operator = tok.value;
        this.next();
        const right = this.parseUnary(depth + 1);
        left = this.registerNode({
          kind: "binary",
          operator,
          left,
          right,
        });
      } else {
        break;
      }
    }
    return left;
  }

  private parseUnary(depth: number): ClientFormulaAstNode {
    this.checkDepth(depth);
    const tok = this.peek();

    if (
      tok.type === "op" &&
      (tok.value === "-" || tok.value === "+" || tok.value === "!")
    ) {
      const operator = tok.value;
      this.next();
      const operand = this.parseUnary(depth + 1);
      return this.registerNode({
        kind: "unary",
        operator,
        operand,
      });
    }

    // `not expr` (when not followed by `(` which parses as `not(...)` function call)
    if (
      tok.type === "ident" &&
      tok.lower === "not" &&
      this.tokens[this.pos + 1]?.type !== "lparen"
    ) {
      this.next();
      const operand = this.parseUnary(depth + 1);
      return this.registerNode({
        kind: "unary",
        operator: "!",
        operand,
      });
    }

    return this.parsePrimary(depth);
  }

  private parsePrimary(depth: number): ClientFormulaAstNode {
    this.checkDepth(depth);
    const tok = this.peek();

    if (tok.type === "number") {
      this.next();
      return this.registerNode({ kind: "literal", value: tok.value });
    }

    if (tok.type === "string") {
      this.next();
      return this.registerNode({ kind: "literal", value: tok.value });
    }

    if (tok.type === "lparen") {
      this.next();
      const inner = this.parseOr(depth + 1);
      if (this.peek().type !== "rparen") {
        throw new FormulaParseException("#SYNTAX!", "Expected closing ')'");
      }
      this.next();
      return inner;
    }

    if (tok.type === "ident") {
      const nextTok = this.tokens[this.pos + 1];
      if (nextTok?.type === "lparen") {
        this.next(); // consume identifier
        this.next(); // consume '('
        const args: ClientFormulaAstNode[] = [];
        if (this.peek().type !== "rparen") {
          args.push(this.parseOr(depth + 1));
          while (this.peek().type === "comma") {
            this.next();
            args.push(this.parseOr(depth + 1));
          }
        }
        if (this.peek().type !== "rparen") {
          throw new FormulaParseException(
            "#SYNTAX!",
            `Expected ')' after arguments to ${tok.value}()`,
          );
        }
        this.next();

        const arity = BUILTIN_FUNCTION_ARITY[tok.lower];
        if (!arity) {
          throw new FormulaParseException(
            "#SYNTAX!",
            `Unknown function: ${tok.value}`,
          );
        }
        if (args.length < arity.min || args.length > arity.max) {
          throw new FormulaParseException(
            "#SYNTAX!",
            `Function ${tok.value}() expects ${arity.min === arity.max ? arity.min : `${arity.min}..${arity.max}`} arguments`,
          );
        }

        if (tok.lower === "prop") {
          const firstArg = args[0];
          if (
            firstArg.kind !== "literal" ||
            typeof firstArg.value !== "string"
          ) {
            throw new FormulaParseException(
              "#SYNTAX!",
              'prop() requires a string literal property name, e.g. prop("Title")',
            );
          }
          this.referencedPropertyNames.push(firstArg.value);
          return this.registerNode({
            kind: "prop",
            propertyName: firstArg.value,
          });
        }

        return this.registerNode({
          kind: "call",
          callee: tok.lower,
          args,
        });
      }

      if (tok.lower === "true") {
        this.next();
        return this.registerNode({ kind: "literal", value: true });
      }
      if (tok.lower === "false") {
        this.next();
        return this.registerNode({ kind: "literal", value: false });
      }
      if (tok.lower === "null") {
        this.next();
        return this.registerNode({ kind: "literal", value: null });
      }

      throw new FormulaParseException(
        "#SYNTAX!",
        `Unexpected identifier '${tok.value}' (use prop("${tok.value}") to reference a column)`,
      );
    }

    throw new FormulaParseException("#SYNTAX!", "Unexpected end of formula");
  }
}

function normalizePropertyName(name: string): string {
  return name.trim().toLowerCase();
}

function extractFormulaExpression(
  prop: Pick<IBaseProperty, "type" | "typeOptions">,
): string {
  if (prop.type !== "formula" || !prop.typeOptions) return "";
  const expr = (prop.typeOptions as Partial<FormulaPropertyOptions>).expression;
  return typeof expr === "string" ? expr : "";
}

function detectFormulaCycle(
  startPropertyId: string,
  candidateReferencedNames: readonly string[],
  propertiesByLowerName: ReadonlyMap<
    string,
    Pick<IBaseProperty, "id" | "name" | "type" | "typeOptions">
  >,
): boolean {
  const getNeighborIds = (propId: string): string[] => {
    if (propId === startPropertyId) {
      const ids: string[] = [];
      for (const refName of candidateReferencedNames) {
        const target = propertiesByLowerName.get(
          normalizePropertyName(refName),
        );
        if (target) ids.push(target.id);
      }
      return ids;
    }

    let foundProp:
      | Pick<IBaseProperty, "id" | "name" | "type" | "typeOptions">
      | undefined;
    for (const p of propertiesByLowerName.values()) {
      if (p.id === propId) {
        foundProp = p;
        break;
      }
    }
    if (!foundProp || foundProp.type !== "formula") return [];

    const expr = extractFormulaExpression(foundProp);
    if (!expr.trim()) return [];
    try {
      const parser = new FormulaParser(tokenizeFormula(expr));
      parser.parse();
      const ids: string[] = [];
      for (const refName of parser.referencedPropertyNames) {
        const target = propertiesByLowerName.get(
          normalizePropertyName(refName),
        );
        if (target) ids.push(target.id);
      }
      return ids;
    } catch {
      return [];
    }
  };

  const visited = new Set<string>();
  const queue = [...getNeighborIds(startPropertyId)];
  while (queue.length > 0) {
    const currentId = queue.shift()!;
    if (currentId === startPropertyId) {
      return true;
    }
    if (visited.has(currentId)) {
      continue;
    }
    visited.add(currentId);
    for (const nextId of getNeighborIds(currentId)) {
      queue.push(nextId);
    }
  }

  return false;
}

/**
 * Parses and validates a formula expression against complexity limits, `prop("...")` existence,
 * and self/mutual formula cycle checks.
 */
export function validateClientFormula(
  expression: string,
  options: ClientFormulaValidationOptions = {},
): ClientFormulaValidationResult {
  if (typeof expression !== "string") {
    return {
      valid: false,
      referencedPropertyNames: [],
      error: makeFormulaError(
        "#SYNTAX!",
        "Formula expression must be a string",
      ),
    };
  }

  if (expression.length > MAX_EXPRESSION_LENGTH) {
    return {
      valid: false,
      referencedPropertyNames: [],
      error: makeFormulaError("#SYNTAX!", "Formula exceeds complexity limit"),
    };
  }

  if (expression.trim().length === 0) {
    return {
      valid: true,
      referencedPropertyNames: [],
      ast: null,
    };
  }

  let parser: FormulaParser;
  let ast: ClientFormulaAstNode;
  try {
    const tokens = tokenizeFormula(expression);
    parser = new FormulaParser(tokens);
    ast = parser.parse();
  } catch (err) {
    if (err instanceof FormulaParseException) {
      return {
        valid: false,
        referencedPropertyNames: [],
        error: err.formulaError,
      };
    }
    return {
      valid: false,
      referencedPropertyNames: [],
      error: makeFormulaError("#SYNTAX!", "Invalid formula syntax"),
    };
  }

  const referencedPropertyNames = parser.referencedPropertyNames;

  if (options.availableProperties) {
    const propertiesByLowerName = new Map<
      string,
      Pick<IBaseProperty, "id" | "name" | "type" | "typeOptions">
    >();
    for (const prop of options.availableProperties) {
      propertiesByLowerName.set(normalizePropertyName(prop.name), prop);
    }

    for (const refName of referencedPropertyNames) {
      if (!propertiesByLowerName.has(normalizePropertyName(refName))) {
        return {
          valid: false,
          referencedPropertyNames,
          error: makeFormulaError(
            "#REF!",
            `Unknown property: ${refName.trim()}`,
          ),
          ast,
        };
      }
    }

    if (
      options.currentPropertyId &&
      detectFormulaCycle(
        options.currentPropertyId,
        referencedPropertyNames,
        propertiesByLowerName,
      )
    ) {
      return {
        valid: false,
        referencedPropertyNames,
        error: makeFormulaError("#CYCLE!", "Circular reference detected"),
        ast,
      };
    }
  }

  return {
    valid: true,
    referencedPropertyNames,
    ast,
  };
}

// ============================================================================
// Runtime Preview Evaluation
// ============================================================================

function isTruthy(
  val: Exclude<FormulaEvaluatedValue, FormulaErrorValue>,
): boolean {
  if (val === null) return false;
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val !== 0 && !Number.isNaN(val);
  if (typeof val === "string") return val.length > 0;
  if (Array.isArray(val)) return val.length > 0;
  return Boolean(val);
}

function isEmptyValue(
  val: Exclude<FormulaEvaluatedValue, FormulaErrorValue>,
): boolean {
  return val === null || val === "" || (Array.isArray(val) && val.length === 0);
}

function valueToString(
  val: Exclude<FormulaEvaluatedValue, FormulaErrorValue>,
): string {
  if (val === null) return "";
  if (Array.isArray(val)) return val.join(", ");
  return String(val);
}

function asNumeric(
  val: Exclude<FormulaEvaluatedValue, FormulaErrorValue>,
): number | FormulaErrorValue {
  if (val === null) return 0;
  if (typeof val === "number") return val;
  if (typeof val === "boolean") return val ? 1 : 0;
  return makeFormulaError("#TYPE!", "Expected a numeric value");
}

function parseDateOperand(
  val: Exclude<FormulaEvaluatedValue, FormulaErrorValue>,
): Date | FormulaErrorValue {
  if (typeof val !== "string" || !val.trim()) {
    return makeFormulaError("#TYPE!", "Expected a valid ISO date string");
  }
  const ts = Date.parse(val);
  if (Number.isNaN(ts)) {
    return makeFormulaError("#TYPE!", `Invalid date: ${val}`);
  }
  return new Date(ts);
}

type DateUnit = "years" | "months" | "days" | "hours" | "minutes" | "seconds";

function parseDateUnit(
  val: Exclude<FormulaEvaluatedValue, FormulaErrorValue>,
): DateUnit | FormulaErrorValue {
  if (typeof val !== "string") {
    return makeFormulaError("#TYPE!", "Date unit must be a string");
  }
  const u = val.trim().toLowerCase();
  if (
    u === "years" ||
    u === "months" ||
    u === "days" ||
    u === "hours" ||
    u === "minutes" ||
    u === "seconds"
  ) {
    return u;
  }
  return makeFormulaError("#ERROR!", `Unsupported date unit: ${val}`);
}

function addDateOffset(date: Date, amount: number, unit: DateUnit): Date {
  const next = new Date(date.getTime());
  switch (unit) {
    case "years":
      next.setUTCFullYear(next.getUTCFullYear() + amount);
      return next;
    case "months":
      next.setUTCMonth(next.getUTCMonth() + amount);
      return next;
    case "days":
      next.setUTCDate(next.getUTCDate() + amount);
      return next;
    case "hours":
      next.setUTCHours(next.getUTCHours() + amount);
      return next;
    case "minutes":
      next.setUTCMinutes(next.getUTCMinutes() + amount);
      return next;
    case "seconds":
      next.setUTCSeconds(next.getUTCSeconds() + amount);
      return next;
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function resolvePropertyCellValue(
  prop: Pick<IBaseProperty, "id" | "name" | "type" | "typeOptions">,
  row: ClientFormulaSampleRow,
  propertiesByLowerName: ReadonlyMap<
    string,
    Pick<IBaseProperty, "id" | "name" | "type" | "typeOptions">
  >,
  visitingFormulaIds: Set<string>,
  memoizedFormulas: Map<string, FormulaEvaluatedValue>,
  context: ClientFormulaEvalContext,
): FormulaEvaluatedValue {
  const cells: BaseCellsMap = row.cells ?? {};

  switch (prop.type) {
    case "formula": {
      if (memoizedFormulas.has(prop.id)) {
        return memoizedFormulas.get(prop.id)!;
      }
      if (visitingFormulaIds.has(prop.id)) {
        return makeFormulaError("#CYCLE!", "Circular reference detected");
      }
      visitingFormulaIds.add(prop.id);
      const expr = extractFormulaExpression(prop);
      let evaluated: FormulaEvaluatedValue;
      if (!expr.trim()) {
        evaluated = null;
      } else {
        try {
          const parser = new FormulaParser(tokenizeFormula(expr));
          const ast = parser.parse();
          evaluated = evaluateAst(
            ast,
            row,
            propertiesByLowerName,
            visitingFormulaIds,
            memoizedFormulas,
            context,
          );
        } catch (err) {
          evaluated =
            err instanceof FormulaParseException
              ? err.formulaError
              : makeFormulaError("#SYNTAX!", "Invalid formula syntax");
        }
      }
      visitingFormulaIds.delete(prop.id);
      memoizedFormulas.set(prop.id, evaluated);
      return evaluated;
    }

    case "select":
    case "status": {
      const rawId = cells[prop.id];
      if (typeof rawId !== "string" || !rawId) return null;
      const opts =
        (
          prop.typeOptions as
            | SelectPropertyOptions
            | StatusPropertyOptions
            | null
        )?.options ?? [];
      const matched = opts.find((o) => o.id === rawId || o.name === rawId);
      return matched ? matched.name : null;
    }

    case "multi_select": {
      const rawIds = cells[prop.id];
      if (!Array.isArray(rawIds)) return [];
      const opts =
        (prop.typeOptions as MultiSelectPropertyOptions | null)?.options ?? [];
      const names: string[] = [];
      for (const id of rawIds) {
        const matched = opts.find((o) => o.id === id || o.name === id);
        if (matched) names.push(matched.name);
      }
      return names;
    }

    case "checkbox":
      return Boolean(cells[prop.id]);

    case "number": {
      const val = cells[prop.id];
      return typeof val === "number" && Number.isFinite(val) ? val : null;
    }

    case "text":
    case "url":
    case "email":
    case "date": {
      const val = cells[prop.id];
      return typeof val === "string" ? val : null;
    }

    case "person": {
      const ids = cells[prop.id];
      if (!Array.isArray(ids)) return [];
      return ids.map((id) => context.userNamesById?.get(id) ?? id);
    }

    case "page": {
      const ids = cells[prop.id];
      if (!Array.isArray(ids)) return [];
      return ids.map((id) => context.pageTitlesById?.get(id) ?? id);
    }

    case "relation": {
      const ids = cells[prop.id];
      if (!Array.isArray(ids)) return [];
      return ids.map((id) => context.relationTitlesByRowId?.get(id) ?? id);
    }

    case "created_time":
      return row.createdAt ? new Date(row.createdAt).toISOString() : null;

    case "last_edited_time":
      return row.updatedAt ? new Date(row.updatedAt).toISOString() : null;

    case "created_by":
      if (!row.creatorId) return null;
      return context.userNamesById?.get(row.creatorId) ?? row.creatorId;

    case "last_edited_by":
      if (!row.lastUpdatedById) return null;
      return (
        context.userNamesById?.get(row.lastUpdatedById) ?? row.lastUpdatedById
      );
  }
}

function areEqualValues(
  a: Exclude<FormulaEvaluatedValue, FormulaErrorValue>,
  b: Exclude<FormulaEvaluatedValue, FormulaErrorValue>,
): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, idx) => v === b[idx]);
  }
  return a === b;
}

function evaluateAst(
  node: ClientFormulaAstNode,
  row: ClientFormulaSampleRow,
  propertiesByLowerName: ReadonlyMap<
    string,
    Pick<IBaseProperty, "id" | "name" | "type" | "typeOptions">
  >,
  visitingFormulaIds: Set<string>,
  memoizedFormulas: Map<string, FormulaEvaluatedValue>,
  context: ClientFormulaEvalContext,
): FormulaEvaluatedValue {
  switch (node.kind) {
    case "literal":
      return node.value;

    case "prop": {
      const target = propertiesByLowerName.get(
        normalizePropertyName(node.propertyName),
      );
      if (!target) {
        return makeFormulaError(
          "#REF!",
          `Unknown property: ${node.propertyName.trim()}`,
        );
      }
      return resolvePropertyCellValue(
        target,
        row,
        propertiesByLowerName,
        visitingFormulaIds,
        memoizedFormulas,
        context,
      );
    }

    case "unary": {
      const val = evaluateAst(
        node.operand,
        row,
        propertiesByLowerName,
        visitingFormulaIds,
        memoizedFormulas,
        context,
      );
      if (isFormulaErrorValue(val)) return val;
      if (node.operator === "!") {
        return !isTruthy(val);
      }
      const num = asNumeric(val);
      if (isFormulaErrorValue(num)) return num;
      return node.operator === "-" ? -num : +num;
    }

    case "binary": {
      if (node.operator === "&&") {
        const left = evaluateAst(
          node.left,
          row,
          propertiesByLowerName,
          visitingFormulaIds,
          memoizedFormulas,
          context,
        );
        if (isFormulaErrorValue(left)) return left;
        if (!isTruthy(left)) return false;
        const right = evaluateAst(
          node.right,
          row,
          propertiesByLowerName,
          visitingFormulaIds,
          memoizedFormulas,
          context,
        );
        if (isFormulaErrorValue(right)) return right;
        return isTruthy(right);
      }

      if (node.operator === "||") {
        const left = evaluateAst(
          node.left,
          row,
          propertiesByLowerName,
          visitingFormulaIds,
          memoizedFormulas,
          context,
        );
        if (isFormulaErrorValue(left)) return left;
        if (isTruthy(left)) return true;
        const right = evaluateAst(
          node.right,
          row,
          propertiesByLowerName,
          visitingFormulaIds,
          memoizedFormulas,
          context,
        );
        if (isFormulaErrorValue(right)) return right;
        return isTruthy(right);
      }

      const left = evaluateAst(
        node.left,
        row,
        propertiesByLowerName,
        visitingFormulaIds,
        memoizedFormulas,
        context,
      );
      if (isFormulaErrorValue(left)) return left;

      const right = evaluateAst(
        node.right,
        row,
        propertiesByLowerName,
        visitingFormulaIds,
        memoizedFormulas,
        context,
      );
      if (isFormulaErrorValue(right)) return right;

      if (node.operator === "==") {
        return areEqualValues(left, right);
      }
      if (node.operator === "!=") {
        return !areEqualValues(left, right);
      }

      if (node.operator === "+") {
        if (typeof left === "string" || typeof right === "string") {
          return valueToString(left) + valueToString(right);
        }
        const ln = asNumeric(left);
        if (isFormulaErrorValue(ln)) return ln;
        const rn = asNumeric(right);
        if (isFormulaErrorValue(rn)) return rn;
        return ln + rn;
      }

      if (
        node.operator === "<" ||
        node.operator === "<=" ||
        node.operator === ">" ||
        node.operator === ">="
      ) {
        if (typeof left === "string" && typeof right === "string") {
          if (node.operator === "<") return left < right;
          if (node.operator === "<=") return left <= right;
          if (node.operator === ">") return left > right;
          return left >= right;
        }
        const ln = asNumeric(left);
        if (isFormulaErrorValue(ln)) return ln;
        const rn = asNumeric(right);
        if (isFormulaErrorValue(rn)) return rn;
        if (node.operator === "<") return ln < rn;
        if (node.operator === "<=") return ln <= rn;
        if (node.operator === ">") return ln > rn;
        return ln >= rn;
      }

      const ln = asNumeric(left);
      if (isFormulaErrorValue(ln)) return ln;
      const rn = asNumeric(right);
      if (isFormulaErrorValue(rn)) return rn;

      if (node.operator === "-") return ln - rn;
      if (node.operator === "*") return ln * rn;
      if (node.operator === "/" || node.operator === "%") {
        if (rn === 0) {
          return makeFormulaError("#DIV/0!", "Division by zero");
        }
        return node.operator === "/" ? ln / rn : ln % rn;
      }

      return makeFormulaError("#ERROR!", "Unknown binary operator");
    }

    case "call": {
      const evalArg = (idx: number): FormulaEvaluatedValue =>
        evaluateAst(
          node.args[idx],
          row,
          propertiesByLowerName,
          visitingFormulaIds,
          memoizedFormulas,
          context,
        );

      // Lazy branching & short-circuit functions
      if (node.callee === "if") {
        const cond = evalArg(0);
        if (isFormulaErrorValue(cond)) return cond;
        if (isTruthy(cond)) {
          return evalArg(1);
        }
        return node.args.length >= 3 ? evalArg(2) : null;
      }

      if (node.callee === "ifs") {
        const pairCount = Math.floor(node.args.length / 2);
        for (let i = 0; i < pairCount; i++) {
          const cond = evalArg(i * 2);
          if (isFormulaErrorValue(cond)) return cond;
          if (isTruthy(cond)) {
            return evalArg(i * 2 + 1);
          }
        }
        return node.args.length % 2 === 1
          ? evalArg(node.args.length - 1)
          : null;
      }

      if (node.callee === "and") {
        for (let i = 0; i < node.args.length; i++) {
          const v = evalArg(i);
          if (isFormulaErrorValue(v)) return v;
          if (!isTruthy(v)) return false;
        }
        return true;
      }

      if (node.callee === "or") {
        for (let i = 0; i < node.args.length; i++) {
          const v = evalArg(i);
          if (isFormulaErrorValue(v)) return v;
          if (isTruthy(v)) return true;
        }
        return false;
      }

      // Eager functions: evaluate all arguments & propagate first error
      const evaluatedArgs: Array<
        Exclude<FormulaEvaluatedValue, FormulaErrorValue>
      > = [];
      for (let i = 0; i < node.args.length; i++) {
        const v = evalArg(i);
        if (isFormulaErrorValue(v)) return v;
        evaluatedArgs.push(v);
      }

      switch (node.callee) {
        case "not":
          return !isTruthy(evaluatedArgs[0]);
        case "empty":
          return isEmptyValue(evaluatedArgs[0]);
        case "coalesce": {
          for (const v of evaluatedArgs) {
            if (!isEmptyValue(v)) return v;
          }
          return null;
        }
        case "pi":
          return Math.PI;
        case "e":
          return Math.E;
        case "abs": {
          const n = asNumeric(evaluatedArgs[0]);
          return isFormulaErrorValue(n) ? n : Math.abs(n);
        }
        case "floor": {
          const n = asNumeric(evaluatedArgs[0]);
          return isFormulaErrorValue(n) ? n : Math.floor(n);
        }
        case "ceil": {
          const n = asNumeric(evaluatedArgs[0]);
          return isFormulaErrorValue(n) ? n : Math.ceil(n);
        }
        case "round": {
          const n = asNumeric(evaluatedArgs[0]);
          if (isFormulaErrorValue(n)) return n;
          const prec =
            evaluatedArgs.length >= 2 ? asNumeric(evaluatedArgs[1]) : 0;
          if (isFormulaErrorValue(prec)) return prec;
          const factor = Math.pow(10, Math.trunc(prec));
          return Math.round(n * factor) / factor;
        }
        case "pow": {
          const base = asNumeric(evaluatedArgs[0]);
          if (isFormulaErrorValue(base)) return base;
          const exp = asNumeric(evaluatedArgs[1]);
          if (isFormulaErrorValue(exp)) return exp;
          const res = Math.pow(base, exp);
          return Number.isFinite(res)
            ? res
            : makeFormulaError("#ERROR!", "Invalid power operation");
        }
        case "sqrt": {
          const n = asNumeric(evaluatedArgs[0]);
          if (isFormulaErrorValue(n)) return n;
          if (n < 0) {
            return makeFormulaError(
              "#ERROR!",
              "sqrt() requires a non-negative number",
            );
          }
          return Math.sqrt(n);
        }
        case "mod": {
          const a = asNumeric(evaluatedArgs[0]);
          if (isFormulaErrorValue(a)) return a;
          const b = asNumeric(evaluatedArgs[1]);
          if (isFormulaErrorValue(b)) return b;
          if (b === 0) {
            return makeFormulaError("#DIV/0!", "Modulo by zero");
          }
          return a % b;
        }
        case "min":
        case "max":
        case "sum": {
          const nums: number[] = [];
          for (const arg of evaluatedArgs) {
            const n = asNumeric(arg);
            if (isFormulaErrorValue(n)) return n;
            nums.push(n);
          }
          if (node.callee === "sum") {
            return nums.reduce((acc, cur) => acc + cur, 0);
          }
          return node.callee === "min" ? Math.min(...nums) : Math.max(...nums);
        }
        case "tonumber": {
          const v = evaluatedArgs[0];
          if (v === null || v === "") return null;
          if (typeof v === "number") return v;
          if (typeof v === "boolean") return v ? 1 : 0;
          if (typeof v === "string") {
            const parsed = Number(v.trim());
            return Number.isFinite(parsed)
              ? parsed
              : makeFormulaError("#TYPE!", `Cannot convert '${v}' to number`);
          }
          return makeFormulaError("#TYPE!", "Cannot convert list to number");
        }
        case "concat":
          return evaluatedArgs.map(valueToString).join("");
        case "join": {
          const sep = valueToString(evaluatedArgs[0]);
          const parts: string[] = [];
          for (let i = 1; i < evaluatedArgs.length; i++) {
            const item = evaluatedArgs[i];
            if (Array.isArray(item)) {
              for (const sub of item) parts.push(sub);
            } else if (item !== null) {
              parts.push(valueToString(item));
            }
          }
          return parts.join(sep);
        }
        case "length": {
          const v = evaluatedArgs[0];
          if (v === null) return 0;
          if (Array.isArray(v) || typeof v === "string") return v.length;
          return String(v).length;
        }
        case "lower":
          return valueToString(evaluatedArgs[0]).toLowerCase();
        case "upper":
          return valueToString(evaluatedArgs[0]).toUpperCase();
        case "trim":
          return valueToString(evaluatedArgs[0]).trim();
        case "contains": {
          const haystack = evaluatedArgs[0];
          const needle = valueToString(evaluatedArgs[1]);
          if (Array.isArray(haystack)) {
            return haystack.includes(needle);
          }
          return valueToString(haystack).includes(needle);
        }
        case "startswith":
          return valueToString(evaluatedArgs[0]).startsWith(
            valueToString(evaluatedArgs[1]),
          );
        case "endswith":
          return valueToString(evaluatedArgs[0]).endsWith(
            valueToString(evaluatedArgs[1]),
          );
        case "replace": {
          const s = valueToString(evaluatedArgs[0]);
          const search = valueToString(evaluatedArgs[1]);
          const replacement = valueToString(evaluatedArgs[2]);
          if (!search) return s;
          const idx = s.indexOf(search);
          return idx === -1
            ? s
            : s.slice(0, idx) + replacement + s.slice(idx + search.length);
        }
        case "replaceall": {
          const s = valueToString(evaluatedArgs[0]);
          const search = valueToString(evaluatedArgs[1]);
          const replacement = valueToString(evaluatedArgs[2]);
          if (!search) return s;
          return s.split(search).join(replacement);
        }
        case "slice": {
          const s = valueToString(evaluatedArgs[0]);
          const start = asNumeric(evaluatedArgs[1]);
          if (isFormulaErrorValue(start)) return start;
          if (evaluatedArgs.length >= 3 && evaluatedArgs[2] !== null) {
            const end = asNumeric(evaluatedArgs[2]);
            if (isFormulaErrorValue(end)) return end;
            return s.slice(Math.trunc(start), Math.trunc(end));
          }
          return s.slice(Math.trunc(start));
        }
        case "tostring":
        case "format":
          return valueToString(evaluatedArgs[0]);
        case "now":
          return (context.now ?? new Date()).toISOString();
        case "today":
          return (context.now ?? new Date()).toISOString().slice(0, 10);
        case "datebetween": {
          const d1 = parseDateOperand(evaluatedArgs[0]);
          if (isFormulaErrorValue(d1)) return d1;
          const d2 = parseDateOperand(evaluatedArgs[1]);
          if (isFormulaErrorValue(d2)) return d2;
          const unit = parseDateUnit(evaluatedArgs[2]);
          if (isFormulaErrorValue(unit)) return unit;

          const diffMs = d1.getTime() - d2.getTime();
          switch (unit) {
            case "seconds":
              return Math.trunc(diffMs / 1000);
            case "minutes":
              return Math.trunc(diffMs / 60_000);
            case "hours":
              return Math.trunc(diffMs / 3_600_000);
            case "days":
              return Math.trunc(diffMs / 86_400_000);
            case "months":
              return (
                (d1.getUTCFullYear() - d2.getUTCFullYear()) * 12 +
                (d1.getUTCMonth() - d2.getUTCMonth())
              );
            case "years":
              return d1.getUTCFullYear() - d2.getUTCFullYear();
          }
          break;
        }
        case "dateadd":
        case "datesubtract": {
          const d = parseDateOperand(evaluatedArgs[0]);
          if (isFormulaErrorValue(d)) return d;
          const amt = asNumeric(evaluatedArgs[1]);
          if (isFormulaErrorValue(amt)) return amt;
          const unit = parseDateUnit(evaluatedArgs[2]);
          if (isFormulaErrorValue(unit)) return unit;
          const signedAmount =
            node.callee === "datesubtract" ? -Math.trunc(amt) : Math.trunc(amt);
          return addDateOffset(d, signedAmount, unit).toISOString();
        }
        case "formatdate": {
          const d = parseDateOperand(evaluatedArgs[0]);
          if (isFormulaErrorValue(d)) return d;
          const pattern = valueToString(evaluatedArgs[1]);
          return pattern
            .replace(/YYYY/g, String(d.getUTCFullYear()))
            .replace(/MM/g, pad2(d.getUTCMonth() + 1))
            .replace(/DD/g, pad2(d.getUTCDate()))
            .replace(/HH/g, pad2(d.getUTCHours()))
            .replace(/mm/g, pad2(d.getUTCMinutes()))
            .replace(/ss/g, pad2(d.getUTCSeconds()));
        }
        case "year": {
          const d = parseDateOperand(evaluatedArgs[0]);
          return isFormulaErrorValue(d) ? d : d.getUTCFullYear();
        }
        case "month": {
          const d = parseDateOperand(evaluatedArgs[0]);
          return isFormulaErrorValue(d) ? d : d.getUTCMonth() + 1;
        }
        case "day": {
          const d = parseDateOperand(evaluatedArgs[0]);
          return isFormulaErrorValue(d) ? d : d.getUTCDate();
        }
      }

      return makeFormulaError(
        "#ERROR!",
        `Unsupported function: ${node.callee}`,
      );
    }
  }
}

const EMPTY_SAMPLE_ROW: ClientFormulaSampleRow = {
  id: "preview-row",
  cells: {},
  creatorId: null,
  lastUpdatedById: null,
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
};

/**
 * Evaluates a formula expression against a sample row on the client for instant preview.
 */
export function evaluateClientFormula(
  expression: string,
  availableProperties: ReadonlyArray<
    Pick<IBaseProperty, "id" | "name" | "type" | "typeOptions">
  > = [],
  sampleRow?: ClientFormulaSampleRow | null,
  context: ClientFormulaEvalContext = {},
  currentPropertyId?: string,
): FormulaEvaluatedValue {
  const validation = validateClientFormula(expression, {
    availableProperties,
    currentPropertyId,
  });
  if (!validation.valid) {
    return (
      validation.error ??
      makeFormulaError("#SYNTAX!", "Invalid formula expression")
    );
  }
  if (!validation.ast) {
    return null;
  }

  const propertiesByLowerName = new Map<
    string,
    Pick<IBaseProperty, "id" | "name" | "type" | "typeOptions">
  >();
  for (const prop of availableProperties) {
    propertiesByLowerName.set(normalizePropertyName(prop.name), prop);
  }

  const visiting = new Set<string>();
  if (currentPropertyId) {
    visiting.add(currentPropertyId);
  }

  return evaluateAst(
    validation.ast,
    sampleRow ?? EMPTY_SAMPLE_ROW,
    propertiesByLowerName,
    visiting,
    new Map(),
    context,
  );
}

/**
 * Formats an evaluated formula value according to `FormulaPropertyOptions` (`resultFormat`,
 * `currencyCode`, `precision`) for display in the formula editor preview banner.
 */
export function formatClientFormulaPreview(
  value: FormulaEvaluatedValue,
  formulaOptions?: Partial<FormulaPropertyOptions>,
): string {
  if (isFormulaErrorValue(value)) {
    return `${value.code} (${value.message})`;
  }
  if (value === null) {
    return "—";
  }

  const format = formulaOptions?.resultFormat ?? "auto";
  const precision =
    typeof formulaOptions?.precision === "number"
      ? Math.min(8, Math.max(0, Math.trunc(formulaOptions.precision)))
      : undefined;

  if (typeof value === "number") {
    if (format === "percent") {
      const scaled = value * 100;
      return `${precision !== undefined ? scaled.toFixed(precision) : scaled}%`;
    }
    if (format === "currency") {
      const currency = formulaOptions?.currencyCode?.trim() || "USD";
      try {
        return new Intl.NumberFormat(undefined, {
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
        return `${currency} ${precision !== undefined ? value.toFixed(precision) : value}`;
      }
    }
    if (precision !== undefined) {
      return value.toFixed(precision);
    }
    return String(value);
  }

  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }

  if (Array.isArray(value)) {
    return value.length > 0 ? value.join(", ") : "—";
  }

  return value || "—";
}

/**
 * Combined validation + live row evaluation helper for the column formula popover UI.
 */
export function previewClientFormula(
  expression: string,
  options: ClientFormulaPreviewOptions = {},
): ClientFormulaPreviewResult {
  const validation = validateClientFormula(expression, {
    availableProperties: options.availableProperties,
    currentPropertyId: options.currentPropertyId,
  });

  if (!validation.valid) {
    const errVal =
      validation.error ??
      makeFormulaError("#SYNTAX!", "Invalid formula expression");
    return {
      validation,
      value: errVal,
      formatted: formatClientFormulaPreview(errVal, options.formulaOptions),
    };
  }

  const value = validation.ast
    ? evaluateClientFormula(
        expression,
        options.availableProperties ?? [],
        options.sampleRow,
        options.evalContext,
        options.currentPropertyId,
      )
    : null;

  return {
    validation,
    value,
    formatted: formatClientFormulaPreview(value, options.formulaOptions),
  };
}
