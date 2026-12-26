import { FormulaAstNode, FormulaErrorValue } from '../../open-base.interfaces';
import { getFunctionAritySpec } from './formula-functions';
import {
  createFormulaError,
  FormulaOperatorTokenValue,
  FormulaToken,
  tokenizeFormula,
} from './formula-lexer';

export const MAX_AST_DEPTH = 64;
export const MAX_AST_NODES = 512;

export interface ParseFormulaResult {
  ok: boolean;
  ast?: FormulaAstNode | null;
  referencedPropertyNames?: string[];
  error?: FormulaErrorValue;
}

class ParseAbortError extends Error {
  constructor(public readonly formulaError: FormulaErrorValue) {
    super(formulaError.message);
  }
}

class RecursiveDescentFormulaParser {
  private index = 0;
  private nodeCount = 0;
  private readonly referencedProps: string[] = [];
  private readonly referencedPropsSeen = new Set<string>();

  constructor(private readonly tokens: readonly FormulaToken[]) {}

  parseRoot(): {
    ast: FormulaAstNode;
    referencedPropertyNames: string[];
  } {
    const ast = this.parseExpression(0);
    const trailing = this.peek();
    if (trailing.kind !== 'eof') {
      throw new ParseAbortError(
        createFormulaError(
          '#SYNTAX!',
          `Unexpected token at position ${trailing.pos}`,
        ),
      );
    }
    if (computeAstDepth(ast) > MAX_AST_DEPTH) {
      throw new ParseAbortError(
        createFormulaError('#SYNTAX!', 'Formula exceeds complexity limit'),
      );
    }
    return {
      ast,
      referencedPropertyNames: this.referencedProps,
    };
  }

  private peek(offset = 0): FormulaToken {
    const target = this.index + offset;
    return target < this.tokens.length
      ? this.tokens[target]
      : this.tokens[this.tokens.length - 1];
  }

  private consume(): FormulaToken {
    const tok = this.peek();
    if (this.index < this.tokens.length - 1) {
      this.index++;
    }
    return tok;
  }

  private checkDepth(depth: number): void {
    if (depth > MAX_AST_DEPTH) {
      throw new ParseAbortError(
        createFormulaError('#SYNTAX!', 'Formula exceeds complexity limit'),
      );
    }
  }

  private registerNode<T extends FormulaAstNode>(node: T): T {
    this.nodeCount++;
    if (this.nodeCount > MAX_AST_NODES) {
      throw new ParseAbortError(
        createFormulaError('#SYNTAX!', 'Formula exceeds complexity limit'),
      );
    }
    return node;
  }

  private recordPropertyReference(name: string): void {
    const key = name.trim().toLowerCase();
    if (!this.referencedPropsSeen.has(key)) {
      this.referencedPropsSeen.add(key);
      this.referencedProps.push(name);
    }
  }

  private parseExpression(depth: number): FormulaAstNode {
    this.checkDepth(depth);
    return this.parseOrExpr(depth);
  }

  private parseOrExpr(depth: number): FormulaAstNode {
    let left = this.parseAndExpr(depth);
    while (this.isBinaryOrToken(this.peek())) {
      this.consume();
      const right = this.parseAndExpr(depth);
      left = this.registerNode({
        kind: 'binary',
        operator: '||',
        left,
        right,
      });
    }
    return left;
  }

  private parseAndExpr(depth: number): FormulaAstNode {
    let left = this.parseEqualityExpr(depth);
    while (this.isBinaryAndToken(this.peek())) {
      this.consume();
      const right = this.parseEqualityExpr(depth);
      left = this.registerNode({
        kind: 'binary',
        operator: '&&',
        left,
        right,
      });
    }
    return left;
  }

  private parseEqualityExpr(depth: number): FormulaAstNode {
    let left = this.parseRelationalExpr(depth);
    while (this.isOperator(this.peek(), '==', '!=')) {
      const op = (this.consume() as { kind: 'operator'; value: '==' | '!=' })
        .value;
      const right = this.parseRelationalExpr(depth);
      left = this.registerNode({
        kind: 'binary',
        operator: op,
        left,
        right,
      });
    }
    return left;
  }

  private parseRelationalExpr(depth: number): FormulaAstNode {
    let left = this.parseAdditiveExpr(depth);
    while (this.isOperator(this.peek(), '<', '<=', '>', '>=')) {
      const op = (
        this.consume() as {
          kind: 'operator';
          value: '<' | '<=' | '>' | '>=';
        }
      ).value;
      const right = this.parseAdditiveExpr(depth);
      left = this.registerNode({
        kind: 'binary',
        operator: op,
        left,
        right,
      });
    }
    return left;
  }

  private parseAdditiveExpr(depth: number): FormulaAstNode {
    let left = this.parseMultiplicativeExpr(depth);
    while (this.isOperator(this.peek(), '+', '-')) {
      const op = (this.consume() as { kind: 'operator'; value: '+' | '-' })
        .value;
      const right = this.parseMultiplicativeExpr(depth);
      left = this.registerNode({
        kind: 'binary',
        operator: op,
        left,
        right,
      });
    }
    return left;
  }

  private parseMultiplicativeExpr(depth: number): FormulaAstNode {
    let left = this.parseUnaryExpr(depth);
    while (this.isOperator(this.peek(), '*', '/', '%')) {
      const op = (
        this.consume() as { kind: 'operator'; value: '*' | '/' | '%' }
      ).value;
      const right = this.parseUnaryExpr(depth);
      left = this.registerNode({
        kind: 'binary',
        operator: op,
        left,
        right,
      });
    }
    return left;
  }

  private parseUnaryExpr(depth: number): FormulaAstNode {
    this.checkDepth(depth);
    const tok = this.peek();

    if (this.isOperator(tok, '-', '+', '!')) {
      const op = (
        this.consume() as { kind: 'operator'; value: '-' | '+' | '!' }
      ).value;
      const operand = this.parseUnaryExpr(depth + 1);
      return this.registerNode({
        kind: 'unary',
        operator: op,
        operand,
      });
    }

    // Keyword `not`: if followed by `(`, let PrimaryExpr parse `not(...)` function call;
    // otherwise treat as unary `!`.
    if (
      tok.kind === 'identifier' &&
      tok.value.toLowerCase() === 'not' &&
      this.peek(1).kind !== 'lparen'
    ) {
      this.consume();
      const operand = this.parseUnaryExpr(depth + 1);
      return this.registerNode({
        kind: 'unary',
        operator: '!',
        operand,
      });
    }

    return this.parsePrimaryExpr(depth);
  }

  private parsePrimaryExpr(depth: number): FormulaAstNode {
    const tok = this.peek();

    if (tok.kind === 'number') {
      this.consume();
      return this.registerNode({ kind: 'literal', value: tok.value });
    }

    if (tok.kind === 'string') {
      this.consume();
      return this.registerNode({ kind: 'literal', value: tok.value });
    }

    if (tok.kind === 'lparen') {
      this.consume();
      const inner = this.parseExpression(depth + 1);
      const closing = this.peek();
      if (closing.kind !== 'rparen') {
        throw new ParseAbortError(
          createFormulaError(
            '#SYNTAX!',
            `Expected closing ")" at position ${closing.pos}`,
          ),
        );
      }
      this.consume();
      return inner;
    }

    if (tok.kind === 'identifier') {
      const rawName = tok.value;
      const lower = rawName.toLowerCase();

      if (this.peek(1).kind === 'lparen') {
        return this.parseFunctionCall(depth);
      }

      if (lower === 'true') {
        this.consume();
        return this.registerNode({ kind: 'literal', value: true });
      }
      if (lower === 'false') {
        this.consume();
        return this.registerNode({ kind: 'literal', value: false });
      }
      if (lower === 'null') {
        this.consume();
        return this.registerNode({ kind: 'literal', value: null });
      }

      throw new ParseAbortError(
        createFormulaError(
          '#SYNTAX!',
          `Unexpected identifier "${rawName}" at position ${tok.pos} (use prop("${rawName}") to reference a column)`,
        ),
      );
    }

    throw new ParseAbortError(
      createFormulaError('#SYNTAX!', `Unexpected token at position ${tok.pos}`),
    );
  }

  private parseFunctionCall(depth: number): FormulaAstNode {
    const identTok = this.consume() as {
      kind: 'identifier';
      value: string;
      pos: number;
    };
    this.consume(); // consume '('

    const args: FormulaAstNode[] = [];
    if (this.peek().kind !== 'rparen') {
      while (true) {
        args.push(this.parseExpression(depth + 1));
        if (this.peek().kind === 'comma') {
          this.consume();
          continue;
        }
        break;
      }
    }

    const closing = this.peek();
    if (closing.kind !== 'rparen') {
      throw new ParseAbortError(
        createFormulaError(
          '#SYNTAX!',
          `Expected ")" after arguments to ${identTok.value}() at position ${closing.pos}`,
        ),
      );
    }
    this.consume();

    const lowerName = identTok.value.toLowerCase();

    if (lowerName === 'prop') {
      if (args.length !== 1) {
        throw new ParseAbortError(
          createFormulaError(
            '#SYNTAX!',
            'prop() requires exactly 1 string argument',
          ),
        );
      }
      const firstArg = args[0];
      if (firstArg.kind === 'literal') {
        if (typeof firstArg.value !== 'string') {
          throw new ParseAbortError(
            createFormulaError(
              '#SYNTAX!',
              'prop() argument must be a string property name',
            ),
          );
        }
        this.recordPropertyReference(firstArg.value);
        return this.registerNode({
          kind: 'prop',
          propertyName: firstArg.value,
        });
      }
      return this.registerNode({
        kind: 'call',
        callee: 'prop',
        args,
      });
    }

    const aritySpec = getFunctionAritySpec(lowerName);
    if (!aritySpec) {
      throw new ParseAbortError(
        createFormulaError('#SYNTAX!', `Unknown function: ${identTok.value}`),
      );
    }

    if (args.length < aritySpec.min || args.length > aritySpec.max) {
      throw new ParseAbortError(
        createFormulaError(
          '#SYNTAX!',
          `Function ${identTok.value}() expects ${
            aritySpec.min === aritySpec.max
              ? `${aritySpec.min}`
              : `${aritySpec.min}..${aritySpec.max === Number.POSITIVE_INFINITY ? 'N' : aritySpec.max}`
          } argument(s), got ${args.length}`,
        ),
      );
    }

    return this.registerNode({
      kind: 'call',
      callee: lowerName,
      args,
    });
  }

  private isOperator(
    tok: FormulaToken,
    ...ops: FormulaOperatorTokenValue[]
  ): boolean {
    return tok.kind === 'operator' && ops.includes(tok.value);
  }

  private isBinaryOrToken(tok: FormulaToken): boolean {
    return (
      (tok.kind === 'operator' && tok.value === '||') ||
      (tok.kind === 'identifier' && tok.value.toLowerCase() === 'or')
    );
  }

  private isBinaryAndToken(tok: FormulaToken): boolean {
    return (
      (tok.kind === 'operator' && tok.value === '&&') ||
      (tok.kind === 'identifier' && tok.value.toLowerCase() === 'and')
    );
  }
}

function computeAstDepth(node: FormulaAstNode): number {
  const stack: Array<{ node: FormulaAstNode; depth: number }> = [
    { node, depth: 1 },
  ];
  let maxDepth = 0;

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.depth > maxDepth) {
      maxDepth = current.depth;
    }
    if (maxDepth > MAX_AST_DEPTH) {
      return maxDepth;
    }

    const n = current.node;
    if (n.kind === 'unary') {
      stack.push({ node: n.operand, depth: current.depth + 1 });
    } else if (n.kind === 'binary') {
      stack.push({ node: n.left, depth: current.depth + 1 });
      stack.push({ node: n.right, depth: current.depth + 1 });
    } else if (n.kind === 'call') {
      for (const arg of n.args) {
        stack.push({ node: arg, depth: current.depth + 1 });
      }
    }
  }

  return maxDepth;
}

export function parseFormulaExpression(expression: string): ParseFormulaResult {
  if (expression === null || expression === undefined) {
    return {
      ok: true,
      ast: null,
      referencedPropertyNames: [],
    };
  }
  if (typeof expression !== 'string') {
    return {
      ok: false,
      error: createFormulaError(
        '#SYNTAX!',
        'Formula expression must be a string',
      ),
    };
  }
  if (expression.trim() === '') {
    return {
      ok: true,
      ast: null,
      referencedPropertyNames: [],
    };
  }

  const lexed = tokenizeFormula(expression);
  if (!lexed.ok || !lexed.tokens) {
    return {
      ok: false,
      error:
        lexed.error ?? createFormulaError('#SYNTAX!', 'Failed to lex formula'),
    };
  }

  if (lexed.tokens.length === 1 && lexed.tokens[0].kind === 'eof') {
    return {
      ok: true,
      ast: null,
      referencedPropertyNames: [],
    };
  }

  try {
    const parser = new RecursiveDescentFormulaParser(lexed.tokens);
    const { ast, referencedPropertyNames } = parser.parseRoot();
    return {
      ok: true,
      ast,
      referencedPropertyNames,
    };
  } catch (err) {
    if (err instanceof ParseAbortError) {
      return { ok: false, error: err.formulaError };
    }
    return {
      ok: false,
      error: createFormulaError('#SYNTAX!', 'Failed to parse formula'),
    };
  }
}
