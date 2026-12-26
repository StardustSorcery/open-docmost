import { BadRequestException } from '@nestjs/common';
import {
  BASE_COMPUTED_PROPERTY_TYPES,
  BASE_OPTION_COLORS,
  BasePropertyType,
  BasePropertyTypeOptions,
  IBaseProperty,
  SelectPropertyOptions,
  StatusPropertyOptions,
} from '../../open-base.interfaces';
import { OpenBaseCellCoercerService } from './open-base-cell-coercer.service';

function propMeta(
  type: BasePropertyType,
  typeOptions: BasePropertyTypeOptions = null,
  extra: Partial<IBaseProperty> = {},
): Pick<IBaseProperty, 'id' | 'name' | 'type' | 'typeOptions'> &
  Partial<IBaseProperty> {
  return {
    id: 'prpcol001',
    name: `Col_${type}`,
    type,
    typeOptions,
    ...extra,
  };
}

describe('OpenBaseCellCoercerService', () => {
  let service: OpenBaseCellCoercerService;

  beforeEach(() => {
    service = new OpenBaseCellCoercerService();
  });

  describe('normalizeAndValidateCellPatch (all 17 property types)', () => {
    it('validates text cells (empty -> null, max 50_000 chars)', () => {
      const p = propMeta('text');
      expect(service.normalizeAndValidateCellPatch(p, 'Hello')).toBe('Hello');
      expect(service.normalizeAndValidateCellPatch(p, '')).toBeNull();
      expect(service.normalizeAndValidateCellPatch(p, null)).toBeNull();
      expect(() =>
        service.normalizeAndValidateCellPatch(p, 'x'.repeat(50_001)),
      ).toThrow(BadRequestException);
      expect(() => service.normalizeAndValidateCellPatch(p, 123)).toThrow(
        BadRequestException,
      );
    });

    it('validates number cells (finite numbers & unambiguous numeric strings)', () => {
      const p = propMeta('number');
      expect(service.normalizeAndValidateCellPatch(p, 42.5)).toBe(42.5);
      expect(service.normalizeAndValidateCellPatch(p, 0)).toBe(0);
      expect(service.normalizeAndValidateCellPatch(p, ' -19.25 ')).toBe(-19.25);
      expect(service.normalizeAndValidateCellPatch(p, '')).toBeNull();
      expect(service.normalizeAndValidateCellPatch(p, null)).toBeNull();
      expect(() =>
        service.normalizeAndValidateCellPatch(p, Number.NaN),
      ).toThrow(BadRequestException);
      expect(() =>
        service.normalizeAndValidateCellPatch(p, Number.POSITIVE_INFINITY),
      ).toThrow(BadRequestException);
      expect(() => service.normalizeAndValidateCellPatch(p, '12px')).toThrow(
        BadRequestException,
      );
    });

    it('validates select, multi_select, and status cells', () => {
      const selectProp = propMeta('select', {
        options: [
          { id: 'opt1', name: 'Alpha', color: 'blue' },
          { id: 'opt2', name: 'Beta', color: 'green' },
        ],
      });
      expect(service.normalizeAndValidateCellPatch(selectProp, 'opt1')).toBe(
        'opt1',
      );
      // Exact option name normalized to option.id
      expect(service.normalizeAndValidateCellPatch(selectProp, 'Beta')).toBe(
        'opt2',
      );
      expect(service.normalizeAndValidateCellPatch(selectProp, '')).toBeNull();
      expect(
        service.normalizeAndValidateCellPatch(selectProp, null),
      ).toBeNull();
      expect(() =>
        service.normalizeAndValidateCellPatch(selectProp, 'optUnknown'),
      ).toThrow(BadRequestException);

      const multiProp = propMeta('multi_select', {
        options: [
          { id: 'optA', name: 'A', color: 'red' },
          { id: 'optB', name: 'B', color: 'teal' },
        ],
      });
      expect(
        service.normalizeAndValidateCellPatch(multiProp, [
          'optB',
          'optA',
          'optB',
        ]),
      ).toEqual(['optB', 'optA']);
      expect(service.normalizeAndValidateCellPatch(multiProp, [])).toBeNull();
      expect(service.normalizeAndValidateCellPatch(multiProp, null)).toBeNull();
      expect(() =>
        service.normalizeAndValidateCellPatch(multiProp, ['optA', 'optNope']),
      ).toThrow(BadRequestException);

      const statusProp = propMeta('status', {
        options: [{ id: 'optTodo', name: 'Not started', color: 'gray' }],
        groups: [{ key: 'todo', name: 'To-do', optionIds: ['optTodo'] }],
      });
      expect(service.normalizeAndValidateCellPatch(statusProp, 'optTodo')).toBe(
        'optTodo',
      );
      expect(service.normalizeAndValidateCellPatch(statusProp, '')).toBeNull();
      expect(() =>
        service.normalizeAndValidateCellPatch(statusProp, 'optMissing'),
      ).toThrow(BadRequestException);
    });

    it('validates date cells including strict calendar day checks', () => {
      const p = propMeta('date');
      expect(service.normalizeAndValidateCellPatch(p, '2024-02-29')).toBe(
        '2024-02-29',
      );
      expect(
        service.normalizeAndValidateCellPatch(p, '2026-05-01T14:30:00.000Z'),
      ).toBe('2026-05-01T14:30:00.000Z');
      expect(service.normalizeAndValidateCellPatch(p, '')).toBeNull();
      expect(service.normalizeAndValidateCellPatch(p, null)).toBeNull();

      // Impossible calendar dates must be rejected
      expect(() =>
        service.normalizeAndValidateCellPatch(p, '2024-02-31'),
      ).toThrow(BadRequestException);
      expect(() =>
        service.normalizeAndValidateCellPatch(p, '2023-02-29'),
      ).toThrow(BadRequestException);
      expect(() =>
        service.normalizeAndValidateCellPatch(p, '2026-04-31'),
      ).toThrow(BadRequestException);
      expect(() =>
        service.normalizeAndValidateCellPatch(p, '05/01/2026'),
      ).toThrow(BadRequestException);
    });

    it('validates checkbox, url (blocking XSS schemes), and email cells', () => {
      const cb = propMeta('checkbox');
      expect(service.normalizeAndValidateCellPatch(cb, true)).toBe(true);
      expect(service.normalizeAndValidateCellPatch(cb, false)).toBe(false);
      expect(service.normalizeAndValidateCellPatch(cb, null)).toBeNull();
      expect(() => service.normalizeAndValidateCellPatch(cb, 'true')).toThrow(
        BadRequestException,
      );

      const url = propMeta('url');
      expect(
        service.normalizeAndValidateCellPatch(url, '  https://docmost.com/a  '),
      ).toBe('https://docmost.com/a');
      expect(
        service.normalizeAndValidateCellPatch(url, 'mailto:hi@example.com'),
      ).toBe('mailto:hi@example.com');
      expect(service.normalizeAndValidateCellPatch(url, '   ')).toBeNull();
      expect(() =>
        service.normalizeAndValidateCellPatch(url, 'javascript:alert(1)'),
      ).toThrow(BadRequestException);
      expect(() =>
        service.normalizeAndValidateCellPatch(url, 'JAVASCRIPT:void(0)'),
      ).toThrow(BadRequestException);
      expect(() =>
        service.normalizeAndValidateCellPatch(url, 'java\tscript:alert(1)'),
      ).toThrow(BadRequestException);
      expect(() =>
        service.normalizeAndValidateCellPatch(
          url,
          'data:text/html,<script>alert(1)</script>',
        ),
      ).toThrow(BadRequestException);
      expect(() =>
        service.normalizeAndValidateCellPatch(url, 'vbscript:msgbox(1)'),
      ).toThrow(BadRequestException);
      expect(() =>
        service.normalizeAndValidateCellPatch(
          url,
          `https://example.com/${'a'.repeat(2050)}`,
        ),
      ).toThrow(BadRequestException);

      const email = propMeta('email');
      expect(
        service.normalizeAndValidateCellPatch(email, '  user@example.com '),
      ).toBe('user@example.com');
      expect(service.normalizeAndValidateCellPatch(email, '')).toBeNull();
      expect(() =>
        service.normalizeAndValidateCellPatch(
          email,
          `${'a'.repeat(315)}@example.com`,
        ),
      ).toThrow(BadRequestException);
    });

    it('validates person, page, and relation UUID arrays and allowMultiple=false', () => {
      const uuid1 = '00000000-0000-0000-0000-000000000001';
      const uuid2 = '00000000-0000-0000-0000-000000000002';

      for (const type of ['person', 'page', 'relation'] as const) {
        const multi = propMeta(type, {
          allowMultiple: true,
          targetPageId: uuid1,
        });
        expect(
          service.normalizeAndValidateCellPatch(multi, [uuid1, uuid2, uuid1]),
        ).toEqual([uuid1, uuid2]);
        expect(service.normalizeAndValidateCellPatch(multi, [])).toBeNull();
        expect(() =>
          service.normalizeAndValidateCellPatch(multi, ['not-a-uuid']),
        ).toThrow(BadRequestException);

        const single = propMeta(type, {
          allowMultiple: false,
          targetPageId: uuid1,
        });
        expect(service.normalizeAndValidateCellPatch(single, [uuid1])).toEqual([
          uuid1,
        ]);
        expect(() =>
          service.normalizeAndValidateCellPatch(single, [uuid1, uuid2]),
        ).toThrow(BadRequestException);
      }
    });

    it('rejects direct writes to all 5 computed/system property types', () => {
      for (const computedType of BASE_COMPUTED_PROPERTY_TYPES) {
        const p = propMeta(computedType);
        expect(() =>
          service.normalizeAndValidateCellPatch(p, 'anything'),
        ).toThrow(BadRequestException);
        expect(() => service.normalizeAndValidateCellPatch(p, null)).toThrow(
          BadRequestException,
        );
      }
    });
  });

  describe('coerceColumnCells (safe column type conversion matrix)', () => {
    it('blocks changing primary column away from text', () => {
      expect(() =>
        service.coerceColumnCells({
          previousProperty: propMeta('text', null, { isPrimary: true }),
          nextType: 'number',
          nextTypeOptions: null,
          rows: [],
        }),
      ).toThrow(BadRequestException);
    });

    it('clears stored cells when converting to a computed/system property', () => {
      const res = service.coerceColumnCells({
        previousProperty: propMeta('text'),
        nextType: 'formula',
        nextTypeOptions: { expression: '1 + 1' },
        rows: [
          { id: 'r1', cells: { prpcol001: 'hello' } },
          { id: 'r2', cells: {} },
        ],
      });

      expect(res.rowPatches).toEqual([{ rowId: 'r1', patch: null }]);
    });

    it('coerces number, boolean, select, multi_select, entity, and dangerous URLs to text/url', () => {
      const fromSelect = service.coerceColumnCells({
        previousProperty: propMeta('multi_select', {
          options: [
            { id: 'opt1', name: 'Design', color: 'blue' },
            { id: 'opt2', name: 'Backend', color: 'green' },
          ],
        }),
        nextType: 'text',
        nextTypeOptions: null,
        rows: [{ id: 'r1', cells: { prpcol001: ['opt1', 'opt2'] } }],
      });
      expect(fromSelect.rowPatches).toEqual([
        { rowId: 'r1', patch: 'Design, Backend' },
      ]);

      const fromTextToUrl = service.coerceColumnCells({
        previousProperty: propMeta('text'),
        nextType: 'url',
        nextTypeOptions: null,
        rows: [
          { id: 'r1', cells: { prpcol001: 'javascript:alert(1)' } },
          { id: 'r2', cells: { prpcol001: 'https://docmost.com' } },
        ],
      });
      expect(fromTextToUrl.rowPatches).toEqual([{ rowId: 'r1', patch: null }]);
    });

    it('coerces formatted text and checkbox to number, clearing non-numeric strings', () => {
      const fromText = service.coerceColumnCells({
        previousProperty: propMeta('text'),
        nextType: 'number',
        nextTypeOptions: null,
        rows: [
          { id: 'r1', cells: { prpcol001: ' $1,250.75 ' } },
          { id: 'r2', cells: { prpcol001: '85%' } },
          { id: 'r3', cells: { prpcol001: 'N/A' } },
        ],
      });
      expect(fromText.rowPatches).toEqual([
        { rowId: 'r1', patch: 1250.75 },
        { rowId: 'r2', patch: 85 },
        { rowId: 'r3', patch: null },
      ]);

      const fromCb = service.coerceColumnCells({
        previousProperty: propMeta('checkbox'),
        nextType: 'number',
        nextTypeOptions: null,
        rows: [
          { id: 'r1', cells: { prpcol001: true } },
          { id: 'r2', cells: { prpcol001: false } },
        ],
      });
      expect(fromCb.rowPatches).toEqual([
        { rowId: 'r1', patch: 1 },
        { rowId: 'r2', patch: 0 },
      ]);
    });

    it('coerces text and numbers to checkbox and date accurately', () => {
      const toCb = service.coerceColumnCells({
        previousProperty: propMeta('text'),
        nextType: 'checkbox',
        nextTypeOptions: null,
        rows: [
          { id: 'r1', cells: { prpcol001: 'YES' } },
          { id: 'r2', cells: { prpcol001: 'off' } },
          { id: 'r3', cells: { prpcol001: 'maybe' } },
        ],
      });
      expect(toCb.rowPatches).toEqual([
        { rowId: 'r1', patch: true },
        { rowId: 'r2', patch: false },
        { rowId: 'r3', patch: null },
      ]);

      const toDate = service.coerceColumnCells({
        previousProperty: propMeta('text'),
        nextType: 'date',
        nextTypeOptions: null,
        rows: [
          { id: 'r1', cells: { prpcol001: ' 2026-07-20 ' } },
          { id: 'r2', cells: { prpcol001: '2024-02-31' } },
        ],
      });
      expect(toDate.rowPatches).toEqual([
        { rowId: 'r1', patch: '2026-07-20' },
        { rowId: 'r2', patch: null },
      ]);
    });

    it('auto-creates up to 100 select/multi_select options from text and carries options across choice types', () => {
      const res = service.coerceColumnCells({
        previousProperty: propMeta('text'),
        nextType: 'multi_select',
        nextTypeOptions: {
          options: [{ id: 'optExisting', name: 'Urgent', color: 'red' }],
        },
        rows: [
          { id: 'r1', cells: { prpcol001: 'urgent, Backend, Design' } },
          { id: 'r2', cells: { prpcol001: 'backend' } },
        ],
      });

      const updatedOpts = (res.updatedTypeOptions as SelectPropertyOptions)
        .options;
      expect(updatedOpts).toHaveLength(3);
      expect(updatedOpts[0].id).toBe('optExisting');
      expect(updatedOpts[1].id).toMatch(/^opt[0-9a-z]{9}$/);
      expect(updatedOpts[1].name).toBe('Backend');
      expect(BASE_OPTION_COLORS).toContain(updatedOpts[1].color);

      expect(res.rowPatches).toEqual([
        {
          rowId: 'r1',
          patch: ['optExisting', updatedOpts[1].id, updatedOpts[2].id],
        },
        {
          rowId: 'r2',
          patch: [updatedOpts[1].id],
        },
      ]);

      // Cap at 100 newly auto-created options
      const manyRows = Array.from({ length: 120 }, (_, i) => ({
        id: `row-${i}`,
        cells: { prpcol001: `Option_${i}` },
      }));
      const capped = service.coerceColumnCells({
        previousProperty: propMeta('text'),
        nextType: 'select',
        nextTypeOptions: { options: [] },
        rows: manyRows,
      });
      expect(
        (capped.updatedTypeOptions as SelectPropertyOptions).options,
      ).toHaveLength(100);
    });

    it('seeds canonical status groups/options and matches existing option names case-insensitively', () => {
      const res = service.coerceColumnCells({
        previousProperty: propMeta('select', {
          options: [
            { id: 'optOldDone', name: 'done', color: 'green' },
            { id: 'optCustom', name: 'Archived', color: 'gray' },
          ],
        }),
        nextType: 'status',
        nextTypeOptions: null,
        rows: [
          { id: 'r1', cells: { prpcol001: 'optOldDone' } },
          { id: 'r2', cells: { prpcol001: 'optCustom' } },
        ],
      });

      const statusOpts = res.updatedTypeOptions as StatusPropertyOptions;
      expect(statusOpts.groups.map((g) => g.key)).toEqual([
        'todo',
        'in_progress',
        'complete',
      ]);
      const doneOpt = statusOpts.options.find((o) => o.name === 'Done');
      expect(doneOpt).toBeDefined();
      expect(res.rowPatches).toEqual([
        { rowId: 'r1', patch: doneOpt!.id },
        { rowId: 'r2', patch: null },
      ]);
    });

    it('carries options between select and multi_select and truncates or clears entity types safely', () => {
      const selectOpts = [
        { id: 'opt1', name: 'One', color: 'blue' as const },
        { id: 'opt2', name: 'Two', color: 'green' as const },
      ];
      const toMulti = service.coerceColumnCells({
        previousProperty: propMeta('select', { options: selectOpts }),
        nextType: 'multi_select',
        nextTypeOptions: null,
        rows: [{ id: 'r1', cells: { prpcol001: 'opt2' } }],
      });
      expect(
        (toMulti.updatedTypeOptions as SelectPropertyOptions).options,
      ).toEqual(selectOpts);
      expect(toMulti.rowPatches).toEqual([{ rowId: 'r1', patch: ['opt2'] }]);

      const toSingle = service.coerceColumnCells({
        previousProperty: propMeta('multi_select', { options: selectOpts }),
        nextType: 'select',
        nextTypeOptions: null,
        rows: [{ id: 'r1', cells: { prpcol001: ['opt2', 'opt1'] } }],
      });
      expect(toSingle.rowPatches).toEqual([{ rowId: 'r1', patch: 'opt2' }]);

      const u1 = '00000000-0000-0000-0000-000000000001';
      const u2 = '00000000-0000-0000-0000-000000000002';
      const shrinkPerson = service.coerceColumnCells({
        previousProperty: propMeta('person', { allowMultiple: true }),
        nextType: 'person',
        nextTypeOptions: { allowMultiple: false },
        rows: [{ id: 'r1', cells: { prpcol001: [u1, u2] } }],
      });
      expect(shrinkPerson.rowPatches).toEqual([{ rowId: 'r1', patch: [u1] }]);

      const personToRelation = service.coerceColumnCells({
        previousProperty: propMeta('person', { allowMultiple: true }),
        nextType: 'relation',
        nextTypeOptions: { targetPageId: u2 },
        rows: [{ id: 'r1', cells: { prpcol001: [u1] } }],
      });
      expect(personToRelation.rowPatches).toEqual([
        { rowId: 'r1', patch: null },
      ]);
    });

    it('preserves cells["__pageId"] and reserved "__*" metadata keys untouched across all column type coercions', () => {
      const linkedPageId = '01950000-0000-7000-8000-000000000555';
      const rows = [
        {
          id: 'r1',
          cells: {
            prpcol001: '1,500',
            __pageId: linkedPageId,
            __internalMeta: 'keep-me',
          },
        },
        {
          id: 'r2',
          cells: {
            __pageId: linkedPageId,
          },
        },
      ];

      const toNumber = service.coerceColumnCells({
        previousProperty: propMeta('text'),
        nextType: 'number',
        nextTypeOptions: null,
        rows,
      });
      expect(toNumber.rowPatches).toEqual([{ rowId: 'r1', patch: 1500 }]);
      expect(rows[0].cells.__pageId).toBe(linkedPageId);
      expect(rows[0].cells.__internalMeta).toBe('keep-me');
      expect(rows[1].cells.__pageId).toBe(linkedPageId);

      const toFormula = service.coerceColumnCells({
        previousProperty: propMeta('text'),
        nextType: 'formula',
        nextTypeOptions: { expression: '1 + 1' },
        rows,
      });
      expect(toFormula.rowPatches).toEqual([{ rowId: 'r1', patch: null }]);
      expect(rows[0].cells.__pageId).toBe(linkedPageId);
      expect(rows[1].cells.__pageId).toBe(linkedPageId);
    });
  });
});
