import { Injectable } from '@nestjs/common';
import {
  BaseComputedCellsMap,
  BaseSelectOption,
  FormulaAstNode,
  FormulaEvalContext,
  FormulaEvaluatedValue,
  FormulaPropertyOptions,
  FormulaRowEvalInput,
  FormulaValidationResult,
  IBaseProperty,
  IOpenBaseFormulaEngine,
  MultiSelectPropertyOptions,
  SelectPropertyOptions,
  StatusPropertyOptions,
} from '../../open-base.interfaces';
import {
  evaluateBuiltinFunction,
  formulaValueToString,
  isTruthyFormulaValue,
} from './formula-functions';
import { createFormulaError, isFormulaError } from './formula-lexer';
import { parseFormulaExpression } from './formula-parser';

type PropertyMetaForValidation = Pick<
  IBaseProperty,
  'id' | 'name' | 'type' | 'typeOptions'
>;

@Injectable()
export class OpenBaseFormulaService implements IOpenBaseFormulaEngine {
  parseAndValidate(
    expression: string,
    availableProperties?: readonly PropertyMetaForValidation[],
  ): FormulaValidationResult {
    try {
      const parsed = parseFormulaExpression(expression);
      if (!parsed.ok) {
        return {
          valid: false,
          referencedPropertyNames: [],
          error:
            parsed.error ??
            createFormulaError('#SYNTAX!', 'Invalid formula expression'),
        };
      }

      const ast = parsed.ast ?? null;
      const referencedPropertyNames = parsed.referencedPropertyNames ?? [];

      if (availableProperties && referencedPropertyNames.length > 0) {
        const propByLowerName = new Map<string, PropertyMetaForValidation>();
        for (const prop of availableProperties) {
          propByLowerName.set(prop.name.trim().toLowerCase(), prop);
        }

        for (const refName of referencedPropertyNames) {
          const target = propByLowerName.get(refName.trim().toLowerCase());
          if (!target) {
            return {
              valid: false,
              referencedPropertyNames,
              ast,
              error: createFormulaError(
                '#REF!',
                `Unknown property: ${refName}`,
              ),
            };
          }
        }

        // Static cycle check across formula dependencies in availableProperties
        const cycleError = this.detectStaticFormulaCycle(
          referencedPropertyNames,
          propByLowerName,
        );
        if (cycleError) {
          return {
            valid: false,
            referencedPropertyNames,
            ast,
            error: cycleError,
          };
        }
      }

      return {
        valid: true,
        referencedPropertyNames,
        ast,
      };
    } catch {
      return {
        valid: false,
        referencedPropertyNames: [],
        error: createFormulaError('#SYNTAX!', 'Invalid formula expression'),
      };
    }
  }

  evaluateRowFormulas(
    properties: readonly IBaseProperty[],
    row: FormulaRowEvalInput,
    context?: FormulaEvalContext,
  ): BaseComputedCellsMap {
    const computed: BaseComputedCellsMap = {};
    const propByLowerName = new Map<string, IBaseProperty>();
    for (const p of properties) {
      propByLowerName.set(p.name.trim().toLowerCase(), p);
    }

    const memo = new Map<string, FormulaEvaluatedValue>();
    const visitingIds = new Set<string>();

    for (const prop of properties) {
      if (prop.type !== 'formula') continue;
      computed[prop.id] = this.evaluateFormulaProperty(
        prop,
        propByLowerName,
        row,
        context,
        memo,
        visitingIds,
      );
    }

    return computed;
  }

  evaluateExpression(
    expression: string,
    properties: readonly IBaseProperty[],
    row: FormulaRowEvalInput,
    context?: FormulaEvalContext,
  ): FormulaEvaluatedValue {
    try {
      const parsed = parseFormulaExpression(expression);
      if (!parsed.ok) {
        return (
          parsed.error ??
          createFormulaError('#SYNTAX!', 'Invalid formula expression')
        );
      }
      if (!parsed.ast) {
        return null;
      }

      const propByLowerName = new Map<string, IBaseProperty>();
      for (const p of properties) {
        propByLowerName.set(p.name.trim().toLowerCase(), p);
      }

      const memo = new Map<string, FormulaEvaluatedValue>();
      const visitingIds = new Set<string>();

      return this.evalAstNode(
        parsed.ast,
        propByLowerName,
        row,
        context,
        memo,
        visitingIds,
      );
    } catch {
      return createFormulaError('#ERROR!', 'Formula evaluation error');
    }
  }

  private detectStaticFormulaCycle(
    rootReferencedNames: readonly string[],
    propByLowerName: ReadonlyMap<string, PropertyMetaForValidation>,
  ) {
    // Standard 3-color DFS (0 = unvisited, 1 = visiting, 2 = visited)
    const state = new Map<string, 1 | 2>();

    const visit = (prop: PropertyMetaForValidation): boolean => {
      if (prop.type !== 'formula') return false;
      const curState = state.get(prop.id);
      if (curState === 1) return true;
      if (curState === 2) return false;

      state.set(prop.id, 1);
      const expr =
        (prop.typeOptions as FormulaPropertyOptions | null)?.expression ?? '';
      const subParsed = parseFormulaExpression(expr);
      if (subParsed.ok && subParsed.referencedPropertyNames) {
        for (const subRefName of subParsed.referencedPropertyNames) {
          const target = propByLowerName.get(subRefName.trim().toLowerCase());
          if (target && visit(target)) {
            return true;
          }
        }
      }
      state.set(prop.id, 2);
      return false;
    };

    for (const refName of rootReferencedNames) {
      const target = propByLowerName.get(refName.trim().toLowerCase());
      if (target && visit(target)) {
        return createFormulaError('#CYCLE!', 'Circular reference detected');
      }
    }

    return null;
  }

  private evaluateFormulaProperty(
    prop: IBaseProperty,
    propByLowerName: ReadonlyMap<string, IBaseProperty>,
    row: FormulaRowEvalInput,
    context: FormulaEvalContext | undefined,
    memo: Map<string, FormulaEvaluatedValue>,
    visitingIds: Set<string>,
  ): FormulaEvaluatedValue {
    if (visitingIds.has(prop.id)) {
      return createFormulaError('#CYCLE!', 'Circular reference detected');
    }
    if (memo.has(prop.id)) {
      return memo.get(prop.id)!;
    }

    visitingIds.add(prop.id);
    try {
      const expr =
        (prop.typeOptions as FormulaPropertyOptions | null)?.expression ?? '';
      const parsed = parseFormulaExpression(expr);
      let result: FormulaEvaluatedValue;
      if (!parsed.ok) {
        result =
          parsed.error ??
          createFormulaError('#SYNTAX!', 'Invalid formula expression');
      } else if (!parsed.ast) {
        result = null;
      } else {
        result = this.evalAstNode(
          parsed.ast,
          propByLowerName,
          row,
          context,
          memo,
          visitingIds,
        );
      }

      // Only memoize non-cycle results or intrinsic cycles so peer columns remain accurate
      if (
        !isFormulaError(result) ||
        result.code !== '#CYCLE!' ||
        visitingIds.size === 1
      ) {
        memo.set(prop.id, result);
      }
      return result;
    } catch {
      return createFormulaError('#ERROR!', 'Formula evaluation error');
    } finally {
      visitingIds.delete(prop.id);
    }
  }

  private evalAstNode(
    node: FormulaAstNode,
    propByLowerName: ReadonlyMap<string, IBaseProperty>,
    row: FormulaRowEvalInput,
    context: FormulaEvalContext | undefined,
    memo: Map<string, FormulaEvaluatedValue>,
    visitingIds: Set<string>,
  ): FormulaEvaluatedValue {
    switch (node.kind) {
      case 'literal':
        return node.value;

      case 'prop':
        return this.resolvePropertyValue(
          node.propertyName,
          propByLowerName,
          row,
          context,
          memo,
          visitingIds,
        );

      case 'unary': {
        const val = this.evalAstNode(
          node.operand,
          propByLowerName,
          row,
          context,
          memo,
          visitingIds,
        );
        if (isFormulaError(val)) return val;

        if (node.operator === '!') {
          return !isTruthyFormulaValue(val);
        }

        if (val === null) return 0;
        if (typeof val !== 'number' || !Number.isFinite(val)) {
          return createFormulaError(
            '#TYPE!',
            `Unary "${node.operator}" requires a numeric operand`,
          );
        }
        const res = node.operator === '-' ? -val : val;
        return Object.is(res, -0) ? 0 : res;
      }

      case 'binary':
        return this.evalBinaryNode(
          node,
          propByLowerName,
          row,
          context,
          memo,
          visitingIds,
        );

      case 'call': {
        if (node.callee === 'prop') {
          const argVal = this.evalAstNode(
            node.args[0],
            propByLowerName,
            row,
            context,
            memo,
            visitingIds,
          );
          if (isFormulaError(argVal)) return argVal;
          if (typeof argVal !== 'string') {
            return createFormulaError(
              '#TYPE!',
              'prop() argument must evaluate to a string',
            );
          }
          return this.resolvePropertyValue(
            argVal,
            propByLowerName,
            row,
            context,
            memo,
            visitingIds,
          );
        }

        return evaluateBuiltinFunction(
          node.callee,
          node.args,
          (child) =>
            this.evalAstNode(
              child,
              propByLowerName,
              row,
              context,
              memo,
              visitingIds,
            ),
          context,
        );
      }
    }
  }

  private evalBinaryNode(
    node: Extract<FormulaAstNode, { kind: 'binary' }>,
    propByLowerName: ReadonlyMap<string, IBaseProperty>,
    row: FormulaRowEvalInput,
    context: FormulaEvalContext | undefined,
    memo: Map<string, FormulaEvaluatedValue>,
    visitingIds: Set<string>,
  ): FormulaEvaluatedValue {
    // Short-circuit logical operators
    if (node.operator === '&&') {
      const left = this.evalAstNode(
        node.left,
        propByLowerName,
        row,
        context,
        memo,
        visitingIds,
      );
      if (isFormulaError(left)) return left;
      if (!isTruthyFormulaValue(left)) return false;

      const right = this.evalAstNode(
        node.right,
        propByLowerName,
        row,
        context,
        memo,
        visitingIds,
      );
      if (isFormulaError(right)) return right;
      return isTruthyFormulaValue(right);
    }

    if (node.operator === '||') {
      const left = this.evalAstNode(
        node.left,
        propByLowerName,
        row,
        context,
        memo,
        visitingIds,
      );
      if (isFormulaError(left)) return left;
      if (isTruthyFormulaValue(left)) return true;

      const right = this.evalAstNode(
        node.right,
        propByLowerName,
        row,
        context,
        memo,
        visitingIds,
      );
      if (isFormulaError(right)) return right;
      return isTruthyFormulaValue(right);
    }

    const left = this.evalAstNode(
      node.left,
      propByLowerName,
      row,
      context,
      memo,
      visitingIds,
    );
    if (isFormulaError(left)) return left;

    const right = this.evalAstNode(
      node.right,
      propByLowerName,
      row,
      context,
      memo,
      visitingIds,
    );
    if (isFormulaError(right)) return right;

    switch (node.operator) {
      case '==':
        return this.areValuesEqual(left, right);

      case '!=':
        return !this.areValuesEqual(left, right);

      case '<':
      case '<=':
      case '>':
      case '>=':
        return this.compareOrderedValues(left, right, node.operator);

      case '+': {
        if (typeof left === 'string' || typeof right === 'string') {
          return formulaValueToString(left) + formulaValueToString(right);
        }
        return this.evalNumericBinary(left, right, '+');
      }

      case '-':
      case '*':
      case '/':
      case '%':
        return this.evalNumericBinary(left, right, node.operator);
    }
  }

  private evalNumericBinary(
    left: FormulaEvaluatedValue,
    right: FormulaEvaluatedValue,
    op: '+' | '-' | '*' | '/' | '%',
  ): FormulaEvaluatedValue {
    const lNum = left === null ? 0 : left;
    const rNum = right === null ? 0 : right;

    if (
      typeof lNum !== 'number' ||
      !Number.isFinite(lNum) ||
      typeof rNum !== 'number' ||
      !Number.isFinite(rNum)
    ) {
      return createFormulaError(
        '#TYPE!',
        `Operator "${op}" requires numeric operands`,
      );
    }

    if ((op === '/' || op === '%') && rNum === 0) {
      return createFormulaError('#DIV/0!', 'Division by zero');
    }

    let res: number;
    switch (op) {
      case '+':
        res = lNum + rNum;
        break;
      case '-':
        res = lNum - rNum;
        break;
      case '*':
        res = lNum * rNum;
        break;
      case '/':
        res = lNum / rNum;
        break;
      case '%':
        res = lNum % rNum;
        break;
    }

    if (!Number.isFinite(res)) {
      return createFormulaError('#ERROR!', 'Arithmetic result out of range');
    }
    return Object.is(res, -0) ? 0 : res;
  }

  private areValuesEqual(
    left: FormulaEvaluatedValue,
    right: FormulaEvaluatedValue,
  ): boolean {
    if (left === right) return true;
    if (Array.isArray(left) && Array.isArray(right)) {
      return (
        left.length === right.length &&
        left.every((item, idx) => item === right[idx])
      );
    }
    return false;
  }

  private compareOrderedValues(
    left: FormulaEvaluatedValue,
    right: FormulaEvaluatedValue,
    op: '<' | '<=' | '>' | '>=',
  ): FormulaEvaluatedValue {
    let cmp: number;

    if (
      (typeof left === 'number' || left === null) &&
      (typeof right === 'number' || right === null)
    ) {
      const l = left ?? 0;
      const r = right ?? 0;
      cmp = l < r ? -1 : l > r ? 1 : 0;
    } else if (
      (typeof left === 'string' || left === null) &&
      (typeof right === 'string' || right === null)
    ) {
      const l = left ?? '';
      const r = right ?? '';
      cmp = l < r ? -1 : l > r ? 1 : 0;
    } else if (typeof left === 'boolean' && typeof right === 'boolean') {
      const l = left ? 1 : 0;
      const r = right ? 1 : 0;
      cmp = l - r;
    } else {
      return createFormulaError(
        '#TYPE!',
        `Cannot compare incompatible types with "${op}"`,
      );
    }

    switch (op) {
      case '<':
        return cmp < 0;
      case '<=':
        return cmp <= 0;
      case '>':
        return cmp > 0;
      case '>=':
        return cmp >= 0;
    }
  }

  private resolvePropertyValue(
    propertyName: string,
    propByLowerName: ReadonlyMap<string, IBaseProperty>,
    row: FormulaRowEvalInput,
    context: FormulaEvalContext | undefined,
    memo: Map<string, FormulaEvaluatedValue>,
    visitingIds: Set<string>,
  ): FormulaEvaluatedValue {
    const prop = propByLowerName.get(propertyName.trim().toLowerCase());
    if (!prop) {
      return createFormulaError('#REF!', `Unknown property: ${propertyName}`);
    }

    if (prop.type === 'formula') {
      return this.evaluateFormulaProperty(
        prop,
        propByLowerName,
        row,
        context,
        memo,
        visitingIds,
      );
    }

    const raw = row.cells?.[prop.id];

    switch (prop.type) {
      case 'select':
      case 'status': {
        if (typeof raw !== 'string' || raw === '') return null;
        const options = this.extractChoiceOptions(prop);
        const match = options.find((o) => o.id === raw || o.name === raw);
        return match ? match.name : null;
      }

      case 'multi_select': {
        if (!Array.isArray(raw)) return [];
        const options = this.extractChoiceOptions(prop);
        const optionNameById = new Map(options.map((o) => [o.id, o.name]));
        const names: string[] = [];
        for (const id of raw) {
          if (typeof id !== 'string') continue;
          const resolved = optionNameById.get(id);
          if (resolved !== undefined) {
            names.push(resolved);
          }
        }
        return names;
      }

      case 'checkbox':
        return Boolean(raw);

      case 'number':
        return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;

      case 'text':
      case 'url':
      case 'email':
      case 'date':
        return typeof raw === 'string' ? raw : null;

      case 'person': {
        if (!Array.isArray(raw)) return [];
        return raw
          .filter((id): id is string => typeof id === 'string')
          .map((id) => context?.userNamesById?.get(id) ?? id);
      }

      case 'page': {
        if (!Array.isArray(raw)) return [];
        return raw
          .filter((id): id is string => typeof id === 'string')
          .map((id) => context?.pageTitlesById?.get(id) ?? id);
      }

      case 'relation': {
        if (!Array.isArray(raw)) return [];
        return raw
          .filter((id): id is string => typeof id === 'string')
          .map((id) => context?.relationTitlesByRowId?.get(id) ?? id);
      }

      case 'created_time':
        return row.createdAt instanceof Date
          ? row.createdAt.toISOString()
          : typeof row.createdAt === 'string'
            ? row.createdAt
            : null;

      case 'last_edited_time':
        return row.updatedAt instanceof Date
          ? row.updatedAt.toISOString()
          : typeof row.updatedAt === 'string'
            ? row.updatedAt
            : null;

      case 'created_by':
        return row.creatorId
          ? (context?.userNamesById?.get(row.creatorId) ?? row.creatorId)
          : null;

      case 'last_edited_by':
        return row.lastUpdatedById
          ? (context?.userNamesById?.get(row.lastUpdatedById) ??
              row.lastUpdatedById)
          : null;
    }
  }

  private extractChoiceOptions(prop: IBaseProperty): BaseSelectOption[] {
    const opts = (
      prop.typeOptions as
        | SelectPropertyOptions
        | MultiSelectPropertyOptions
        | StatusPropertyOptions
        | null
    )?.options;
    return Array.isArray(opts) ? opts : [];
  }
}
