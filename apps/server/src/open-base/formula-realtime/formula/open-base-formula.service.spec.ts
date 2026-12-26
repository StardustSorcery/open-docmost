import {
  FormulaErrorValue,
  IBaseProperty,
  FormulaRowEvalInput,
} from '../../open-base.interfaces';
import { OpenBaseFormulaService } from './open-base-formula.service';

function makeProperty(
  overrides: Partial<IBaseProperty> &
    Pick<IBaseProperty, 'id' | 'name' | 'type'>,
): IBaseProperty {
  return {
    pageId: '00000000-0000-0000-0000-000000000100',
    position: 'a0',
    typeOptions: null,
    isPrimary: false,
    schemaVersion: 1,
    workspaceId: '00000000-0000-0000-0000-000000000001',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeRow(
  overrides: Partial<FormulaRowEvalInput> = {},
): FormulaRowEvalInput {
  return {
    id: '00000000-0000-0000-0000-000000000200',
    cells: {},
    creatorId: '00000000-0000-0000-0000-000000000010',
    lastUpdatedById: '00000000-0000-0000-0000-000000000011',
    createdAt: '2026-03-01T08:30:00.000Z',
    updatedAt: '2026-03-10T15:45:30.000Z',
    ...overrides,
  };
}

function expectFormulaError(
  val: unknown,
  expectedCode: FormulaErrorValue['code'],
): void {
  expect(val).toEqual(
    expect.objectContaining({
      __formulaError: true,
      code: expectedCode,
    }),
  );
}

describe('OpenBaseFormulaService (Clean-Room Formula Engine)', () => {
  let service: OpenBaseFormulaService;

  beforeEach(() => {
    service = new OpenBaseFormulaService();
  });

  describe('empty & literal expressions', () => {
    it('evaluates empty and whitespace-only expressions to null', () => {
      expect(service.parseAndValidate('')).toEqual({
        valid: true,
        referencedPropertyNames: [],
        ast: null,
      });
      expect(service.parseAndValidate('   \t\n  ')).toEqual({
        valid: true,
        referencedPropertyNames: [],
        ast: null,
      });
      expect(service.evaluateExpression('', [], makeRow())).toBeNull();
      expect(service.evaluateExpression('   ', [], makeRow())).toBeNull();
    });

    it('evaluates numeric, string, boolean, and null literals', () => {
      const row = makeRow();
      expect(service.evaluateExpression('42', [], row)).toBe(42);
      expect(service.evaluateExpression('3.1415', [], row)).toBeCloseTo(3.1415);
      expect(service.evaluateExpression('-12.5', [], row)).toBe(-12.5);
      expect(service.evaluateExpression('+7', [], row)).toBe(7);
      expect(
        service.evaluateExpression('"hello \\"open\\"\\nbase"', [], row),
      ).toBe('hello "open"\nbase');
      expect(service.evaluateExpression("'single\\'quote'", [], row)).toBe(
        "single'quote",
      );
      expect(service.evaluateExpression('true', [], row)).toBe(true);
      expect(service.evaluateExpression('false', [], row)).toBe(false);
      expect(service.evaluateExpression('null', [], row)).toBeNull();
    });
  });

  describe('operator precedence & short-circuit logic', () => {
    it('respects arithmetic, comparison, and logical operator precedence', () => {
      const row = makeRow();
      expect(service.evaluateExpression('2 + 3 * 4', [], row)).toBe(14);
      expect(service.evaluateExpression('(2 + 3) * 4', [], row)).toBe(20);
      expect(service.evaluateExpression('17 % 5', [], row)).toBe(2);
      expect(service.evaluateExpression('10 - 3 - 2', [], row)).toBe(5);
      expect(service.evaluateExpression('2 + 3 == 5 && 4 > 2', [], row)).toBe(
        true,
      );
      expect(
        service.evaluateExpression('false || true and not false', [], row),
      ).toBe(true);
      expect(service.evaluateExpression('!true || 3 >= 3', [], row)).toBe(true);
      expect(service.evaluateExpression('5 != 5 || 2 <= 1', [], row)).toBe(
        false,
      );
    });

    it('short-circuits && / and and || / or without evaluating right operand', () => {
      const row = makeRow();
      expect(service.evaluateExpression('false && (1 / 0 == 1)', [], row)).toBe(
        false,
      );
      expect(
        service.evaluateExpression('false and (1 / 0 == 1)', [], row),
      ).toBe(false);
      expect(service.evaluateExpression('true || (1 / 0 == 1)', [], row)).toBe(
        true,
      );
      expect(service.evaluateExpression('true or (1 / 0 == 1)', [], row)).toBe(
        true,
      );
    });

    it('handles division by zero and incompatible types without throwing', () => {
      const row = makeRow();
      expectFormulaError(
        service.evaluateExpression('10 / 0', [], row),
        '#DIV/0!',
      );
      expectFormulaError(
        service.evaluateExpression('10 % 0', [], row),
        '#DIV/0!',
      );
      expectFormulaError(
        service.evaluateExpression('"abc" * 3', [], row),
        '#TYPE!',
      );
      expectFormulaError(
        service.evaluateExpression('"abc" < 5', [], row),
        '#TYPE!',
      );
    });
  });

  describe('prop() lookup across all 17 property types', () => {
    const properties: IBaseProperty[] = [
      makeProperty({
        id: 'prpTitle',
        name: 'Title',
        type: 'text',
        isPrimary: true,
      }),
      makeProperty({ id: 'prpCount', name: 'Count', type: 'number' }),
      makeProperty({
        id: 'prpPriority',
        name: 'Priority',
        type: 'select',
        typeOptions: {
          options: [
            { id: 'optHigh', name: 'High', color: 'red' },
            { id: 'optLow', name: 'Low', color: 'gray' },
          ],
        },
      }),
      makeProperty({
        id: 'prpTags',
        name: 'Tags',
        type: 'multi_select',
        typeOptions: {
          options: [
            { id: 'optFe', name: 'Frontend', color: 'blue' },
            { id: 'optBe', name: 'Backend', color: 'green' },
          ],
        },
      }),
      makeProperty({
        id: 'prpStatus',
        name: 'Status',
        type: 'status',
        typeOptions: {
          options: [
            { id: 'optTodo', name: 'Not started', color: 'gray' },
            { id: 'optDone', name: 'Done', color: 'green' },
          ],
          groups: [
            { key: 'todo', name: 'To-do', optionIds: ['optTodo'] },
            { key: 'in_progress', name: 'In progress', optionIds: [] },
            { key: 'complete', name: 'Complete', optionIds: ['optDone'] },
          ],
        },
      }),
      makeProperty({ id: 'prpDue', name: 'Due Date', type: 'date' }),
      makeProperty({ id: 'prpDone', name: 'Archived', type: 'checkbox' }),
      makeProperty({ id: 'prpUrl', name: 'Website', type: 'url' }),
      makeProperty({ id: 'prpEmail', name: 'Contact', type: 'email' }),
      makeProperty({ id: 'prpOwner', name: 'Owner', type: 'person' }),
      makeProperty({ id: 'prpDoc', name: 'Spec Page', type: 'page' }),
      makeProperty({
        id: 'prpRel',
        name: 'Related Tasks',
        type: 'relation',
        typeOptions: { targetPageId: '00000000-0000-0000-0000-000000000999' },
      }),
      makeProperty({
        id: 'prpCreatedAt',
        name: 'Created Time',
        type: 'created_time',
      }),
      makeProperty({
        id: 'prpUpdatedAt',
        name: 'Updated Time',
        type: 'last_edited_time',
      }),
      makeProperty({
        id: 'prpCreatedBy',
        name: 'Created By',
        type: 'created_by',
      }),
      makeProperty({
        id: 'prpUpdatedBy',
        name: 'Updated By',
        type: 'last_edited_by',
      }),
    ];

    it('resolves all stored, choice, entity, and system property types case-insensitively', () => {
      const userA = '00000000-0000-0000-0000-000000000010';
      const userB = '00000000-0000-0000-0000-000000000011';
      const pageX = '00000000-0000-0000-0000-000000000050';
      const relRow1 = '00000000-0000-0000-0000-000000000301';

      const row = makeRow({
        creatorId: userA,
        lastUpdatedById: userB,
        cells: {
          prpTitle: 'Launch Open Base',
          prpCount: 4,
          prpPriority: 'optHigh',
          prpTags: ['optFe', 'optBe'],
          prpStatus: 'optDone',
          prpDue: '2026-04-15',
          prpDone: true,
          prpUrl: 'https://example.com',
          prpEmail: 'team@example.com',
          prpOwner: [userA],
          prpDoc: [pageX],
          prpRel: [relRow1],
        },
      });

      const ctx = {
        userNamesById: new Map([
          [userA, 'Alice'],
          [userB, 'Bob'],
        ]),
        pageTitlesById: new Map([[pageX, 'ADR-0002']]),
        relationTitlesByRowId: new Map([[relRow1, 'Subtask #1']]),
      };

      expect(
        service.evaluateExpression('prop("  title ")', properties, row, ctx),
      ).toBe('Launch Open Base');
      expect(
        service.evaluateExpression('prop("Count") * 5', properties, row, ctx),
      ).toBe(20);
      expect(
        service.evaluateExpression('prop("Priority")', properties, row, ctx),
      ).toBe('High');
      expect(
        service.evaluateExpression(
          'prop("Status") == "Done"',
          properties,
          row,
          ctx,
        ),
      ).toBe(true);
      expect(
        service.evaluateExpression('prop("Tags")', properties, row, ctx),
      ).toEqual(['Frontend', 'Backend']);
      expect(
        service.evaluateExpression('prop("Due Date")', properties, row, ctx),
      ).toBe('2026-04-15');
      expect(
        service.evaluateExpression('prop("Archived")', properties, row, ctx),
      ).toBe(true);
      expect(
        service.evaluateExpression('prop("Website")', properties, row, ctx),
      ).toBe('https://example.com');
      expect(
        service.evaluateExpression('prop("Contact")', properties, row, ctx),
      ).toBe('team@example.com');
      expect(
        service.evaluateExpression('prop("Owner")', properties, row, ctx),
      ).toEqual(['Alice']);
      expect(
        service.evaluateExpression('prop("Spec Page")', properties, row, ctx),
      ).toEqual(['ADR-0002']);
      expect(
        service.evaluateExpression(
          'prop("Related Tasks")',
          properties,
          row,
          ctx,
        ),
      ).toEqual(['Subtask #1']);
      expect(
        service.evaluateExpression(
          'prop("Created Time")',
          properties,
          row,
          ctx,
        ),
      ).toBe('2026-03-01T08:30:00.000Z');
      expect(
        service.evaluateExpression(
          'prop("Updated Time")',
          properties,
          row,
          ctx,
        ),
      ).toBe('2026-03-10T15:45:30.000Z');
      expect(
        service.evaluateExpression('prop("Created By")', properties, row, ctx),
      ).toBe('Alice');
      expect(
        service.evaluateExpression('prop("Updated By")', properties, row, ctx),
      ).toBe('Bob');
    });

    it('returns default empty values on unset cells and #REF! on unknown property', () => {
      const emptyRow = makeRow({ cells: {} });
      expect(
        service.evaluateExpression('prop("Archived")', properties, emptyRow),
      ).toBe(false);
      expect(
        service.evaluateExpression('prop("Tags")', properties, emptyRow),
      ).toEqual([]);
      expect(
        service.evaluateExpression('prop("Priority")', properties, emptyRow),
      ).toBeNull();
      expect(
        service.evaluateExpression('prop("Count")', properties, emptyRow),
      ).toBeNull();

      expectFormulaError(
        service.evaluateExpression('prop("NonExistent")', properties, emptyRow),
        '#REF!',
      );
    });
  });

  describe('formula chaining & cycle detection', () => {
    it('evaluates multi-hop dependent formula columns via evaluateRowFormulas', () => {
      const props: IBaseProperty[] = [
        makeProperty({ id: 'prpPrice', name: 'Price', type: 'number' }),
        makeProperty({ id: 'prpQty', name: 'Qty', type: 'number' }),
        makeProperty({
          id: 'prpSubtotal',
          name: 'Subtotal',
          type: 'formula',
          typeOptions: { expression: 'prop("Price") * prop("Qty")' },
        }),
        makeProperty({
          id: 'prpTotal',
          name: 'Total',
          type: 'formula',
          typeOptions: { expression: 'round(prop("Subtotal") * 1.1, 2)' },
        }),
      ];

      const computed = service.evaluateRowFormulas(
        props,
        makeRow({ cells: { prpPrice: 25, prpQty: 4 } }),
      );

      expect(computed).toEqual({
        prpSubtotal: 100,
        prpTotal: 110,
      });
    });

    it('detects direct self-reference and mutual cycles with #CYCLE!', () => {
      const props: IBaseProperty[] = [
        makeProperty({
          id: 'prpSelf',
          name: 'Self',
          type: 'formula',
          typeOptions: { expression: 'prop("Self") + 1' },
        }),
        makeProperty({
          id: 'prpA',
          name: 'ColA',
          type: 'formula',
          typeOptions: { expression: 'prop("ColB") + 1' },
        }),
        makeProperty({
          id: 'prpB',
          name: 'ColB',
          type: 'formula',
          typeOptions: { expression: 'prop("ColC") + 1' },
        }),
        makeProperty({
          id: 'prpC',
          name: 'ColC',
          type: 'formula',
          typeOptions: { expression: 'prop("ColA") + 1' },
        }),
      ];

      const computed = service.evaluateRowFormulas(props, makeRow());
      expectFormulaError(computed.prpSelf, '#CYCLE!');
      expectFormulaError(computed.prpA, '#CYCLE!');
      expectFormulaError(computed.prpB, '#CYCLE!');
      expectFormulaError(computed.prpC, '#CYCLE!');

      const validation = service.parseAndValidate('prop("ColB") + 1', props);
      expect(validation.valid).toBe(false);
      expectFormulaError(validation.error, '#CYCLE!');
    });
  });

  describe('built-in functions (logic, math, string, list, date)', () => {
    it('evaluates if() and ifs() lazily so untaken branches do not trigger #DIV/0!', () => {
      const props: IBaseProperty[] = [
        makeProperty({ id: 'prpTotal', name: 'Total', type: 'number' }),
        makeProperty({ id: 'prpCount', name: 'Count', type: 'number' }),
      ];

      const zeroRow = makeRow({ cells: { prpTotal: 100, prpCount: 0 } });
      const nullRow = makeRow({ cells: { prpTotal: 100 } });
      const validRow = makeRow({ cells: { prpTotal: 100, prpCount: 4 } });

      const expr = 'if(prop("Count") > 0, prop("Total") / prop("Count"), 0)';
      expect(service.evaluateExpression(expr, props, zeroRow)).toBe(0);
      expect(service.evaluateExpression(expr, props, nullRow)).toBe(0);
      expect(service.evaluateExpression(expr, props, validRow)).toBe(25);

      const ifsExpr =
        'ifs(prop("Count") == 0, "zero", prop("Count") > 0, "positive", "unset")';
      expect(service.evaluateExpression(ifsExpr, props, zeroRow)).toBe('zero');
      expect(service.evaluateExpression(ifsExpr, props, validRow)).toBe(
        'positive',
      );
      expect(service.evaluateExpression(ifsExpr, props, nullRow)).toBe('unset');
    });

    it('evaluates empty, coalesce, and, or, not functions case-insensitively', () => {
      const props: IBaseProperty[] = [
        makeProperty({ id: 'prpText', name: 'Notes', type: 'text' }),
        makeProperty({
          id: 'prpTags',
          name: 'Tags',
          type: 'multi_select',
          typeOptions: {
            options: [{ id: 'opt1', name: 'One', color: 'blue' }],
          },
        }),
      ];
      const row = makeRow({ cells: {} });

      expect(
        service.evaluateExpression('EMPTY(prop("Notes"))', props, row),
      ).toBe(true);
      expect(
        service.evaluateExpression('empty(prop("Tags"))', props, row),
      ).toBe(true);
      expect(service.evaluateExpression('empty("")', props, row)).toBe(true);
      expect(service.evaluateExpression('empty(0)', props, row)).toBe(false);
      expect(service.evaluateExpression('empty(false)', props, row)).toBe(
        false,
      );
      expect(
        service.evaluateExpression(
          'COALESCE(prop("Notes"), "Fallback")',
          props,
          row,
        ),
      ).toBe('Fallback');
      expect(service.evaluateExpression('AND(true, 1, "ok")', props, row)).toBe(
        true,
      );
      expect(service.evaluateExpression('OR(false, 0, "ok")', props, row)).toBe(
        true,
      );
      expect(service.evaluateExpression('NOT(false)', props, row)).toBe(true);
    });

    it('evaluates math functions including edge cases', () => {
      const row = makeRow();
      expect(service.evaluateExpression('round(3.14159, 2)', [], row)).toBe(
        3.14,
      );
      expect(service.evaluateExpression('round(1260, -2)', [], row)).toBe(1300);
      expect(service.evaluateExpression('floor(3.9)', [], row)).toBe(3);
      expect(service.evaluateExpression('ceil(3.1)', [], row)).toBe(4);
      expect(service.evaluateExpression('abs(-42)', [], row)).toBe(42);
      expect(service.evaluateExpression('min(8, 3, 12)', [], row)).toBe(3);
      expect(service.evaluateExpression('max(8, 3, 12)', [], row)).toBe(12);
      expect(service.evaluateExpression('sum(10, 20, 5)', [], row)).toBe(35);
      expect(service.evaluateExpression('pow(2, 8)', [], row)).toBe(256);
      expect(service.evaluateExpression('sqrt(81)', [], row)).toBe(9);
      expectFormulaError(
        service.evaluateExpression('sqrt(-4)', [], row),
        '#ERROR!',
      );
      expect(service.evaluateExpression('mod(14, 5)', [], row)).toBe(4);
      expectFormulaError(
        service.evaluateExpression('mod(14, 0)', [], row),
        '#DIV/0!',
      );
      expect(service.evaluateExpression('tonumber(" -45.5 ")', [], row)).toBe(
        -45.5,
      );
      expect(service.evaluateExpression('toNumber(true)', [], row)).toBe(1);
      expectFormulaError(
        service.evaluateExpression('tonumber("abc")', [], row),
        '#TYPE!',
      );
      expect(service.evaluateExpression('round(pi(), 4)', [], row)).toBe(
        3.1416,
      );
      expect(service.evaluateExpression('round(e(), 3)', [], row)).toBe(2.718);
    });

    it('evaluates string & list functions safely with literal-only replace', () => {
      const props: IBaseProperty[] = [
        makeProperty({
          id: 'prpTags',
          name: 'Tags',
          type: 'multi_select',
          typeOptions: {
            options: [
              { id: 'opt1', name: 'Urgent', color: 'red' },
              { id: 'opt2', name: 'Backend', color: 'blue' },
            ],
          },
        }),
      ];
      const row = makeRow({ cells: { prpTags: ['opt1', 'opt2'] } });

      expect(
        service.evaluateExpression('concat("Hello", " ", 2026)', props, row),
      ).toBe('Hello 2026');
      expect(
        service.evaluateExpression('join(" | ", prop("Tags"))', props, row),
      ).toBe('Urgent | Backend');
      expect(service.evaluateExpression('length("OpenBase")', props, row)).toBe(
        8,
      );
      expect(
        service.evaluateExpression('length(prop("Tags"))', props, row),
      ).toBe(2);
      expect(service.evaluateExpression('length(null)', props, row)).toBe(0);
      expect(service.evaluateExpression('lower("DocMost")', props, row)).toBe(
        'docmost',
      );
      expect(service.evaluateExpression('upper("DocMost")', props, row)).toBe(
        'DOCMOST',
      );
      expect(
        service.evaluateExpression('trim("  hi there  ")', props, row),
      ).toBe('hi there');
      expect(
        service.evaluateExpression(
          'contains("open-docmost", "doc")',
          props,
          row,
        ),
      ).toBe(true);
      expect(
        service.evaluateExpression(
          'contains(prop("Tags"), "Urgent")',
          props,
          row,
        ),
      ).toBe(true);
      expect(
        service.evaluateExpression(
          'startsWith("open-base", "open")',
          props,
          row,
        ),
      ).toBe(true);
      expect(
        service.evaluateExpression('endsWith("open-base", "base")', props, row),
      ).toBe(true);
      // Literal replacement without regex interpretation
      expect(
        service.evaluateExpression('replace("a.b.c", ".", "-")', props, row),
      ).toBe('a-b.c');
      expect(
        service.evaluateExpression('replaceAll("a.b.c", ".", "-")', props, row),
      ).toBe('a-b-c');
      expect(
        service.evaluateExpression('slice("abcdef", 1, 4)', props, row),
      ).toBe('bcd');
      expect(service.evaluateExpression('tostring(123)', props, row)).toBe(
        '123',
      );
      expect(service.evaluateExpression('format(true)', props, row)).toBe(
        'true',
      );
    });

    it('evaluates date functions deterministically against context.now', () => {
      const fixedNow = new Date('2026-06-15T10:20:30.000Z');
      const row = makeRow();
      const ctx = { now: fixedNow };

      expect(service.evaluateExpression('now()', [], row, ctx)).toBe(
        '2026-06-15T10:20:30.000Z',
      );
      expect(service.evaluateExpression('today()', [], row, ctx)).toBe(
        '2026-06-15',
      );
      expect(
        service.evaluateExpression(
          'dateAdd("2026-01-31", 1, "months")',
          [],
          row,
          ctx,
        ),
      ).toBe('2026-02-28');
      expect(
        service.evaluateExpression(
          'dateSubtract("2026-06-15", 5, "days")',
          [],
          row,
          ctx,
        ),
      ).toBe('2026-06-10');
      expect(
        service.evaluateExpression(
          'dateBetween("2026-06-15", "2026-06-01", "days")',
          [],
          row,
          ctx,
        ),
      ).toBe(14);
      expect(
        service.evaluateExpression(
          'formatDate("2026-06-15T09:05:03.000Z", "YYYY/MM/DD HH:mm:ss")',
          [],
          row,
          ctx,
        ),
      ).toBe('2026/06/15 09:05:03');
      expect(
        service.evaluateExpression('year("2026-06-15")', [], row, ctx),
      ).toBe(2026);
      expect(
        service.evaluateExpression('month("2026-06-15")', [], row, ctx),
      ).toBe(6);
      expect(
        service.evaluateExpression('day("2026-06-15")', [], row, ctx),
      ).toBe(15);
    });
  });

  describe('complexity & syntax guards', () => {
    it('rejects expressions exceeding 4096 characters with #SYNTAX!', () => {
      const huge = `"${'a'.repeat(4100)}"`;
      const res = service.parseAndValidate(huge);
      expect(res.valid).toBe(false);
      expectFormulaError(res.error, '#SYNTAX!');
    });

    it('rejects AST depth > 64 while allowing exact 64 nesting boundary', () => {
      const exactBoundary = `${'('.repeat(64)}1${')'.repeat(64)}`;
      expect(service.parseAndValidate(exactBoundary).valid).toBe(true);

      const tooDeepParens = `${'('.repeat(65)}1${')'.repeat(65)}`;
      const resParens = service.parseAndValidate(tooDeepParens);
      expect(resParens.valid).toBe(false);
      expectFormulaError(resParens.error, '#SYNTAX!');

      // Binary spine exceeding AST depth 64
      const tooDeepBinary = Array.from({ length: 66 }, () => '1').join(' + ');
      const resBinary = service.parseAndValidate(tooDeepBinary);
      expect(resBinary.valid).toBe(false);
      expectFormulaError(resBinary.error, '#SYNTAX!');
    });

    it('rejects AST node count > 512 even when AST depth is shallow', () => {
      // Wide sum(1, 1, ..., 1): depth = 2, AST nodes = 1 call + 520 literals = 521 (> 512)
      const wideArgs = Array.from({ length: 520 }, () => '1').join(', ');
      const res = service.parseAndValidate(`sum(${wideArgs})`);
      expect(res.valid).toBe(false);
      expectFormulaError(res.error, '#SYNTAX!');
    });

    it('propagates errors through operators and validates availableProperties references', () => {
      const props: IBaseProperty[] = [
        makeProperty({ id: 'prpA', name: 'Amount', type: 'number' }),
      ];
      const validCheck = service.parseAndValidate('prop("Amount") * 2', props);
      expect(validCheck.valid).toBe(true);
      expect(validCheck.referencedPropertyNames).toEqual(['Amount']);

      const refCheck = service.parseAndValidate('prop("Missing") * 2', props);
      expect(refCheck.valid).toBe(false);
      expectFormulaError(refCheck.error, '#REF!');

      const row = makeRow({ cells: { prpA: 10 } });
      expectFormulaError(
        service.evaluateExpression('1 + (10 / 0)', props, row),
        '#DIV/0!',
      );
      expectFormulaError(
        service.evaluateExpression('round(prop("Missing"), 2)', props, row),
        '#REF!',
      );
      expect(
        service.evaluateExpression(
          'prop(concat("Am", "ount")) + 5',
          props,
          row,
        ),
      ).toBe(15);
      expectFormulaError(
        service.parseAndValidate('prop(123)').error,
        '#SYNTAX!',
      );
    });

    it('returns #SYNTAX! for malformed syntax or unknown function without throwing', () => {
      expectFormulaError(service.parseAndValidate('1 + * 2').error, '#SYNTAX!');
      expectFormulaError(
        service.parseAndValidate('"unterminated').error,
        '#SYNTAX!',
      );
      expectFormulaError(
        service.parseAndValidate('nonExistentFn(1)').error,
        '#SYNTAX!',
      );
    });

    it('ignores reserved "__pageId" metadata keys in row.cells and rejects prop("__pageId") with #REF!', () => {
      const props: IBaseProperty[] = [
        makeProperty({
          id: 'prpTitle',
          name: 'Title',
          type: 'text',
          isPrimary: true,
        }),
        makeProperty({
          id: 'prpLabel',
          name: 'Label',
          type: 'formula',
          typeOptions: { expression: 'upper(prop("Title"))' },
        }),
      ];
      const row = makeRow({
        cells: {
          prpTitle: 'Spec Row',
          __pageId: '01950000-0000-7000-8000-000000000888',
        },
      });

      expect(service.evaluateRowFormulas(props, row)).toEqual({
        prpLabel: 'SPEC ROW',
      });
      expectFormulaError(
        service.evaluateExpression('prop("__pageId")', props, row),
        '#REF!',
      );
    });
  });
});
