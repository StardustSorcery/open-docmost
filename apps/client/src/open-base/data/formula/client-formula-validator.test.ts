import { describe, expect, it } from "vitest";
import {
  isFormulaErrorValue,
  type IBaseProperty,
  type IBaseRow,
} from "../../types/open-base.types";
import {
  evaluateClientFormula,
  formatClientFormulaPreview,
  previewClientFormula,
  validateClientFormula,
} from "./client-formula-validator";

function makeProp(
  partial: Partial<IBaseProperty> & Pick<IBaseProperty, "id" | "name" | "type">,
): IBaseProperty {
  return {
    pageId: "page-1",
    position: "a0",
    typeOptions: null,
    isPrimary: false,
    schemaVersion: 1,
    workspaceId: "ws-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...partial,
  };
}

const sampleProperties: IBaseProperty[] = [
  makeProp({ id: "prpTitle", name: "Title", type: "text", isPrimary: true }),
  makeProp({ id: "prpPrice", name: "Price", type: "number" }),
  makeProp({ id: "prpQty", name: "Quantity", type: "number" }),
  makeProp({ id: "prpDone", name: "Completed", type: "checkbox" }),
  makeProp({
    id: "prpStatus",
    name: "Status",
    type: "status",
    typeOptions: {
      options: [
        { id: "optTodo", name: "Not started", color: "gray" },
        { id: "optDone", name: "Done", color: "green" },
      ],
      groups: [
        { key: "todo", name: "To-do", optionIds: ["optTodo"] },
        { key: "in_progress", name: "In progress", optionIds: [] },
        { key: "complete", name: "Complete", optionIds: ["optDone"] },
      ],
    },
  }),
  makeProp({
    id: "prpTags",
    name: "Tags",
    type: "multi_select",
    typeOptions: {
      options: [
        { id: "optUrgent", name: "Urgent", color: "red" },
        { id: "optBackend", name: "Backend", color: "blue" },
      ],
    },
  }),
  makeProp({ id: "prpDue", name: "Due Date", type: "date" }),
  makeProp({
    id: "prpSubtotal",
    name: "Subtotal",
    type: "formula",
    typeOptions: { expression: 'prop("Price") * prop("Quantity")' },
  }),
];

const sampleRow: IBaseRow = {
  id: "row-1",
  pageId: "page-1",
  cells: {
    prpTitle: "  Open Base Launch  ",
    prpPrice: 25,
    prpQty: 4,
    prpDone: true,
    prpStatus: "optDone",
    prpTags: ["optUrgent", "optBackend"],
    prpDue: "2026-06-15",
  },
  computedCells: {},
  position: "a0",
  creatorId: "user-1",
  lastUpdatedById: "user-1",
  workspaceId: "ws-1",
  createdAt: "2026-06-01T10:00:00.000Z",
  updatedAt: "2026-06-05T15:30:00.000Z",
};

describe("client-formula-validator", () => {
  it("treats empty or whitespace-only formulas as valid and evaluates to null", () => {
    const validation = validateClientFormula("   ", {
      availableProperties: sampleProperties,
    });
    expect(validation.valid).toBe(true);
    expect(validation.referencedPropertyNames).toEqual([]);
    expect(
      evaluateClientFormula("   ", sampleProperties, sampleRow),
    ).toBeNull();
  });

  it("enforces complexity limits (length > 4096, depth > 64, nodes > 512)", () => {
    const tooLong = "1 + ".repeat(1100) + "1";
    const longRes = validateClientFormula(tooLong);
    expect(longRes.valid).toBe(false);
    expect(longRes.error?.code).toBe("#SYNTAX!");

    const tooDeep = "(".repeat(66) + "1" + ")".repeat(66);
    const deepRes = validateClientFormula(tooDeep);
    expect(deepRes.valid).toBe(false);
    expect(deepRes.error?.code).toBe("#SYNTAX!");

    const tooManyNodes = Array.from({ length: 300 }, () => "1").join(" + ");
    const nodesRes = validateClientFormula(tooManyNodes);
    expect(nodesRes.valid).toBe(false);
    expect(nodesRes.error?.code).toBe("#SYNTAX!");
  });

  it("validates prop() references case-insensitively and detects #REF! and #CYCLE!", () => {
    const ok = validateClientFormula('prop("  price ") + prop("SUBTOTAL")', {
      availableProperties: sampleProperties,
    });
    expect(ok.valid).toBe(true);
    expect(ok.referencedPropertyNames).toEqual(["  price ", "SUBTOTAL"]);

    const missing = validateClientFormula('prop("NonExistent") * 2', {
      availableProperties: sampleProperties,
    });
    expect(missing.valid).toBe(false);
    expect(missing.error?.code).toBe("#REF!");

    // Self-cycle on Subtotal
    const selfCycle = validateClientFormula('prop("Subtotal") + 1', {
      availableProperties: sampleProperties,
      currentPropertyId: "prpSubtotal",
    });
    expect(selfCycle.valid).toBe(false);
    expect(selfCycle.error?.code).toBe("#CYCLE!");

    // Mutual cycle: PropA -> PropB -> PropA
    const cyclicProps: IBaseProperty[] = [
      ...sampleProperties,
      makeProp({
        id: "prpA",
        name: "Formula A",
        type: "formula",
        typeOptions: { expression: 'prop("Formula B") + 1' },
      }),
      makeProp({
        id: "prpB",
        name: "Formula B",
        type: "formula",
        typeOptions: { expression: "10" },
      }),
    ];
    const mutualCycle = validateClientFormula('prop("Formula A") * 2', {
      availableProperties: cyclicProps,
      currentPropertyId: "prpB",
    });
    expect(mutualCycle.valid).toBe(false);
    expect(mutualCycle.error?.code).toBe("#CYCLE!");
  });

  it("evaluates arithmetic, comparisons, boolean logic, and lazy if/ifs without triggering #DIV/0!", () => {
    expect(
      evaluateClientFormula(
        "1 + 2 * 3 == 7 and not false",
        sampleProperties,
        sampleRow,
      ),
    ).toBe(true);

    // Formula referencing another formula (Subtotal = 25 * 4 = 100)
    expect(
      evaluateClientFormula(
        'if(prop("Status") == "Done", prop("Subtotal") * 1.1, 0)',
        sampleProperties,
        sampleRow,
      ),
    ).toBeCloseTo(110);

    // Lazy branch evaluation when Quantity is 0
    const zeroQtyRow: IBaseRow = {
      ...sampleRow,
      cells: { ...sampleRow.cells, prpQty: 0 },
    };
    expect(
      evaluateClientFormula(
        'if(prop("Quantity") > 0, prop("Price") / prop("Quantity"), 0)',
        sampleProperties,
        zeroQtyRow,
      ),
    ).toBe(0);

    // Direct division by zero returns #DIV/0!
    const divZero = evaluateClientFormula(
      'prop("Price") / prop("Quantity")',
      sampleProperties,
      zeroQtyRow,
    );
    expect(isFormulaErrorValue(divZero)).toBe(true);
    if (isFormulaErrorValue(divZero)) {
      expect(divZero.code).toBe("#DIV/0!");
    }

    // Short-circuit boolean || and && avoid evaluating right branch when decided
    expect(
      evaluateClientFormula(
        'prop("Quantity") == 0 || (prop("Price") / prop("Quantity") > 1)',
        sampleProperties,
        zeroQtyRow,
      ),
    ).toBe(true);
  });

  it("evaluates math, string, list, and date built-in functions and formats preview output", () => {
    expect(
      evaluateClientFormula(
        'upper(trim(prop("Title")))',
        sampleProperties,
        sampleRow,
      ),
    ).toBe("OPEN BASE LAUNCH");

    expect(
      evaluateClientFormula(
        'contains(prop("Tags"), "Urgent") && length(prop("Tags")) == 2',
        sampleProperties,
        sampleRow,
      ),
    ).toBe(true);

    expect(
      evaluateClientFormula(
        'join(", ", prop("Tags"))',
        sampleProperties,
        sampleRow,
      ),
    ).toBe("Urgent, Backend");

    expect(
      evaluateClientFormula(
        'replaceAll("a.b.c", ".", "-")',
        sampleProperties,
        sampleRow,
      ),
    ).toBe("a-b-c");

    expect(
      evaluateClientFormula("round(sqrt(2), 2)", sampleProperties, sampleRow),
    ).toBe(1.41);

    const negSqrt = evaluateClientFormula(
      "sqrt(-4)",
      sampleProperties,
      sampleRow,
    );
    expect(isFormulaErrorValue(negSqrt) && negSqrt.code).toBe("#ERROR!");

    expect(
      evaluateClientFormula(
        'formatDate(dateAdd(prop("Due Date"), 5, "days"), "YYYY-MM-DD")',
        sampleProperties,
        sampleRow,
      ),
    ).toBe("2026-06-20");

    expect(
      evaluateClientFormula(
        'dateBetween("2026-06-20", "2026-06-15", "days")',
        sampleProperties,
        sampleRow,
      ),
    ).toBe(5);

    const preview = previewClientFormula('prop("Subtotal")', {
      availableProperties: sampleProperties,
      sampleRow,
      formulaOptions: {
        expression: 'prop("Subtotal")',
        resultFormat: "currency",
        currencyCode: "USD",
        precision: 2,
      },
    });
    expect(preview.validation.valid).toBe(true);
    expect(preview.value).toBe(100);
    expect(preview.formatted).toContain("100.00");

    expect(
      formatClientFormulaPreview(0.756, {
        expression: "0.756",
        resultFormat: "percent",
        precision: 1,
      }),
    ).toBe("75.6%");
  });

  it("handles coalesce, empty, ifs, toNumber, modulo, single-quoted strings, and syntax errors cleanly", () => {
    expect(
      evaluateClientFormula(
        "coalesce(null, '', prop('Tags'))",
        sampleProperties,
        { ...sampleRow, cells: { ...sampleRow.cells, prpTags: [] } },
      ),
    ).toBeNull();

    expect(
      evaluateClientFormula(
        "coalesce(null, '', 'Fallback')",
        sampleProperties,
        sampleRow,
      ),
    ).toBe("Fallback");

    expect(
      evaluateClientFormula("empty(prop('Tags'))", sampleProperties, {
        ...sampleRow,
        cells: { ...sampleRow.cells, prpTags: [] },
      }),
    ).toBe(true);

    expect(
      evaluateClientFormula(
        "ifs(false, 'A', true, 'B', 'C')",
        sampleProperties,
        sampleRow,
      ),
    ).toBe("B");

    expect(
      evaluateClientFormula(
        "toNumber('42.5') + mod(10, 3)",
        sampleProperties,
        sampleRow,
      ),
    ).toBe(43.5);

    const modZero = evaluateClientFormula(
      "mod(10, 0)",
      sampleProperties,
      sampleRow,
    );
    expect(isFormulaErrorValue(modZero) && modZero.code).toBe("#DIV/0!");

    const badFn = validateClientFormula("nonExistentFunc(1, 2)");
    expect(badFn.valid).toBe(false);
    expect(badFn.error?.code).toBe("#SYNTAX!");
  });
});
