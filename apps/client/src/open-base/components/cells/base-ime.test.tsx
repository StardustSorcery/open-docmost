import React from "react";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  BaseSelectOption,
  IBaseProperty,
} from "../../types/open-base.types";
import { BaseRowDetailDrawer } from "../drawer/base-row-detail-drawer";
import {
  BaseAddPropertyHeader,
  BaseColumnHeader,
} from "../table/base-column-header";
import {
  createMockController,
  createSampleBaseInfo,
  createSampleProperties,
  createSampleRows,
  createSampleViews,
  installDomMocks,
  renderWithBaseProviders,
} from "../test-utils";
import { BaseToolbar } from "../toolbar/base-toolbar";
import { ChoiceCell } from "./choice-cell";
import { DateCell } from "./date-cell";
import { NumberCell } from "./number-cell";
import { TextCell } from "./text-cell";

vi.mock("@/main.tsx", async () => ({
  queryClient: new (await import("@tanstack/react-query")).QueryClient(),
}));

vi.mock("react-i18next", () => ({
  initReactI18next: {
    type: "3rdParty",
    init: () => undefined,
  },
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const baseStr =
        typeof opts?.defaultValue === "string" ? opts.defaultValue : key;
      if (!opts) return baseStr;
      return Object.entries(opts).reduce(
        (acc, [k, v]) =>
          k === "defaultValue"
            ? acc
            : acc.replace(new RegExp(`{{\\s*${k}\\s*}}`, "g"), String(v)),
        baseStr,
      );
    },
  }),
}));

const IME_COMPOSITION_CASES: ReadonlyArray<
  [label: string, eventInit: { isComposing?: boolean; keyCode?: number }]
> = [
  ["isComposing is true (standard IME)", { isComposing: true }],
  ["keyCode is 229 (Safari VK_PROCESSKEY)", { keyCode: 229 }],
];

describe("open-base IME composition keyboard handling", () => {
  beforeEach(installDomMocks);
  afterEach(cleanup);

  describe("TextCell (single-line <input>)", () => {
    it("commits on normal Enter and cancels without committing on normal Escape", () => {
      const controller = createMockController();
      const row = createSampleRows()[0];
      const titleProp = createSampleProperties().find(
        (p) => p.id === "prpTitle",
      )!;
      const onUpdateCell = vi.fn();

      renderWithBaseProviders(
        <TextCell
          row={row}
          property={titleProp}
          editable
          onUpdateCell={onUpdateCell}
        />,
        { controller },
      );

      fireEvent.click(screen.getByText("Launch Alpha"));
      const input = screen.getByRole("textbox", {
        name: "Title",
      }) as HTMLInputElement;
      expect(document.activeElement).toBe(input);

      fireEvent.change(input, { target: { value: "Draft discarded" } });
      fireEvent.keyDown(input, { key: "Escape" });
      expect(onUpdateCell).not.toHaveBeenCalled();
      expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();

      fireEvent.click(screen.getByText("Launch Alpha"));
      const reopened = screen.getByRole("textbox", {
        name: "Title",
      }) as HTMLInputElement;
      fireEvent.change(reopened, { target: { value: "確定タイトル" } });
      fireEvent.keyDown(reopened, { key: "Enter" });

      expect(onUpdateCell).toHaveBeenCalledTimes(1);
      expect(onUpdateCell).toHaveBeenCalledWith(
        "row-1",
        "prpTitle",
        "確定タイトル",
      );
      expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
    });

    it.each(IME_COMPOSITION_CASES)(
      "does not commit, unmount, or lose focus on IME Enter when %s",
      (_, imeInit) => {
        const controller = createMockController();
        const row = createSampleRows()[0];
        const titleProp = createSampleProperties().find(
          (p) => p.id === "prpTitle",
        )!;
        const onUpdateCell = vi.fn();

        renderWithBaseProviders(
          <TextCell
            row={row}
            property={titleProp}
            editable
            onUpdateCell={onUpdateCell}
          />,
          { controller },
        );

        fireEvent.click(screen.getByText("Launch Alpha"));
        const input = screen.getByRole("textbox", {
          name: "Title",
        }) as HTMLInputElement;
        expect(document.activeElement).toBe(input);

        fireEvent.change(input, { target: { value: "日本語変換中" } });
        fireEvent.keyDown(input, { key: "Enter", ...imeInit });

        expect(onUpdateCell).not.toHaveBeenCalled();
        expect(screen.queryByRole("textbox", { name: "Title" })).toBe(input);
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe("日本語変換中");

        // Post-composition normal Enter commits cleanly
        fireEvent.keyDown(input, { key: "Enter" });
        expect(onUpdateCell).toHaveBeenCalledTimes(1);
        expect(onUpdateCell).toHaveBeenCalledWith(
          "row-1",
          "prpTitle",
          "日本語変換中",
        );
      },
    );

    it.each(IME_COMPOSITION_CASES)(
      "does not cancel edit, reset draft, or lose focus on IME Escape when %s",
      (_, imeInit) => {
        const controller = createMockController();
        const row = createSampleRows()[0];
        const titleProp = createSampleProperties().find(
          (p) => p.id === "prpTitle",
        )!;
        const onUpdateCell = vi.fn();

        renderWithBaseProviders(
          <TextCell
            row={row}
            property={titleProp}
            editable
            onUpdateCell={onUpdateCell}
          />,
          { controller },
        );

        fireEvent.click(screen.getByText("Launch Alpha"));
        const input = screen.getByRole("textbox", {
          name: "Title",
        }) as HTMLInputElement;
        expect(document.activeElement).toBe(input);

        fireEvent.change(input, { target: { value: "候補キャンセル前" } });
        fireEvent.keyDown(input, { key: "Escape", ...imeInit });

        expect(onUpdateCell).not.toHaveBeenCalled();
        expect(screen.queryByRole("textbox", { name: "Title" })).toBe(input);
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe("候補キャンセル前");
      },
    );
  });

  describe("TextCell (multiline <textarea>)", () => {
    function createMultilineSetup() {
      const controller = createMockController();
      const baseProp = createSampleProperties()[0];
      const notesProp: IBaseProperty = {
        ...baseProp,
        id: "prpNotes",
        name: "Notes",
        isPrimary: false,
        typeOptions: { multiline: true },
      };
      const row = {
        ...createSampleRows()[0],
        cells: {
          ...createSampleRows()[0].cells,
          prpNotes: "Initial memo",
        },
      };
      return { controller, notesProp, row };
    }

    it("does not commit on Shift+Enter and commits on normal Enter", () => {
      const { controller, notesProp, row } = createMultilineSetup();
      const onUpdateCell = vi.fn();

      renderWithBaseProviders(
        <TextCell
          row={row}
          property={notesProp}
          editable
          onUpdateCell={onUpdateCell}
        />,
        { controller },
      );

      fireEvent.click(screen.getByText("Initial memo"));
      const textarea = screen.getByRole("textbox", {
        name: "Notes",
      }) as HTMLTextAreaElement;
      expect(textarea.tagName).toBe("TEXTAREA");
      expect(document.activeElement).toBe(textarea);

      fireEvent.change(textarea, { target: { value: "１行目\n２行目" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });

      expect(onUpdateCell).not.toHaveBeenCalled();
      expect(screen.queryByRole("textbox", { name: "Notes" })).toBe(textarea);
      expect(document.activeElement).toBe(textarea);

      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(onUpdateCell).toHaveBeenCalledTimes(1);
      expect(onUpdateCell).toHaveBeenCalledWith(
        "row-1",
        "prpNotes",
        "１行目\n２行目",
      );
      expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull();
    });

    it.each(IME_COMPOSITION_CASES)(
      "does not commit, unmount, or lose focus on IME Enter when %s",
      (_, imeInit) => {
        const { controller, notesProp, row } = createMultilineSetup();
        const onUpdateCell = vi.fn();

        renderWithBaseProviders(
          <TextCell
            row={row}
            property={notesProp}
            editable
            onUpdateCell={onUpdateCell}
          />,
          { controller },
        );

        fireEvent.click(screen.getByText("Initial memo"));
        const textarea = screen.getByRole("textbox", {
          name: "Notes",
        }) as HTMLTextAreaElement;
        expect(document.activeElement).toBe(textarea);

        fireEvent.change(textarea, { target: { value: "複数行の変換中" } });
        fireEvent.keyDown(textarea, { key: "Enter", ...imeInit });

        expect(onUpdateCell).not.toHaveBeenCalled();
        expect(screen.queryByRole("textbox", { name: "Notes" })).toBe(textarea);
        expect(document.activeElement).toBe(textarea);
        expect(textarea.value).toBe("複数行の変換中");

        fireEvent.keyDown(textarea, { key: "Enter" });
        expect(onUpdateCell).toHaveBeenCalledTimes(1);
        expect(onUpdateCell).toHaveBeenCalledWith(
          "row-1",
          "prpNotes",
          "複数行の変換中",
        );
      },
    );

    it.each(IME_COMPOSITION_CASES)(
      "does not cancel or unmount <textarea> on IME Escape when %s",
      (_, imeInit) => {
        const { controller, notesProp, row } = createMultilineSetup();
        const onUpdateCell = vi.fn();

        renderWithBaseProviders(
          <TextCell
            row={row}
            property={notesProp}
            editable
            onUpdateCell={onUpdateCell}
          />,
          { controller },
        );

        fireEvent.click(screen.getByText("Initial memo"));
        const textarea = screen.getByRole("textbox", {
          name: "Notes",
        }) as HTMLTextAreaElement;
        expect(document.activeElement).toBe(textarea);

        fireEvent.change(textarea, { target: { value: "未確定メモ" } });
        fireEvent.keyDown(textarea, { key: "Escape", ...imeInit });

        expect(onUpdateCell).not.toHaveBeenCalled();
        expect(screen.queryByRole("textbox", { name: "Notes" })).toBe(textarea);
        expect(document.activeElement).toBe(textarea);
        expect(textarea.value).toBe("未確定メモ");
      },
    );
  });

  describe("NumberCell", () => {
    it("commits parsed numeric value on normal Enter", () => {
      const controller = createMockController();
      const row = createSampleRows()[0];
      const budgetProp = createSampleProperties().find(
        (p) => p.id === "prpBudget",
      )!;
      const onUpdateCell = vi.fn();

      renderWithBaseProviders(
        <NumberCell
          row={row}
          property={budgetProp}
          editable
          onUpdateCell={onUpdateCell}
        />,
        { controller },
      );

      fireEvent.click(screen.getByText("$1,250.50"));
      const input = screen.getByRole("textbox", {
        name: "Budget",
      }) as HTMLInputElement;
      expect(document.activeElement).toBe(input);

      fireEvent.change(input, { target: { value: "3400" } });
      fireEvent.keyDown(input, { key: "Enter" });

      expect(onUpdateCell).toHaveBeenCalledTimes(1);
      expect(onUpdateCell).toHaveBeenCalledWith("row-1", "prpBudget", 3400);
      expect(screen.queryByRole("textbox", { name: "Budget" })).toBeNull();
    });

    it.each(IME_COMPOSITION_CASES)(
      "keeps <input> mounted and focused without committing on IME Enter when %s",
      (_, imeInit) => {
        const controller = createMockController();
        const row = createSampleRows()[0];
        const budgetProp = createSampleProperties().find(
          (p) => p.id === "prpBudget",
        )!;
        const onUpdateCell = vi.fn();

        renderWithBaseProviders(
          <NumberCell
            row={row}
            property={budgetProp}
            editable
            onUpdateCell={onUpdateCell}
          />,
          { controller },
        );

        fireEvent.click(screen.getByText("$1,250.50"));
        const input = screen.getByRole("textbox", {
          name: "Budget",
        }) as HTMLInputElement;
        expect(document.activeElement).toBe(input);

        fireEvent.change(input, { target: { value: "4800" } });
        fireEvent.keyDown(input, { key: "Enter", ...imeInit });

        expect(onUpdateCell).not.toHaveBeenCalled();
        expect(screen.queryByRole("textbox", { name: "Budget" })).toBe(input);
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe("4800");

        fireEvent.keyDown(input, { key: "Enter" });
        expect(onUpdateCell).toHaveBeenCalledTimes(1);
        expect(onUpdateCell).toHaveBeenCalledWith("row-1", "prpBudget", 4800);
      },
    );

    it.each(IME_COMPOSITION_CASES)(
      "keeps <input> mounted and focused without canceling on IME Escape when %s",
      (_, imeInit) => {
        const controller = createMockController();
        const row = createSampleRows()[0];
        const budgetProp = createSampleProperties().find(
          (p) => p.id === "prpBudget",
        )!;
        const onUpdateCell = vi.fn();

        renderWithBaseProviders(
          <NumberCell
            row={row}
            property={budgetProp}
            editable
            onUpdateCell={onUpdateCell}
          />,
          { controller },
        );

        fireEvent.click(screen.getByText("$1,250.50"));
        const input = screen.getByRole("textbox", {
          name: "Budget",
        }) as HTMLInputElement;
        expect(document.activeElement).toBe(input);

        fireEvent.change(input, { target: { value: "9800" } });
        fireEvent.keyDown(input, { key: "Escape", ...imeInit });

        expect(onUpdateCell).not.toHaveBeenCalled();
        expect(screen.queryByRole("textbox", { name: "Budget" })).toBe(input);
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe("9800");
      },
    );
  });

  describe("ChoiceCell (select, multi_select, status)", () => {
    function getChoiceProperty(
      choiceType: "select" | "multi_select" | "status",
    ): IBaseProperty {
      const sampleProps = createSampleProperties();
      if (choiceType === "multi_select") {
        return sampleProps.find((p) => p.id === "prpTags")!;
      }
      if (choiceType === "status") {
        return sampleProps.find((p) => p.id === "prpStatus")!;
      }
      return {
        ...sampleProps[0],
        id: "prpCategory",
        name: "Category",
        isPrimary: false,
        type: "select",
        typeOptions: {
          options: [{ id: "optDesign", name: "Design", color: "blue" }],
        },
      };
    }

    const CHOICE_TYPES: ReadonlyArray<"select" | "multi_select" | "status"> = [
      "select",
      "multi_select",
      "status",
    ];

    it.each(CHOICE_TYPES)(
      "creates option on normal Enter for %s property",
      async (choiceType) => {
        const controller = createMockController();
        const prop = getChoiceProperty(choiceType);
        const row = createSampleRows()[0];
        const onUpdateCell = vi.fn();
        const onCreateOption = vi
          .fn<
            (
              property: IBaseProperty,
              optionName: string,
            ) => Promise<BaseSelectOption | null>
          >()
          .mockImplementation(async (_p, optionName) => ({
            id: "optCreated",
            name: optionName,
            color: "teal",
          }));

        renderWithBaseProviders(
          <ChoiceCell
            row={row}
            property={prop}
            editable
            onUpdateCell={onUpdateCell}
            onCreateOption={onCreateOption}
          />,
          { controller },
        );

        const trigger = screen.getByRole("button", {
          name: new RegExp(`^${prop.name}:`),
        });
        fireEvent.click(trigger);

        const searchInput = (await screen.findByRole("textbox", {
          name: "Search options",
        })) as HTMLInputElement;
        fireEvent.change(searchInput, { target: { value: "新オプション" } });
        fireEvent.keyDown(searchInput, { key: "Enter" });

        await waitFor(() => {
          expect(onCreateOption).toHaveBeenCalledWith(prop, "新オプション");
          expect(onUpdateCell).toHaveBeenCalledTimes(1);
        });
      },
    );

    describe.each(CHOICE_TYPES)("property type: %s", (choiceType) => {
      it.each(IME_COMPOSITION_CASES)(
        "does not create partial option, clear input, or close popover on IME Enter when %s",
        async (_, imeInit) => {
          const controller = createMockController();
          const prop = getChoiceProperty(choiceType);
          const row = createSampleRows()[0];
          const onUpdateCell = vi.fn();
          const onCreateOption = vi
            .fn<
              (
                property: IBaseProperty,
                optionName: string,
              ) => Promise<BaseSelectOption | null>
            >()
            .mockImplementation(async (_p, optionName) => ({
              id: "optCreated",
              name: optionName,
              color: "teal",
            }));

          renderWithBaseProviders(
            <ChoiceCell
              row={row}
              property={prop}
              editable
              onUpdateCell={onUpdateCell}
              onCreateOption={onCreateOption}
            />,
            { controller },
          );

          const trigger = screen.getByRole("button", {
            name: new RegExp(`^${prop.name}:`),
          });
          fireEvent.click(trigger);

          const searchInput = (await screen.findByRole("textbox", {
            name: "Search options",
          })) as HTMLInputElement;
          searchInput.focus();
          expect(document.activeElement).toBe(searchInput);

          await act(async () => {
            fireEvent.change(searchInput, { target: { value: "未確定タグ" } });
            fireEvent.keyDown(searchInput, { key: "Enter", ...imeInit });
          });

          expect(onCreateOption).not.toHaveBeenCalled();
          expect(onUpdateCell).not.toHaveBeenCalled();
          expect(searchInput.value).toBe("未確定タグ");
          expect(trigger.getAttribute("aria-expanded")).toBe("true");
          expect(document.activeElement).toBe(searchInput);

          // Normal Enter after composition confirms creation
          fireEvent.keyDown(searchInput, { key: "Enter" });
          await waitFor(() => {
            expect(onCreateOption).toHaveBeenCalledWith(prop, "未確定タグ");
            expect(onUpdateCell).toHaveBeenCalledTimes(1);
          });
        },
      );
    });
  });

  describe("DateCell", () => {
    it("commits date on normal Enter", () => {
      const controller = createMockController();
      const row = createSampleRows()[0];
      const dueProp = createSampleProperties().find((p) => p.id === "prpDue")!;
      const onUpdateCell = vi.fn();

      renderWithBaseProviders(
        <DateCell
          row={row}
          property={dueProp}
          editable
          onUpdateCell={onUpdateCell}
        />,
        { controller },
      );

      fireEvent.click(screen.getByText("2026-07-15"));
      const input = screen.getByLabelText("Due Date") as HTMLInputElement;
      expect(document.activeElement).toBe(input);

      fireEvent.change(input, { target: { value: "2026-09-10" } });
      fireEvent.keyDown(input, { key: "Enter" });

      expect(onUpdateCell).toHaveBeenCalledTimes(1);
      expect(onUpdateCell).toHaveBeenCalledWith(
        "row-1",
        "prpDue",
        "2026-09-10",
      );
      expect(screen.queryByLabelText("Due Date")).toBeNull();
    });

    it.each(IME_COMPOSITION_CASES)(
      "does not commit or unmount on IME Enter when %s",
      (_, imeInit) => {
        const controller = createMockController();
        const row = createSampleRows()[0];
        const dueProp = createSampleProperties().find(
          (p) => p.id === "prpDue",
        )!;
        const onUpdateCell = vi.fn();

        renderWithBaseProviders(
          <DateCell
            row={row}
            property={dueProp}
            editable
            onUpdateCell={onUpdateCell}
          />,
          { controller },
        );

        fireEvent.click(screen.getByText("2026-07-15"));
        const input = screen.getByLabelText("Due Date") as HTMLInputElement;
        expect(document.activeElement).toBe(input);

        fireEvent.change(input, { target: { value: "2026-09-10" } });
        fireEvent.keyDown(input, { key: "Enter", ...imeInit });

        expect(onUpdateCell).not.toHaveBeenCalled();
        expect(screen.queryByLabelText("Due Date")).toBe(input);
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe("2026-09-10");

        fireEvent.keyDown(input, { key: "Enter" });
        expect(onUpdateCell).toHaveBeenCalledTimes(1);
        expect(onUpdateCell).toHaveBeenCalledWith(
          "row-1",
          "prpDue",
          "2026-09-10",
        );
      },
    );

    it.each(IME_COMPOSITION_CASES)(
      "does not cancel or unmount on IME Escape when %s",
      (_, imeInit) => {
        const controller = createMockController();
        const row = createSampleRows()[0];
        const dueProp = createSampleProperties().find(
          (p) => p.id === "prpDue",
        )!;
        const onUpdateCell = vi.fn();

        renderWithBaseProviders(
          <DateCell
            row={row}
            property={dueProp}
            editable
            onUpdateCell={onUpdateCell}
          />,
          { controller },
        );

        fireEvent.click(screen.getByText("2026-07-15"));
        const input = screen.getByLabelText("Due Date") as HTMLInputElement;
        expect(document.activeElement).toBe(input);

        fireEvent.change(input, { target: { value: "2026-10-01" } });
        fireEvent.keyDown(input, { key: "Escape", ...imeInit });

        expect(onUpdateCell).not.toHaveBeenCalled();
        expect(screen.queryByLabelText("Due Date")).toBe(input);
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe("2026-10-01");
      },
    );
  });

  describe("BaseRowDetailDrawer (Record title <TextInput>)", () => {
    function renderDrawer() {
      const base = createSampleBaseInfo();
      const rows = createSampleRows();
      const controller = createMockController({ base, rows });
      const primaryProperty = base.properties.find((p) => p.isPrimary) ?? null;
      const onUpdateCell = vi.fn();

      renderWithBaseProviders(
        <BaseRowDetailDrawer
          row={rows[0]}
          opened
          spaceSlug="engineering"
          orderedProperties={base.properties}
          primaryProperty={primaryProperty}
          editable
          members={base.members}
          pages={base.pages}
          relationTitles={controller.relationTitles}
          allRows={rows}
          presencePeers={[]}
          onClose={vi.fn()}
          onUpdateCell={onUpdateCell}
          onCreateOption={vi.fn().mockResolvedValue(null)}
          onDeleteRow={vi.fn()}
          onFocusCell={vi.fn()}
          onBlurCell={vi.fn()}
          ensureRowBodyPage={() => new Promise(() => {})}
        />,
        { controller },
      );

      return { onUpdateCell };
    }

    it("commits record title on normal Enter", async () => {
      const { onUpdateCell } = renderDrawer();
      const drawer = await screen.findByRole("dialog");
      const titleInput = within(drawer).getByLabelText(
        "Record title",
      ) as HTMLInputElement;

      fireEvent.change(titleInput, { target: { value: "更新済みタイトル" } });
      fireEvent.keyDown(titleInput, { key: "Enter" });

      expect(onUpdateCell).toHaveBeenCalledTimes(1);
      expect(onUpdateCell).toHaveBeenCalledWith(
        "row-1",
        "prpTitle",
        "更新済みタイトル",
      );
    });

    it.each(IME_COMPOSITION_CASES)(
      "does not commit record title mid-composition on IME Enter when %s",
      async (_, imeInit) => {
        const { onUpdateCell } = renderDrawer();
        const drawer = await screen.findByRole("dialog");
        const titleInput = within(drawer).getByLabelText(
          "Record title",
        ) as HTMLInputElement;
        titleInput.focus();
        expect(document.activeElement).toBe(titleInput);

        fireEvent.change(titleInput, { target: { value: "変換中タイトル" } });
        fireEvent.keyDown(titleInput, { key: "Enter", ...imeInit });

        expect(onUpdateCell).not.toHaveBeenCalled();
        expect(titleInput.value).toBe("変換中タイトル");
        expect(document.activeElement).toBe(titleInput);

        fireEvent.keyDown(titleInput, { key: "Enter" });
        expect(onUpdateCell).toHaveBeenCalledTimes(1);
        expect(onUpdateCell).toHaveBeenCalledWith(
          "row-1",
          "prpTitle",
          "変換中タイトル",
        );
      },
    );
  });

  describe("BaseColumnHeader & BaseAddPropertyHeader", () => {
    it("commits property rename, adds option, and creates property on normal Enter", async () => {
      const base = createSampleBaseInfo();
      const controller = createMockController({ base });
      const tagsProp = base.properties.find((p) => p.id === "prpTags")!;
      const onUpdateProperty = vi.fn();
      const onCreateProperty = vi.fn();

      renderWithBaseProviders(
        <table>
          <thead>
            <tr>
              <BaseColumnHeader
                property={tagsProp}
                allProperties={base.properties}
                basePages={base.pages}
                currentBaseId={base.page.id}
                width={180}
                canMoveLeft
                canMoveRight
                editable
                onUpdateProperty={onUpdateProperty}
                onDeleteProperty={vi.fn()}
                onMoveColumn={vi.fn()}
                onHideColumn={vi.fn()}
                onSortColumn={vi.fn()}
                onResizeColumn={vi.fn()}
              />
              <BaseAddPropertyHeader
                currentBaseId={base.page.id}
                onCreateProperty={onCreateProperty}
              />
            </tr>
          </thead>
        </table>,
        { controller },
      );

      fireEvent.click(screen.getByRole("button", { name: /^Tags$/i }));
      const propNameInput = (await screen.findByLabelText(
        "Property name",
      )) as HTMLInputElement;
      fireEvent.change(propNameInput, { target: { value: "ラベル" } });
      fireEvent.keyDown(propNameInput, { key: "Enter" });
      expect(onUpdateProperty).toHaveBeenCalledWith({
        propertyId: "prpTags",
        name: "ラベル",
      });

      const newOptionInput = screen.getByLabelText(
        "New option name",
      ) as HTMLInputElement;
      fireEvent.change(newOptionInput, { target: { value: "フロントエンド" } });
      fireEvent.keyDown(newOptionInput, { key: "Enter" });
      expect(onUpdateProperty).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: "prpTags",
          typeOptions: {
            options: expect.arrayContaining([
              expect.objectContaining({ name: "フロントエンド" }),
            ]),
          },
        }),
      );

      fireEvent.click(screen.getByRole("button", { name: "Add property" }));
      const newPropInput = (await screen.findByLabelText(
        "New property name",
      )) as HTMLInputElement;
      fireEvent.change(newPropInput, { target: { value: "担当者" } });
      fireEvent.keyDown(newPropInput, { key: "Enter" });
      expect(onCreateProperty).toHaveBeenCalledWith("text", "担当者");
    });

    it.each(IME_COMPOSITION_CASES)(
      "does not commit property rename on IME Enter when %s",
      async (_, imeInit) => {
        const base = createSampleBaseInfo();
        const controller = createMockController({ base });
        const titleProp = base.properties[0];
        const onUpdateProperty = vi.fn();

        renderWithBaseProviders(
          <table>
            <thead>
              <tr>
                <BaseColumnHeader
                  property={titleProp}
                  allProperties={base.properties}
                  basePages={base.pages}
                  currentBaseId={base.page.id}
                  width={220}
                  canMoveLeft={false}
                  canMoveRight
                  editable
                  onUpdateProperty={onUpdateProperty}
                  onDeleteProperty={vi.fn()}
                  onMoveColumn={vi.fn()}
                  onHideColumn={vi.fn()}
                  onSortColumn={vi.fn()}
                  onResizeColumn={vi.fn()}
                />
              </tr>
            </thead>
          </table>,
          { controller },
        );

        fireEvent.click(screen.getByRole("button", { name: /^Title$/i }));
        const propNameInput = (await screen.findByLabelText(
          "Property name",
        )) as HTMLInputElement;
        propNameInput.focus();
        expect(document.activeElement).toBe(propNameInput);

        fireEvent.change(propNameInput, { target: { value: "案件名" } });
        fireEvent.keyDown(propNameInput, { key: "Enter", ...imeInit });

        expect(onUpdateProperty).not.toHaveBeenCalled();
        expect(propNameInput.value).toBe("案件名");
        expect(document.activeElement).toBe(propNameInput);

        fireEvent.keyDown(propNameInput, { key: "Enter" });
        expect(onUpdateProperty).toHaveBeenCalledTimes(1);
        expect(onUpdateProperty).toHaveBeenCalledWith({
          propertyId: "prpTitle",
          name: "案件名",
        });
      },
    );

    it.each(IME_COMPOSITION_CASES)(
      "does not create partial option or clear input in BaseColumnHeader on IME Enter when %s",
      async (_, imeInit) => {
        const base = createSampleBaseInfo();
        const controller = createMockController({ base });
        const tagsProp = base.properties.find((p) => p.id === "prpTags")!;
        const onUpdateProperty = vi.fn();

        renderWithBaseProviders(
          <table>
            <thead>
              <tr>
                <BaseColumnHeader
                  property={tagsProp}
                  allProperties={base.properties}
                  basePages={base.pages}
                  currentBaseId={base.page.id}
                  width={180}
                  canMoveLeft
                  canMoveRight
                  editable
                  onUpdateProperty={onUpdateProperty}
                  onDeleteProperty={vi.fn()}
                  onMoveColumn={vi.fn()}
                  onHideColumn={vi.fn()}
                  onSortColumn={vi.fn()}
                  onResizeColumn={vi.fn()}
                />
              </tr>
            </thead>
          </table>,
          { controller },
        );

        fireEvent.click(screen.getByRole("button", { name: /^Tags$/i }));
        const newOptionInput = (await screen.findByLabelText(
          "New option name",
        )) as HTMLInputElement;
        newOptionInput.focus();
        expect(document.activeElement).toBe(newOptionInput);

        fireEvent.change(newOptionInput, { target: { value: "変換中候補" } });
        fireEvent.keyDown(newOptionInput, { key: "Enter", ...imeInit });

        expect(onUpdateProperty).not.toHaveBeenCalled();
        expect(newOptionInput.value).toBe("変換中候補");
        expect(document.activeElement).toBe(newOptionInput);

        fireEvent.keyDown(newOptionInput, { key: "Enter" });
        expect(onUpdateProperty).toHaveBeenCalledTimes(1);
        expect(newOptionInput.value).toBe("");
      },
    );

    it.each(IME_COMPOSITION_CASES)(
      "does not create property or close popover in BaseAddPropertyHeader on IME Enter when %s",
      async (_, imeInit) => {
        const controller = createMockController();
        const onCreateProperty = vi.fn();

        renderWithBaseProviders(
          <table>
            <thead>
              <tr>
                <BaseAddPropertyHeader
                  currentBaseId="page-base-1"
                  onCreateProperty={onCreateProperty}
                />
              </tr>
            </thead>
          </table>,
          { controller },
        );

        fireEvent.click(screen.getByRole("button", { name: "Add property" }));
        const newPropInput = (await screen.findByLabelText(
          "New property name",
        )) as HTMLInputElement;
        newPropInput.focus();
        expect(document.activeElement).toBe(newPropInput);

        fireEvent.change(newPropInput, { target: { value: "新規カラム" } });
        fireEvent.keyDown(newPropInput, { key: "Enter", ...imeInit });

        expect(onCreateProperty).not.toHaveBeenCalled();
        expect(newPropInput.value).toBe("新規カラム");
        expect(screen.queryByLabelText("New property name")).toBe(newPropInput);
        expect(document.activeElement).toBe(newPropInput);

        fireEvent.keyDown(newPropInput, { key: "Enter" });
        expect(onCreateProperty).toHaveBeenCalledTimes(1);
        expect(onCreateProperty).toHaveBeenCalledWith("text", "新規カラム");
      },
    );
  });

  describe("BaseToolbar (View name <TextInput>)", () => {
    function renderToolbar() {
      const base = createSampleBaseInfo();
      const views = createSampleViews();
      const controller = createMockController({
        base,
        activeView: views[0],
      });
      const onRenameView = vi.fn();

      renderWithBaseProviders(
        <BaseToolbar
          views={views}
          activeView={views[0]}
          orderedProperties={base.properties}
          members={base.members}
          pages={base.pages}
          filters={[]}
          filterConjunction="and"
          sorts={[]}
          groupByPropertyId={null}
          hiddenPropertyIds={[]}
          wrapCells={false}
          search=""
          editable
          onSelectView={vi.fn()}
          onCreateView={vi.fn()}
          onRenameView={onRenameView}
          onDeleteView={vi.fn()}
          onToggleWrapCells={vi.fn()}
          onChangeFilters={vi.fn()}
          onChangeSorts={vi.fn()}
          onToggleColumnVisibility={vi.fn()}
          onShowAllColumns={vi.fn()}
          onHideAllColumns={vi.fn()}
          onMoveColumnOrder={vi.fn()}
          onChangeGroupBy={vi.fn()}
          onSearchChange={vi.fn()}
          onExportCsv={vi.fn()}
          onCreateRow={vi.fn()}
        />,
        { controller },
      );

      return { onRenameView };
    }

    it("commits view rename on normal Enter", async () => {
      const { onRenameView } = renderToolbar();

      fireEvent.click(screen.getByRole("button", { name: "View options" }));
      const viewNameInput = (await screen.findByLabelText(
        "View name",
      )) as HTMLInputElement;

      fireEvent.change(viewNameInput, { target: { value: "すべてのタスク" } });
      fireEvent.keyDown(viewNameInput, { key: "Enter" });

      expect(onRenameView).toHaveBeenCalledTimes(1);
      expect(onRenameView).toHaveBeenCalledWith(
        "view-table-1",
        "すべてのタスク",
      );
    });

    it.each(IME_COMPOSITION_CASES)(
      "does not commit view rename on IME Enter when %s",
      async (_, imeInit) => {
        const { onRenameView } = renderToolbar();

        fireEvent.click(screen.getByRole("button", { name: "View options" }));
        const viewNameInput = (await screen.findByLabelText(
          "View name",
        )) as HTMLInputElement;
        viewNameInput.focus();
        expect(document.activeElement).toBe(viewNameInput);

        fireEvent.change(viewNameInput, { target: { value: "変換中ビュー" } });
        fireEvent.keyDown(viewNameInput, { key: "Enter", ...imeInit });

        expect(onRenameView).not.toHaveBeenCalled();
        expect(viewNameInput.value).toBe("変換中ビュー");
        expect(document.activeElement).toBe(viewNameInput);

        fireEvent.keyDown(viewNameInput, { key: "Enter" });
        expect(onRenameView).toHaveBeenCalledTimes(1);
        expect(onRenameView).toHaveBeenCalledWith(
          "view-table-1",
          "変換中ビュー",
        );
      },
    );
  });
});
