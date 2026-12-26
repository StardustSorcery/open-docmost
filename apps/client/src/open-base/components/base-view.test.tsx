import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import i18next, { type i18n as I18nInstance } from "i18next";
import postcss from "postcss";
import React from "react";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BASE_OPTION_COLORS,
  BASE_PROPERTY_TYPES,
} from "../types/open-base.types";
import { BaseView } from "./base-view";
import { BaseTableSkeleton } from "./base-table-skeleton";
import { getOperatorsForPropertyType, PROPERTY_TYPE_META } from "./base-utils";
import {
  createMockController,
  createSampleBaseInfo,
  createSampleViews,
  installDomMocks,
  renderWithBaseProviders,
} from "./test-utils";

let activeTestI18n: I18nInstance | null = null;

vi.mock("@/main.tsx", async () => ({
  queryClient: new (await import("@tanstack/react-query")).QueryClient(),
}));

vi.mock("react-i18next", () => ({
  initReactI18next: {
    type: "3rdParty",
    init: () => undefined,
  },
  useTranslation: () => {
    if (activeTestI18n) {
      return {
        t: activeTestI18n.t.bind(activeTestI18n),
        i18n: activeTestI18n,
      };
    }
    return {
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
    };
  },
}));

describe("BaseTableSkeleton", () => {
  beforeEach(installDomMocks);
  afterEach(cleanup);

  it("renders accessible skeleton matching requested rows and columns", () => {
    renderWithBaseProviders(<BaseTableSkeleton rows={2} columns={4} />);

    const skeleton = screen.getByRole("status", { name: "Loading base" });
    expect(skeleton.getAttribute("aria-busy")).toBe("true");
    expect(
      skeleton.querySelectorAll("[data-testid='skeleton-header-cell']").length,
    ).toBe(4);
    expect(
      skeleton.querySelectorAll("[data-testid='skeleton-body-row']").length,
    ).toBe(2);
  });
});

describe("BaseView", () => {
  beforeEach(installDomMocks);
  afterEach(cleanup);

  it("renders loading skeleton while base info is loading and error state on failure", () => {
    const loadingCtrl = createMockController({
      base: null,
      isLoadingBase: true,
    });

    const { unmount } = renderWithBaseProviders(
      <BaseView pageId="page-base-1" controller={loadingCtrl} />,
    );
    expect(screen.getByRole("status", { name: "Loading base" })).toBeTruthy();
    unmount();

    const errorCtrl = createMockController({
      base: null,
      isLoadingBase: false,
      isBaseError: true,
      baseError: new Error("Network failure"),
    });
    renderWithBaseProviders(
      <BaseView pageId="page-base-1" controller={errorCtrl} />,
    );

    expect(screen.getByText("Failed to load base")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(errorCtrl.refetchAll).toHaveBeenCalledTimes(1);
  });

  it("renders semantic table, titleSlot, formatted cells, formula errors, safe/unsafe URLs, and presence ring", () => {
    const views = createSampleViews();
    views[0].config = {
      sorts: [{ propertyId: "prpBudget", direction: "desc" }],
    };
    const base = createSampleBaseInfo({ views });
    const controller = createMockController({
      base,
      activeView: views[0],
      sorts: [{ propertyId: "prpBudget", direction: "desc" }],
      presencePeers: [
        {
          userId: "user-2",
          socketId: "sock-2",
          pageId: "page-base-1",
          rowId: "row-1",
          propertyId: "prpTitle",
          updatedAt: Date.now(),
        },
      ],
    });

    renderWithBaseProviders(
      <BaseView
        pageId="page-base-1"
        editable
        titleSlot={<h1 data-testid="custom-title">Roadmap Heading</h1>}
        controller={controller}
      />,
    );

    expect(screen.getByTestId("custom-title").textContent).toBe(
      "Roadmap Heading",
    );

    const table = screen.getByRole("table");
    expect(table).toBeTruthy();

    // Sorted column header sets aria-sort="descending" on <th scope="col">, not on others
    const budgetTh = screen
      .getByRole("button", { name: /Budget/i })
      .closest("th");
    const titleTh = screen
      .getByRole("button", { name: /^Title$/i })
      .closest("th");
    expect(budgetTh?.getAttribute("aria-sort")).toBe("descending");
    expect(titleTh?.getAttribute("aria-sort")).toBeNull();

    // Formatted currency, multi_select, person, page, relation, formula result, formula error
    expect(screen.getByText("$1,250.50")).toBeTruthy();
    expect(screen.getByText("Urgent")).toBeTruthy();
    expect(screen.getAllByText("Alice Rivera").length).toBeGreaterThan(0);
    expect(screen.getByText("Architecture Spec")).toBeTruthy();
    expect(screen.getByText("Backend API Task")).toBeTruthy();
    expect(screen.getByText("Launch Alpha!")).toBeTruthy();

    // Formula error badge with tooltip/title
    const errorBadge = screen.getByText("#DIV/0!");
    expect(
      errorBadge.closest("[data-formula-error]")?.getAttribute("title"),
    ).toContain("Division by zero");

    // Safe https:// URL renders clickable anchor; unsafe javascript: URL renders inert text only
    const safeLink = screen.getByRole("link", {
      name: /https:\/\/example\.com\/alpha/i,
    });
    expect(safeLink.getAttribute("href")).toBe("https://example.com/alpha");
    expect(safeLink.getAttribute("target")).toBe("_blank");
    expect(safeLink.getAttribute("rel")).toContain("noopener");

    expect(screen.getByText("javascript:alert(1)")).toBeTruthy();
    expect(
      screen.queryByRole("link", { name: /javascript:alert/i }),
    ).toBeNull();

    // Collaborator presence ring on row-1 prpTitle
    const presenceCell = table.querySelector(
      "[data-row-id='row-1'][data-property-id='prpTitle'][data-has-presence='true']",
    );
    expect(presenceCell).toBeTruthy();
  });

  it("supports inline cell editing for text, number, checkbox, choice (+ inline create option), and date", async () => {
    const controller = createMockController();

    renderWithBaseProviders(
      <BaseView pageId="page-base-1" editable controller={controller} />,
    );

    // 1. Text cell inline edit + broadcastPresence
    fireEvent.click(screen.getByText("Launch Alpha"));
    expect(controller.broadcastPresence).toHaveBeenCalledWith(
      "row-1",
      "prpTitle",
    );
    const titleInput = screen.getByDisplayValue("Launch Alpha");
    fireEvent.change(titleInput, { target: { value: "Launch Beta" } });
    fireEvent.keyDown(titleInput, { key: "Enter" });

    await waitFor(() => {
      expect(controller.updateRowCells).toHaveBeenCalledWith("row-1", {
        prpTitle: "Launch Beta",
      });
    });

    // 2. Number cell inline edit
    fireEvent.click(screen.getByText("$1,250.50"));
    const numInput = screen.getByDisplayValue("1250.5");
    fireEvent.change(numInput, { target: { value: "2500" } });
    fireEvent.blur(numInput);

    await waitFor(() => {
      expect(controller.updateRowCells).toHaveBeenCalledWith("row-1", {
        prpBudget: 2500,
      });
    });

    // 3. Checkbox immediate toggle
    const row1Checkboxes = screen.getAllByRole("checkbox", {
      name: "Approved",
    });
    fireEvent.click(row1Checkboxes[0]);
    expect(controller.updateRowCells).toHaveBeenCalledWith("row-1", {
      prpDone: false,
    });

    // 4. Date cell inline edit
    fireEvent.click(screen.getByText("2026-07-15"));
    const dateInput = screen.getByDisplayValue("2026-07-15");
    fireEvent.change(dateInput, { target: { value: "2026-08-01" } });
    fireEvent.blur(dateInput);

    await waitFor(() => {
      expect(controller.updateRowCells).toHaveBeenCalledWith("row-1", {
        prpDue: "2026-08-01",
      });
    });

    // 5. Multi-select inline option creation
    fireEvent.click(screen.getByText("Urgent"));
    const optionSearch = await screen.findByPlaceholderText(
      /Search or create option/i,
    );
    fireEvent.change(optionSearch, { target: { value: "Frontend" } });
    const createOptBtn = await screen.findByRole("button", {
      name: /Create "Frontend"/i,
    });
    fireEvent.click(createOptBtn);

    await waitFor(() => {
      expect(controller.updateProperty).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: "prpTags",
        }),
      );
      expect(controller.updateRowCells).toHaveBeenCalledWith(
        "row-1",
        expect.objectContaining({
          prpTags: expect.arrayContaining(["optUrgent"]),
        }),
      );
    });
  });

  it("supports adding columns, renaming columns, formula syntax validation + prop() chips, and primary column protection", async () => {
    const controller = createMockController();

    renderWithBaseProviders(
      <BaseView pageId="page-base-1" editable controller={controller} />,
    );

    // 1. Primary column cannot change type or be deleted
    fireEvent.click(screen.getByRole("button", { name: /^Title$/i }));
    const deletePrimaryBtn = await screen.findByRole("button", {
      name: "Delete property",
    });
    expect((deletePrimaryBtn as HTMLButtonElement).disabled).toBe(true);

    // Rename primary column works
    const renameInput = screen.getByLabelText("Property name");
    fireEvent.change(renameInput, { target: { value: "Task Name" } });
    fireEvent.keyDown(renameInput, { key: "Enter" });
    await waitFor(() => {
      expect(controller.updateProperty).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: "prpTitle",
          name: "Task Name",
        }),
      );
    });

    // 2. Formula column configuration: live syntax & reference validation + quick-insert chip
    fireEvent.click(screen.getByRole("button", { name: /Summary Formula/i }));
    const formulaInput = await screen.findByLabelText("Formula expression");

    // Invalid unclosed paren -> blocks save and shows #SYNTAX!
    fireEvent.change(formulaInput, { target: { value: 'concat("a"' } });
    expect(await screen.findByText(/#SYNTAX!/i)).toBeTruthy();
    const saveFormulaBtn = screen.getByRole("button", { name: "Save formula" });
    expect((saveFormulaBtn as HTMLButtonElement).disabled).toBe(true);

    // Unknown prop -> shows #REF!
    fireEvent.change(formulaInput, {
      target: { value: 'prop("NonExistent")' },
    });
    expect(await screen.findByText(/#REF!/i)).toBeTruthy();

    // Clear and click quick-insert chip for Budget
    fireEvent.change(formulaInput, { target: { value: "" } });
    fireEvent.click(
      screen.getByRole("button", { name: 'Insert prop("Budget")' }),
    );
    expect((formulaInput as HTMLTextAreaElement).value).toContain(
      'prop("Budget")',
    );
    expect((saveFormulaBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(saveFormulaBtn);

    await waitFor(() => {
      expect(controller.updateProperty).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: "prpFormula",
          typeOptions: expect.objectContaining({
            expression: 'prop("Budget")',
          }),
        }),
      );
    });

    // 3. Add property button at right edge of table header
    fireEvent.click(screen.getByRole("button", { name: "Add property" }));
    const newPropName = await screen.findByLabelText("New property name");
    fireEvent.change(newPropName, { target: { value: "Priority" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Create Select property" }),
    );

    await waitFor(() => {
      expect(controller.createProperty).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Priority",
          type: "select",
        }),
      );
    });
  });

  it("supports multi-row selection + batch delete, toolbar search, CSV export, filter/sort/hide, and grouped table sections", async () => {
    const views = createSampleViews();
    views[0].config = {
      groupByPropertyId: "prpStatus",
    };
    const base = createSampleBaseInfo({ views });
    const controller = createMockController({
      base,
      activeView: views[0],
      groupByPropertyId: "prpStatus",
    });

    renderWithBaseProviders(
      <BaseView pageId="page-base-1" editable controller={controller} />,
    );

    // Grouped sections rendered for Status options + per-group "+ New" row creation
    expect(
      screen.getByRole("button", { name: /Toggle group In progress/i }),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Add row in In progress" }),
    );
    expect(controller.createRow).toHaveBeenCalledWith({
      cells: { prpStatus: "optDoing" },
    });

    // Multi-row select all & batch delete
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select all loaded rows" }),
    );
    expect(screen.getByText("2 selected")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Delete selected rows" }),
    );
    await waitFor(() => {
      expect(controller.deleteRows).toHaveBeenCalledWith(["row-1", "row-2"]);
    });

    // Search input & Export CSV
    const searchInput = screen.getByLabelText("Search rows");
    fireEvent.change(searchInput, { target: { value: "Alpha" } });
    expect(controller.setSearch).toHaveBeenCalledWith("Alpha");

    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(controller.exportCsv).toHaveBeenCalledTimes(1);

    // Filter builder: add filter rule
    fireEvent.click(screen.getByRole("button", { name: /^Filter/i }));
    fireEvent.click(await screen.findByRole("button", { name: "Add filter" }));
    await waitFor(() => {
      expect(controller.updateView).toHaveBeenCalledWith(
        expect.objectContaining({
          viewId: "view-table-1",
          config: expect.objectContaining({
            filters: expect.arrayContaining([
              expect.objectContaining({ propertyId: "prpTitle" }),
            ]),
          }),
        }),
      );
    });

    // Sort builder: add sort rule
    fireEvent.click(screen.getByRole("button", { name: /^Sort/i }));
    fireEvent.click(await screen.findByRole("button", { name: "Add sort" }));
    await waitFor(() => {
      expect(controller.updateView).toHaveBeenCalledWith(
        expect.objectContaining({
          viewId: "view-table-1",
          config: expect.objectContaining({
            sorts: expect.arrayContaining([
              expect.objectContaining({ direction: "asc" }),
            ]),
          }),
        }),
      );
    });

    // Column visibility menu: hide Budget column
    fireEvent.click(screen.getByRole("button", { name: /^Properties/i }));
    const hideBudgetSwitch = await screen.findByRole("checkbox", {
      name: "Toggle Budget column visibility",
    });
    fireEvent.click(hideBudgetSwitch);
    await waitFor(() => {
      expect(controller.updateView).toHaveBeenCalledWith(
        expect.objectContaining({
          viewId: "view-table-1",
          config: expect.objectContaining({
            hiddenPropertyIds: ["prpBudget"],
          }),
        }),
      );
    });
  });

  it("opens BaseRowDetailDrawer, syncs ?row=<rowId> in full-page URL, edits fields, and deletes row", async () => {
    const controller = createMockController();

    renderWithBaseProviders(
      <BaseView pageId="page-base-1" editable controller={controller} />,
      {
        initialEntries: ["/s/engineering/p/product-roadmap-base123456"],
      },
    );

    // Click row-1 "Open" button
    fireEvent.click(
      screen.getByRole("button", { name: "Open row Launch Alpha" }),
    );

    // URL query param synced with ?row=row-1
    await waitFor(() => {
      expect(screen.getByTestId("router-location").textContent).toContain(
        "?row=row-1",
      );
    });

    // Drawer shows vertical record editor + delete row button
    const drawer = await screen.findByRole("dialog");
    const drawerTitleInput = within(drawer).getByLabelText("Record title");
    fireEvent.change(drawerTitleInput, {
      target: { value: "Launch Alpha v2" },
    });
    fireEvent.blur(drawerTitleInput);

    await waitFor(() => {
      expect(controller.updateRowCells).toHaveBeenCalledWith("row-1", {
        prpTitle: "Launch Alpha v2",
      });
    });

    // Delete row from drawer deletes row and clears ?row=
    fireEvent.click(within(drawer).getByRole("button", { name: "Delete row" }));
    await waitFor(() => {
      expect(controller.deleteRows).toHaveBeenCalledWith(["row-1"]);
      expect(screen.getByTestId("router-location").textContent).not.toContain(
        "row=row-1",
      );
    });
  });

  it("renders IconFileText 'Has page content' indicator in Table & Kanban views, ensures row body page in editable drawer, and navigates on 'Open as full page'", async () => {
    const views = createSampleViews();
    const base = createSampleBaseInfo({ views });
    const controller = createMockController({ base });
    controller.rows[0].bodyPage = {
      id: "body-alpha",
      slugId: "body123456",
      hasContent: true,
    };
    controller.rows[1].bodyPage = {
      id: "body-empty",
      slugId: "body999999",
      hasContent: false,
    };

    const { unmount } = renderWithBaseProviders(
      <BaseView pageId="page-base-1" editable controller={controller} />,
      {
        initialEntries: ["/s/engineering/p/product-roadmap-base123456"],
      },
    );

    // Table view: only row-1 (hasContent === true) renders the indicator
    const tableIndicators = screen.getAllByRole("img", {
      name: "Has page content",
    });
    expect(tableIndicators).toHaveLength(1);
    expect(screen.getByTestId("row-body-indicator-row-1")).toBeTruthy();
    expect(screen.queryByTestId("row-body-indicator-row-2")).toBeNull();

    // Open row-1 drawer -> triggers ensureRowBodyPage("row-1") and enables "Open as full page"
    fireEvent.click(
      screen.getByRole("button", { name: "Open row Launch Alpha" }),
    );
    await waitFor(() => {
      expect(controller.ensureRowBodyPage).toHaveBeenCalledWith("row-1");
    });

    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).getByText("Row body")).toBeTruthy();

    const openFullPageBtn = await within(drawer).findByRole("button", {
      name: "Open as full page",
    });
    expect((openFullPageBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(openFullPageBtn);

    await waitFor(() => {
      expect(screen.getByTestId("router-location").textContent).toBe(
        "/s/engineering/p/launch-alpha-body123456",
      );
    });
    unmount();

    // Kanban Board view: only row-1 card renders IconFileText indicator
    const boardCtrl = createMockController({
      base,
      activeView: views[1],
      activeViewId: views[1].id,
      rows: controller.rows,
    });
    renderWithBaseProviders(
      <BaseView pageId="page-base-1" editable controller={boardCtrl} />,
    );
    expect(
      screen.getAllByRole("img", { name: "Has page content" }),
    ).toHaveLength(1);
    expect(screen.getByTestId("card-body-indicator-row-1")).toBeTruthy();
    expect(screen.queryByTestId("card-body-indicator-row-2")).toBeNull();
  });

  it("fetches zero-write getRowBodyPageContent in read-only drawer and hides 'Open as full page' when canOpenFullPage is false", async () => {
    const controller = createMockController();
    controller.rows[0].bodyPage = {
      id: "body-alpha",
      slugId: "body123456",
      hasContent: false,
    };
    controller.getRowBodyPageContent = vi.fn().mockResolvedValue({
      page: {
        id: "body-alpha",
        slugId: "body123456",
        title: "Launch Alpha",
        icon: null,
        spaceId: "space-1",
        spaceSlug: "engineering",
        hasContent: false,
        content: null,
        canOpenFullPage: false,
      },
    });

    renderWithBaseProviders(
      <BaseView
        pageId="page-base-1"
        editable={false}
        publicContext={{ shareId: "shr_single_base" }}
        controller={controller}
      />,
      {
        initialEntries: ["/share/shr_single_base/p/product-roadmap-base123456"],
      },
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Open row Launch Alpha" }),
    );
    const drawer = await screen.findByRole("dialog");

    await waitFor(() => {
      expect(controller.getRowBodyPageContent).toHaveBeenCalledWith("row-1");
    });
    expect(controller.ensureRowBodyPage).not.toHaveBeenCalled();
    expect(await within(drawer).findByText("No page content")).toBeTruthy();
    expect(
      within(drawer).queryByRole("button", { name: "Open as full page" }),
    ).toBeNull();
  });

  it("renders Kanban BaseBoardView when view.type === 'board' with status columns, quick move, + New card, and drawer open", async () => {
    const views = createSampleViews();
    const base = createSampleBaseInfo({ views });
    const controller = createMockController({
      base,
      activeView: views[1],
      activeViewId: views[1].id,
    });

    renderWithBaseProviders(
      <BaseView pageId="page-base-1" editable controller={controller} />,
    );

    // Renders Kanban columns for Not started, In progress, Done
    expect(screen.getByTestId("board-column-optTodo")).toBeTruthy();
    expect(screen.getByTestId("board-column-optDoing")).toBeTruthy();
    expect(screen.getByTestId("board-column-optDone")).toBeTruthy();

    // "+ New" inside Done column creates a row with prpStatus: "optDone"
    const doneColumn = screen.getByTestId("board-column-optDone");
    fireEvent.click(within(doneColumn).getByRole("button", { name: /New/i }));
    expect(controller.createRow).toHaveBeenCalledWith({
      cells: { prpStatus: "optDone" },
    });

    // Quick-move menu moves card to Done
    fireEvent.click(
      screen.getByRole("button", { name: "Move card Launch Alpha" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: /Move to Done/i }),
    );
    await waitFor(() => {
      expect(controller.moveRow).toHaveBeenCalledWith({
        rowId: "row-1",
        groupPatch: { prpStatus: "optDone" },
      });
    });

    // Clicking card title opens row detail drawer
    fireEvent.click(
      screen.getByRole("button", { name: "Open card Launch Alpha" }),
    );
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("strictly disables all mutation controls when editable={false} while keeping Search and CSV Export active", () => {
    const controller = createMockController();

    renderWithBaseProviders(
      <BaseView
        pageId="page-base-1"
        editable={false}
        embedded
        controller={controller}
      />,
    );

    // No mutation buttons rendered
    expect(screen.queryByRole("button", { name: "New" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New row" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add property" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add view" })).toBeNull();
    expect(
      screen.queryByRole("checkbox", { name: "Select all loaded rows" }),
    ).toBeNull();

    // Clicking a text cell or checkbox does NOT open an input or trigger updateRowCells
    fireEvent.click(screen.getByText("Launch Alpha"));
    expect(screen.queryByDisplayValue("Launch Alpha")).toBeNull();

    const checkboxes = screen.getAllByRole("checkbox", { name: "Approved" });
    fireEvent.click(checkboxes[0]);
    expect(controller.updateRowCells).not.toHaveBeenCalled();

    // Search and Export CSV remain available and functional
    fireEvent.change(screen.getByLabelText("Search rows"), {
      target: { value: "Roadmap" },
    });
    expect(controller.setSearch).toHaveBeenCalledWith("Roadmap");

    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(controller.exportCsv).toHaveBeenCalledTimes(1);
  });

  it("renders remaining property types (select, created_time, last_edited_time, last_edited_by), blocks data:/vbscript: URLs, and edits entity cells", async () => {
    const base = createSampleBaseInfo();
    const now = "2026-06-01T10:00:00.000Z";
    base.properties.push(
      {
        id: "prpPriority",
        pageId: "page-base-1",
        name: "Priority",
        type: "select",
        position: "b3",
        typeOptions: {
          options: [
            { id: "optHigh", name: "High", color: "brown" },
            { id: "optLow", name: "Low", color: "purple" },
          ],
        },
        isPrimary: false,
        schemaVersion: 1,
        workspaceId: "ws-1",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "prpPct",
        pageId: "page-base-1",
        name: "Completion",
        type: "number",
        position: "b4",
        typeOptions: { format: "percent", precision: 0 },
        isPrimary: false,
        schemaVersion: 1,
        workspaceId: "ws-1",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "prpCreatedTime",
        pageId: "page-base-1",
        name: "Created Time",
        type: "created_time",
        position: "b5",
        typeOptions: null,
        isPrimary: false,
        schemaVersion: 1,
        workspaceId: "ws-1",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "prpEditedTime",
        pageId: "page-base-1",
        name: "Edited Time",
        type: "last_edited_time",
        position: "b6",
        typeOptions: null,
        isPrimary: false,
        schemaVersion: 1,
        workspaceId: "ws-1",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "prpEditedBy",
        pageId: "page-base-1",
        name: "Edited By",
        type: "last_edited_by",
        position: "b7",
        typeOptions: null,
        isPrimary: false,
        schemaVersion: 1,
        workspaceId: "ws-1",
        createdAt: now,
        updatedAt: now,
      },
    );

    const controller = createMockController({ base });
    controller.rows[0].cells.prpPriority = "optHigh";
    controller.rows[0].cells.prpPct = 85;
    controller.rows[1].cells.prpUrl =
      "data:text/html,<script>alert(1)</script>";

    renderWithBaseProviders(
      <BaseView pageId="page-base-1" editable controller={controller} />,
    );

    expect(screen.getByText("High")).toBeTruthy();
    expect(screen.getByText("85%")).toBeTruthy();
    expect(screen.getAllByText("Bob Chen").length).toBeGreaterThan(0);

    // data: URL is strictly inert text (no anchor rendered)
    expect(
      screen.getByText("data:text/html,<script>alert(1)</script>"),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: /data:text\/html/i })).toBeNull();

    // Entity picker: toggle Bob Chen on row-1 Owner (person)
    const ownerTrigger = screen.getByRole("button", {
      name: "Owner: Alice Rivera",
    });
    fireEvent.click(ownerTrigger);
    const bobBtn = await screen.findByRole("button", { name: "Bob Chen" });
    fireEvent.click(bobBtn);
    await waitFor(() => {
      expect(controller.updateRowCells).toHaveBeenCalledWith("row-1", {
        prpOwner: ["user-1", "user-2"],
      });
    });
  });

  it("supports column resize handle, #CYCLE! formula self-reference guard, view switching/creation, deep-linked ?row= on mount, and embedded local drawer", async () => {
    const controller = createMockController();

    const { unmount } = renderWithBaseProviders(
      <BaseView pageId="page-base-1" editable controller={controller} />,
      {
        initialEntries: [
          "/s/engineering/p/product-roadmap-base123456?view=view-table-1&row=row-2",
        ],
      },
    );

    // 1. Deep-linked ?row=row-2 opens drawer immediately on mount while preserving ?view=
    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).getByDisplayValue("Unsafe Link Row")).toBeTruthy();
    expect(screen.getByTestId("router-location").textContent).toContain(
      "view=view-table-1",
    );
    expect(screen.getByTestId("router-location").textContent).toContain(
      "row=row-2",
    );

    // 2. Column drag-resize handle updates width and commits via updateView
    const resizeHandle = screen.getByRole("separator", {
      name: "Resize Budget column",
    });
    fireEvent.mouseDown(resizeHandle, { clientX: 200 });
    fireEvent.mouseMove(window, { clientX: 280 });
    fireEvent.mouseUp(window);

    await waitFor(() => {
      expect(controller.updateView).toHaveBeenCalledWith(
        expect.objectContaining({
          viewId: "view-table-1",
          config: expect.objectContaining({
            columnWidths: expect.objectContaining({ prpBudget: 260 }),
          }),
        }),
      );
    });

    // 3. Formula self-reference reports #CYCLE!
    fireEvent.click(screen.getByRole("button", { name: /Summary Formula/i }));
    const formulaInput = await screen.findByLabelText("Formula expression");
    fireEvent.change(formulaInput, {
      target: { value: 'prop("Summary Formula")' },
    });
    expect(await screen.findByText(/#CYCLE!/i)).toBeTruthy();

    // 4. Switch view tab & create Board view
    fireEvent.click(screen.getByRole("tab", { name: "Kanban Board" }));
    expect(controller.setActiveViewId).toHaveBeenCalledWith("view-board-1");

    fireEvent.click(screen.getByRole("button", { name: "Add view" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Board" }));
    await waitFor(() => {
      expect(controller.createView).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "board",
          config: { groupByPropertyId: "prpStatus" },
        }),
      );
    });

    unmount();

    // 5. Embedded BaseView opens drawer in local state without touching parent URL ?row=
    const embeddedCtrl = createMockController();
    renderWithBaseProviders(
      <BaseView
        pageId="page-base-1"
        editable
        embedded
        controller={embeddedCtrl}
      />,
      {
        initialEntries: ["/s/engineering/p/host-doc-1234567890"],
      },
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Open row Launch Alpha" }),
    );
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByTestId("router-location").textContent).toBe(
      "/s/engineering/p/host-doc-1234567890",
    );
  });

  it("prompts to create a Status property when Board view has no select or status column", async () => {
    const base = createSampleBaseInfo();
    base.properties = base.properties.filter(
      (p) => p.type !== "status" && p.type !== "select",
    );
    const boardView = base.views[1];
    boardView.config = {};
    const controller = createMockController({
      base,
      activeView: boardView,
      activeViewId: boardView.id,
    });

    renderWithBaseProviders(
      <BaseView pageId="page-base-1" editable controller={controller} />,
    );

    expect(
      screen.getByText("This board has no grouping property yet."),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Create a status property" }),
    );
    await waitFor(() => {
      expect(controller.createProperty).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Status",
          type: "status",
        }),
      );
    });
  });

  it("outranks .ProseMirror table specificity and pins sticky <thead> to top: 0 inside embedded BaseView", () => {
    const rawBaseTableCss = readFileSync(
      resolve(__dirname, "./table/base-table.module.css"),
      "utf8",
    );
    const root = postcss.parse(rawBaseTableCss);

    // Compute W3C selector specificity tuple [ids, classesAttrsPseudos, elements]
    const specificityOf = (selector: string): [number, number, number] => {
      const cleaned = selector
        .replace(/:not\(([^)]*)\)/g, " $1 ")
        .replace(/::[a-zA-Z-]+/g, " elem ");
      const ids = (cleaned.match(/#[a-zA-Z0-9_-]+/g) ?? []).length;
      const classes = (cleaned.match(/\.[a-zA-Z0-9_-]+/g) ?? []).length;
      const attrs = (cleaned.match(/\[[^\]]+\]/g) ?? []).length;
      const pseudos = (cleaned.match(/:[a-zA-Z-]+/g) ?? []).length;
      const withoutTokens = cleaned
        .replace(/#[a-zA-Z0-9_-]+/g, " ")
        .replace(/\.[a-zA-Z0-9_-]+/g, " ")
        .replace(/\[[^\]]+\]/g, " ")
        .replace(/:[a-zA-Z-]+/g, " ")
        .replace(/[>+~]/g, " ");
      const elements = withoutTokens
        .trim()
        .split(/\s+/)
        .filter((tok) => tok.length > 0 && tok !== "*").length;
      return [ids, classes + attrs + pseudos, elements];
    };

    const compareSpec = (
      a: [number, number, number],
      b: [number, number, number],
    ) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

    const rulesBySelector = new Map<string, Record<string, string>>();
    root.walkRules((rule) => {
      const decls: Record<string, string> = {};
      rule.walkDecls((d) => {
        decls[d.prop] = d.value;
      });
      for (const sel of rule.selectors) {
        rulesBySelector.set(sel.trim(), {
          ...(rulesBySelector.get(sel.trim()) ?? {}),
          ...decls,
        });
      }
    });

    // Competing host selectors from editor/styles/table.css (0,1,2) and docs.module.css (0,3,3)
    const proseMirrorTableSpec = specificityOf(".ProseMirror table");
    const proseMirrorCellSpec = specificityOf(".ProseMirror table th");
    const docsCornerCellSpec = specificityOf(
      ".root.root .ProseMirror table tr:first-child th:first-child",
    );

    const tableSelector = ".tableRegion.tableRegion.tableRegion .table.table";
    const thSelector =
      ".tableRegion.tableRegion.tableRegion .table.table .thead th";
    const tdSelector =
      ".tableRegion.tableRegion.tableRegion .table.table td.td";
    const gutterTdSelector =
      ".tableRegion.tableRegion.tableRegion .table.table td.gutterCell";
    const groupTdSelector =
      ".tableRegion.tableRegion.tableRegion .table.table td.groupHeaderCell";
    const footerTdSelector =
      ".tableRegion.tableRegion.tableRegion .table.table td.footerRowCell";

    // 1. Every Open Base table/cell selector strictly outranks .ProseMirror table & docs.module.css
    expect(
      compareSpec(specificityOf(tableSelector), proseMirrorTableSpec),
    ).toBeGreaterThan(0);
    for (const cellSel of [
      thSelector,
      tdSelector,
      gutterTdSelector,
      groupTdSelector,
      footerTdSelector,
    ]) {
      expect(
        compareSpec(specificityOf(cellSel), proseMirrorCellSpec),
      ).toBeGreaterThan(0);
      expect(
        compareSpec(specificityOf(cellSel), docsCornerCellSpec),
      ).toBeGreaterThan(0);
    }

    // 2. Table resets border-collapse, table-layout, and width against .ProseMirror table
    const tableDecls = rulesBySelector.get(tableSelector)!;
    expect(tableDecls).toBeDefined();
    expect(tableDecls["border-collapse"]).toBe("separate");
    expect(tableDecls["table-layout"]).toBe("auto");
    expect(tableDecls["width"]).toBe("max-content");

    // 3. Sticky <thead> <th> pins to top: 0 (inside .tableRegion scrollport) and clears #ced4da borders
    const thDecls = rulesBySelector.get(thSelector)!;
    expect(thDecls).toBeDefined();
    expect(thDecls["position"]).toBe("sticky");
    expect(thDecls["top"]).toBe("0");
    expect(thDecls["border-top"]).toBe("0");
    expect(thDecls["border-left"]).toBe("0");
    expect(thDecls["padding"]).toBe("0");
    expect(thDecls["font-weight"]).toBe("500");
    expect(thDecls["vertical-align"]).toBe("middle");

    // 4. Body, gutter, group, and footer cells explicitly clear #ced4da top/left borders (dark-mode safe)
    const tdDecls = rulesBySelector.get(tdSelector)!;
    expect(tdDecls["border-top"]).toBe("0");
    expect(tdDecls["border-left"]).toBe("0");
    expect(tdDecls["padding"]).toBe("0");
    expect(tdDecls["border-bottom"]).toContain("var(--grid-border-subtle)");

    const gutterDecls = rulesBySelector.get(gutterTdSelector)!;
    expect(gutterDecls["border-top"]).toBe("0");
    expect(gutterDecls["border-left"]).toBe("0");

    const groupDecls = rulesBySelector.get(groupTdSelector)!;
    expect(groupDecls["border-top"]).toBe("0");
    expect(groupDecls["border-left"]).toBe("0");
    expect(groupDecls["border-right"]).toBe("0");

    const footerDecls = rulesBySelector.get(footerTdSelector)!;
    expect(footerDecls["border-top"]).toBe("0");
    expect(footerDecls["border-left"]).toBe("0");
    expect(footerDecls["border-right"]).toBe("0");
  });
});

describe("BaseView Japanese (ja-JP) localization", () => {
  const enLocalePath = resolve(
    __dirname,
    "../../../public/locales/en-US/translation.json",
  );
  const jaLocalePath = resolve(
    __dirname,
    "../../../public/locales/ja-JP/translation.json",
  );

  function loadLocaleResources() {
    const en = JSON.parse(readFileSync(enLocalePath, "utf8")) as Record<
      string,
      string
    >;
    const ja = JSON.parse(readFileSync(jaLocalePath, "utf8")) as Record<
      string,
      string
    >;
    return { en, ja };
  }

  function collectOpenBaseSourceFiles(dir: string): string[] {
    const files: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...collectOpenBaseSourceFiles(fullPath));
      } else if (
        /\.(ts|tsx)$/.test(entry.name) &&
        !/\.test\.(ts|tsx)$/.test(entry.name) &&
        entry.name !== "test-utils.tsx"
      ) {
        files.push(fullPath);
      }
    }
    return files;
  }

  beforeEach(async () => {
    installDomMocks();
    const { en, ja } = loadLocaleResources();
    const inst = i18next.createInstance();
    await inst.init({
      lng: "ja-JP",
      fallbackLng: "en-US",
      load: "currentOnly",
      interpolation: { escapeValue: false },
      resources: {
        "en-US": { translation: en },
        "ja-JP": { translation: ja },
      },
    });
    activeTestI18n = inst;
  });

  afterEach(() => {
    activeTestI18n = null;
    cleanup();
  });

  it("parses en-US and ja-JP translation.json cleanly and covers every t(...) key and dynamic label in open-base", () => {
    const { en, ja } = loadLocaleResources();
    const openBaseRoot = resolve(__dirname, "..");
    const sourceFiles = collectOpenBaseSourceFiles(openBaseRoot);
    expect(sourceFiles.length).toBeGreaterThan(15);

    const requiredKeys = new Set<string>();
    const literalKeyRe = /\bt\(\s*(["'])((?:\\.|(?!\1).)*)\1/g;

    for (const file of sourceFiles) {
      const src = readFileSync(file, "utf8");
      let match: RegExpExecArray | null;
      while ((match = literalKeyRe.exec(src)) !== null) {
        requiredKeys.add(match[2].replace(/\\(["'])/g, "$1"));
      }
    }

    // Dynamic property type labels, filter operators, option color labels, and status groups
    for (const propType of BASE_PROPERTY_TYPES) {
      requiredKeys.add(PROPERTY_TYPE_META[propType].label);
      for (const op of getOperatorsForPropertyType(propType)) {
        requiredKeys.add(op.label);
      }
    }
    for (const color of BASE_OPTION_COLORS) {
      const capitalized = color.charAt(0).toUpperCase() + color.slice(1);
      requiredKeys.add(capitalized);
    }
    for (const statusGroup of ["To-do", "In progress", "Complete"]) {
      requiredKeys.add(statusGroup);
    }

    const missingInEn = [...requiredKeys]
      .filter((k) => !Object.prototype.hasOwnProperty.call(en, k))
      .sort();
    const missingInJa = [...requiredKeys]
      .filter((k) => !Object.prototype.hasOwnProperty.call(ja, k))
      .sort();

    expect(missingInEn).toEqual([]);
    expect(missingInJa).toEqual([]);

    // Keep upstream space-access meaning of "Open" intact while dedicated record open key maps to "開く"
    expect(ja["Open"]).toBe("制限なし");
    expect(en["Open record"]).toBe("Open");
    expect(ja["Open record"]).toBe("開く");
  });

  it("renders row hover open button as '開く' (never '制限なし') and localizes toolbar, popovers, column types, and row detail drawer in Japanese", async () => {
    const views = createSampleViews();
    views[0].config = {
      filters: [
        {
          id: "flt-1",
          propertyId: "prpTitle",
          operator: "contains",
          value: "Launch",
        },
        {
          id: "flt-2",
          propertyId: "prpBudget",
          operator: "gte",
          value: 100,
        },
      ],
      sorts: [{ propertyId: "prpBudget", direction: "asc" }],
    };
    const base = createSampleBaseInfo({ views });
    const controller = createMockController({
      base,
      activeView: views[0],
      filters: views[0].config.filters,
      sorts: views[0].config.sorts,
    });

    renderWithBaseProviders(
      <BaseView pageId="page-base-1" editable controller={controller} />,
    );

    // 1. Row hover trigger renders "開く" and NEVER "制限なし"
    expect(screen.queryByText("制限なし")).toBeNull();
    const openRowButtons = screen.getAllByText("開く");
    expect(openRowButtons.length).toBeGreaterThanOrEqual(2);
    const openAlphaBtn = screen.getByRole("button", {
      name: "行 Launch Alpha を開く",
    });
    expect(openAlphaBtn.textContent).toBe("開く");

    // 2. Toolbar buttons & search input render natural Japanese
    expect(screen.getByRole("button", { name: "ビューを追加" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^フィルター/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^並べ替え/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^プロパティ$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "グループ化" })).toBeTruthy();
    expect(screen.getByLabelText("行を検索")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "CSVをエクスポート" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "新規" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "新規行" })).toBeTruthy();

    // 3. Filter popover renders Japanese operators & conjunctions
    fireEvent.click(screen.getByRole("button", { name: /^フィルター/ }));
    expect(await screen.findByRole("option", { name: "かつ" })).toBeTruthy();
    expect(screen.getByText("条件")).toBeTruthy();
    expect(screen.getByRole("option", { name: "または" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "含む" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "以上" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "フィルターを追加" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "リセット" })).toBeTruthy();

    // 4. Sort popover renders Japanese directions
    fireEvent.click(screen.getByRole("button", { name: /^並べ替え/ }));
    expect(await screen.findByRole("option", { name: "昇順" })).toBeTruthy();
    expect(screen.getByText("並べ替え条件")).toBeTruthy();
    expect(screen.getByRole("option", { name: "降順" })).toBeTruthy();

    // 5. Properties visibility popover renders Japanese labels
    fireEvent.click(screen.getByRole("button", { name: /^プロパティ$/ }));
    expect(
      await screen.findByRole("button", { name: "すべて表示" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "すべて非表示" })).toBeTruthy();

    // 6. Add Property menu renders all 17 Japanese property type labels
    fireEvent.click(screen.getByRole("button", { name: "プロパティを追加" }));
    for (const jaTypeLabel of [
      "テキスト",
      "数値",
      "選択",
      "複数選択",
      "ステータス",
      "日付",
      "チェックボックス",
      "URL",
      "メールアドレス",
      "ユーザー",
      "ページ",
      "リレーション",
      "数式",
      "作成日時",
      "最終編集日時",
      "作成者",
      "最終編集者",
    ]) {
      expect(
        await screen.findByRole("button", {
          name: `${jaTypeLabel}プロパティを作成`,
        }),
      ).toBeTruthy();
    }

    // 7. Column config popovers (Status options/colors/groups & Formula editor) render Japanese
    fireEvent.click(screen.getByRole("button", { name: /^Status$/ }));
    expect(await screen.findByLabelText("プロパティ名")).toBeTruthy();
    expect(screen.getByLabelText("プロパティの種類")).toBeTruthy();
    const colorSelect = screen.getByLabelText("オプション Not started の色");
    expect(
      within(colorSelect).getByRole("option", { name: "灰色" }),
    ).toBeTruthy();
    expect(
      within(colorSelect).getByRole("option", { name: "茶色" }),
    ).toBeTruthy();
    const groupSelect = screen.getByLabelText(
      "オプション Not started のステータスグループ",
    );
    expect(
      within(groupSelect).getByRole("option", { name: "未着手" }),
    ).toBeTruthy();
    expect(
      within(groupSelect).getByRole("option", { name: "進行中" }),
    ).toBeTruthy();
    expect(
      within(groupSelect).getByRole("option", { name: "完了" }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Summary Formula$/ }));
    const formulaTextarea = await screen.findByLabelText("数式");
    expect(screen.getByText("有効な数式")).toBeTruthy();
    expect(screen.getByRole("button", { name: "数式を保存" })).toBeTruthy();
    fireEvent.change(formulaTextarea, {
      target: { value: 'prop("Summary Formula")' },
    });
    expect(await screen.findByText(/循環参照が検出されました/)).toBeTruthy();

    // 8. Batch selection bar renders Japanese count & actions
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "読み込まれているすべての行を選択",
      }),
    );
    expect(screen.getByText("2 件を選択中")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "選択した行を削除" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "選択をクリア" })).toBeTruthy();

    // 9. Row Detail Drawer renders Japanese title, fields, empty placeholders, full-page button, body section, and delete action
    controller.rows[0].bodyPage = {
      id: "body-alpha",
      slugId: "body123456",
      hasContent: true,
    };
    fireEvent.click(openAlphaBtn);
    const drawer = await screen.findByRole("dialog", {
      name: "レコードの詳細",
    });
    expect(within(drawer).getByText("レコードの詳細")).toBeTruthy();
    expect(within(drawer).getByLabelText("レコードのタイトル")).toBeTruthy();
    expect(within(drawer).getByText("本文")).toBeTruthy();
    expect(
      await within(drawer).findByRole("button", { name: "フルページで開く" }),
    ).toBeTruthy();
    expect(
      within(drawer).getByRole("button", { name: "行を削除" }),
    ).toBeTruthy();
  });

  it("localizes Kanban Board view controls and empty grouping prompt in Japanese", async () => {
    const views = createSampleViews();
    const base = createSampleBaseInfo({ views });
    const controller = createMockController({
      base,
      activeView: views[1],
      activeViewId: views[1].id,
    });

    const { unmount } = renderWithBaseProviders(
      <BaseView pageId="page-base-1" editable controller={controller} />,
    );

    expect(
      screen.getByRole("button", { name: "Done にカードを追加" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "カード Launch Alpha を開く" }),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "カード Launch Alpha を移動" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Done に移動" }),
    ).toBeTruthy();
    unmount();

    const noGroupBase = createSampleBaseInfo();
    noGroupBase.properties = noGroupBase.properties.filter(
      (p) => p.type !== "status" && p.type !== "select",
    );
    noGroupBase.views[1].config = {};
    const noGroupCtrl = createMockController({
      base: noGroupBase,
      activeView: noGroupBase.views[1],
      activeViewId: noGroupBase.views[1].id,
    });

    renderWithBaseProviders(
      <BaseView pageId="page-base-1" editable controller={noGroupCtrl} />,
    );
    expect(
      screen.getByText("このボードにはまだグループ化プロパティがありません。"),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "ステータスプロパティを作成" }),
    ).toBeTruthy();
  });
});
