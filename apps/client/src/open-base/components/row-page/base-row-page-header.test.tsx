import React from "react";
import { MantineProvider } from "@mantine/core";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createStore, Provider as JotaiProvider } from "jotai";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentPageEditModeAtom } from "@/features/editor/atoms/editor-atoms";
import {
  userAtom,
  currentUserAtom,
} from "@/features/user/atoms/current-user-atom";
import { PageEditMode } from "@/features/user/types/user.types";
import {
  OpenBaseRowPageControllerContext,
  type IOpenBaseRowPageController,
} from "../../types/open-base-row-bridge";
import type { IBaseRowByBodyPageResponse } from "../../types/open-base.types";
import {
  createSampleProperties,
  createSampleRows,
  installDomMocks,
  LocationProbe,
} from "../test-utils";
import { BaseRowPageHeader } from "./base-row-page-header";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      if (!opts) return key;
      return Object.entries(opts).reduce(
        (acc, [k, v]) =>
          acc.replace(new RegExp(`{{\\s*${k}\\s*}}`, "g"), String(v)),
        key,
      );
    },
  }),
}));

function createRowPageController(
  overrides: Partial<IOpenBaseRowPageController> = {},
): IOpenBaseRowPageController {
  const sampleRow = createSampleRows()[0];
  const defaultData: IBaseRowByBodyPageResponse = {
    found: true,
    basePage: {
      id: "page-base-1",
      slugId: "base123456",
      title: "Product Roadmap",
      icon: "📋",
      spaceId: "space-1",
      spaceSlug: "engineering",
      parentPageId: null,
      isBase: true,
      baseSchemaVersion: 1,
      createdAt: "2026-06-01T10:00:00.000Z",
      updatedAt: "2026-06-01T10:00:00.000Z",
    },
    row: {
      ...sampleRow,
      bodyPage: {
        id: "body-page-1",
        slugId: "body123456",
        hasContent: true,
      },
    },
    properties: createSampleProperties(),
    relationTitles: {
      "rel-row-99": {
        id: "rel-row-99",
        pageId: "page-base-2",
        title: "Backend API Task",
      },
    },
    workspaceMembers: [
      { id: "user-1", name: "Alice Rivera", avatarUrl: null },
      { id: "user-2", name: "Bob Chen", avatarUrl: null },
    ],
    candidatePages: [
      {
        id: "page-doc-1",
        slugId: "doc1234567",
        title: "Architecture Spec",
        icon: null,
        spaceId: "space-1",
        isBase: false,
      },
    ],
    permissions: {
      canView: true,
      canEdit: true,
    },
  };

  return {
    data: overrides.data !== undefined ? overrides.data : defaultData,
    isLoading: false,
    isError: false,
    error: null,
    presencePeers: [],
    updateRowCells: vi.fn().mockResolvedValue({ row: sampleRow }),
    updateProperty: vi.fn().mockResolvedValue({
      property: createSampleProperties()[1],
      baseSchemaVersion: 2,
    }),
    broadcastPresence: vi.fn(),
    ...overrides,
  };
}

describe("BaseRowPageHeader", () => {
  beforeEach(installDomMocks);
  afterEach(cleanup);

  it("renders null with zero layout shift while loading or when found === false (normal child subpage)", () => {
    const notFoundCtrl = createRowPageController({
      data: { found: false },
    });

    const { container, rerender } = render(
      <MantineProvider>
        <MemoryRouter>
          <OpenBaseRowPageControllerContext.Provider value={notFoundCtrl}>
            <BaseRowPageHeader bodyPageId="normal-subpage-1" editable />
          </OpenBaseRowPageControllerContext.Provider>
        </MemoryRouter>
      </MantineProvider>,
    );

    expect(container.querySelector("[data-base-row-page-header]")).toBeNull();

    const loadingCtrl = createRowPageController({
      data: null,
      isLoading: true,
    });
    rerender(
      <MantineProvider>
        <MemoryRouter>
          <OpenBaseRowPageControllerContext.Provider value={loadingCtrl}>
            <BaseRowPageHeader bodyPageId="normal-subpage-1" editable />
          </OpenBaseRowPageControllerContext.Provider>
        </MemoryRouter>
      </MantineProvider>,
    );

    expect(container.querySelector("[data-base-row-page-header]")).toBeNull();
  });

  it("renders parent Base back-link, collapsible non-primary properties panel, inline cell mutations, and FixedToolbar clearance in app variant", async () => {
    const ctrl = createRowPageController();
    const store = createStore();
    store.set(currentUserAtom, {
      user: {
        id: "user-1",
        name: "Alice Rivera",
        settings: {
          preferences: {
            editorToolbar: true,
            fullPageWidth: false,
          },
        },
      } as any,
      workspace: { id: "ws-1", name: "Acme" } as any,
    });
    store.set(currentPageEditModeAtom, PageEditMode.Edit);
    expect(store.get(userAtom)?.id).toBe("user-1");

    const { container } = render(
      <MantineProvider>
        <JotaiProvider store={store}>
          <MemoryRouter
            initialEntries={["/s/engineering/p/launch-alpha-body123456"]}
          >
            <OpenBaseRowPageControllerContext.Provider value={ctrl}>
              <BaseRowPageHeader
                bodyPageId="body-page-1"
                editable
                variant="app"
              />
              <LocationProbe />
            </OpenBaseRowPageControllerContext.Provider>
          </MemoryRouter>
        </JotaiProvider>
      </MantineProvider>,
    );

    const headerRoot = container.querySelector(
      "[data-base-row-page-header='app']",
    );
    expect(headerRoot).toBeTruthy();
    expect(headerRoot?.getAttribute("data-fixed-toolbar-active")).toBe("true");

    // Parent Base back-link pill
    const backLink = screen.getByRole("link", {
      name: /Back to Product Roadmap/i,
    });
    expect(backLink.getAttribute("href")).toBe(
      "/s/engineering/p/product-roadmap-base123456",
    );

    // Non-primary properties rendered; primary Title omitted (handled by TitleEditor below)
    const propsRegion = screen.getByRole("region", { name: "Row properties" });
    expect(propsRegion).toBeTruthy();
    expect(screen.getByText("$1,250.50")).toBeTruthy();
    expect(screen.getByText("Urgent")).toBeTruthy();

    // Edit checkbox cell directly inside full-page row header
    const approvedCheckbox = screen.getByRole("checkbox", { name: "Approved" });
    fireEvent.click(approvedCheckbox);
    await waitFor(() => {
      expect(ctrl.updateRowCells).toHaveBeenCalledWith("page-base-1", "row-1", {
        prpDone: false,
      });
    });

    // Collapse & re-expand properties panel
    const collapseBtn = screen.getByRole("button", {
      name: /Hide properties/i,
    });
    expect(collapseBtn.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(collapseBtn);

    const expandBtn = screen.getByRole("button", {
      name: /Show properties/i,
    });
    expect(expandBtn.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("region", { name: "Row properties" })).toBeNull();

    fireEvent.click(expandBtn);
    expect(screen.getByRole("region", { name: "Row properties" })).toBeTruthy();
  });

  it("renders read-only properties and public share / public space back-links in public variant", () => {
    const ctrl = createRowPageController();

    const { rerender } = render(
      <MantineProvider>
        <MemoryRouter
          initialEntries={["/share/shr_xyz/p/launch-alpha-body123456"]}
        >
          <OpenBaseRowPageControllerContext.Provider value={ctrl}>
            <BaseRowPageHeader
              bodyPageId="body-page-1"
              editable={false}
              publicContext={{ shareId: "shr_xyz" }}
              variant="public"
            />
          </OpenBaseRowPageControllerContext.Provider>
        </MemoryRouter>
      </MantineProvider>,
    );

    const shareBackLink = screen.getByRole("link", {
      name: /Back to Product Roadmap/i,
    });
    expect(shareBackLink.getAttribute("href")).toBe(
      "/share/shr_xyz/p/product-roadmap-base123456",
    );

    // Mutations strictly disabled in public read-only mode
    fireEvent.click(screen.getByRole("checkbox", { name: "Approved" }));
    expect(ctrl.updateRowCells).not.toHaveBeenCalled();

    rerender(
      <MantineProvider>
        <MemoryRouter
          initialEntries={["/docs/engineering/launch-alpha-body123456"]}
        >
          <OpenBaseRowPageControllerContext.Provider value={ctrl}>
            <BaseRowPageHeader
              bodyPageId="body-page-1"
              editable={false}
              publicContext={{ spaceSlug: "engineering" }}
              variant="public"
            />
          </OpenBaseRowPageControllerContext.Provider>
        </MemoryRouter>
      </MantineProvider>,
    );

    const docsBackLink = screen.getByRole("link", {
      name: /Back to Product Roadmap/i,
    });
    expect(docsBackLink.getAttribute("href")).toBe(
      "/docs/engineering/product-roadmap-base123456",
    );
  });

  it("supports inline choice option creation and broadcasts cell presence from BaseRowPageHeader", async () => {
    const ctrl = createRowPageController();

    render(
      <MantineProvider>
        <MemoryRouter
          initialEntries={["/s/engineering/p/launch-alpha-body123456"]}
        >
          <OpenBaseRowPageControllerContext.Provider value={ctrl}>
            <BaseRowPageHeader
              bodyPageId="body-page-1"
              editable
              variant="app"
            />
          </OpenBaseRowPageControllerContext.Provider>
        </MemoryRouter>
      </MantineProvider>,
    );

    // Click Budget number cell -> broadcasts presence
    fireEvent.click(screen.getByText("$1,250.50"));
    expect(ctrl.broadcastPresence).toHaveBeenCalledWith("row-1", "prpBudget");
    fireEvent.blur(screen.getByDisplayValue("1250.5"));
    expect(ctrl.broadcastPresence).toHaveBeenCalledWith(null, null);

    // Inline create option on Tags multi_select
    fireEvent.click(screen.getByText("Urgent"));
    const optionSearch = await screen.findByPlaceholderText(
      /Search or create option/i,
    );
    fireEvent.change(optionSearch, { target: { value: "Docs" } });
    fireEvent.click(
      await screen.findByRole("button", { name: /Create "Docs"/i }),
    );

    await waitFor(() => {
      expect(ctrl.updateProperty).toHaveBeenCalledWith(
        expect.objectContaining({
          pageId: "page-base-1",
          propertyId: "prpTags",
        }),
      );
    });
  });
});
