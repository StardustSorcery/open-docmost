import React from "react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BaseView,
  useOpenBaseController,
  useOpenBaseRowPageController,
  type IBaseInfoResponse,
  type IBaseRowsQueryResponse,
} from "./index";

const serviceMocks = vi.hoisted(() => ({
  createBase: vi.fn(),
  convertPageToBase: vi.fn(),
  getBaseInfo: vi.fn(),
  createBaseProperty: vi.fn(),
  updateBaseProperty: vi.fn(),
  moveBaseProperty: vi.fn(),
  deleteBaseProperty: vi.fn(),
  queryBaseRows: vi.fn(),
  createBaseRow: vi.fn(),
  updateBaseRowCells: vi.fn(),
  moveBaseRow: vi.fn(),
  deleteBaseRows: vi.fn(),
  ensureBaseRowPage: vi.fn(),
  getBaseRowPageContent: vi.fn(),
  getBaseRowByBodyPage: vi.fn(),
  createBaseView: vi.fn(),
  updateBaseView: vi.fn(),
  deleteBaseView: vi.fn(),
  exportBaseCsv: vi.fn(),
  downloadBaseCsv: vi.fn(),
}));

const collabRoomLifecycle = vi.hoisted(() => ({
  mountCount: 0,
  unmountCount: 0,
  lastRoomName: null as string | null,
}));

vi.mock("./data/base-api.service", () => serviceMocks);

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

vi.mock("@/features/auth/queries/auth-query", () => ({
  useCollabToken: () => ({
    data: { token: "mock-collab-jwt-token" },
    refetch: vi.fn(),
  }),
}));

vi.mock("@/features/editor/collab-socket", () => ({
  acquireCollabSocket: vi.fn(),
  releaseCollabSocket: vi.fn(),
  getCollabSocket: () => ({ status: "connected" }),
}));

vi.mock("y-indexeddb", () => ({
  IndexeddbPersistence: class MockIndexedDb {
    on(event: string, cb: () => void) {
      if (event === "synced") cb();
    }
    destroy() {}
  },
}));

vi.mock("@hocuspocus/provider-react", () => ({
  HocuspocusProviderWebsocketComponent: ({
    children,
  }: {
    children: React.ReactNode;
  }) => <div data-testid="hocuspocus-ws">{children}</div>,
  HocuspocusRoom: ({
    name,
    children,
  }: {
    name: string;
    children: React.ReactNode;
  }) => {
    React.useEffect(() => {
      collabRoomLifecycle.mountCount += 1;
      collabRoomLifecycle.lastRoomName = name;
      return () => {
        collabRoomLifecycle.unmountCount += 1;
      };
    }, [name]);
    return <div data-testid="hocuspocus-room">{children}</div>;
  },
  useHocuspocusProvider: () => ({
    configuration: {
      name: collabRoomLifecycle.lastRoomName ?? "page.body-page-1",
      websocketProvider: { connect: vi.fn(), disconnect: vi.fn() },
    },
    document: {},
  }),
  useHocuspocusEvent: (event: string, cb: (payload: any) => void) => {
    React.useEffect(() => {
      if (event === "synced") cb({ state: true });
      if (event === "status") cb({ status: "connected" });
    }, [event]);
  },
}));

vi.mock("@/features/editor/extensions/extensions", () => ({
  mainExtensions: [],
  collabExtensions: () => [],
}));

vi.mock("@tiptap/react", () => ({
  useEditor: (config: any) => {
    const fakeEditor = React.useMemo(
      () => ({
        isDestroyed: false,
        isEditable: Boolean(config?.editable),
        isEmpty: true,
        storage: {} as Record<string, unknown>,
        setEditable: vi.fn(),
        commands: { focus: vi.fn() },
      }),
      [],
    );
    React.useEffect(() => {
      config?.onCreate?.({ editor: fakeEditor });
    }, [fakeEditor]);
    return fakeEditor;
  },
  useEditorState: () => true,
  EditorContent: () => (
    <div data-testid="collab-editor-content">Collaborative TipTap Content</div>
  ),
  EditorProvider: () => (
    <div data-testid="readonly-editor-body">Static ProseMirror Body</div>
  ),
}));

vi.mock("@/features/editor/components/bubble-menu/bubble-menu", () => ({
  EditorBubbleMenu: () => null,
}));
vi.mock("@/features/editor/components/link/link-menu", () => ({
  EditorLinkMenu: () => null,
}));
vi.mock("@/features/editor/components/table/table-menu", () => ({
  default: () => null,
}));
vi.mock(
  "@/features/editor/components/table/handle/table-handles-layer",
  () => ({
    TableHandlesLayer: () => null,
  }),
);
vi.mock("@/features/editor/components/image/image-menu", () => ({
  default: () => null,
}));
vi.mock("@/features/editor/components/video/video-menu", () => ({
  default: () => null,
}));
vi.mock("@/features/editor/components/pdf/pdf-menu", () => ({
  default: () => null,
}));
vi.mock("@/features/editor/components/callout/callout-menu", () => ({
  default: () => null,
}));
vi.mock("@/features/editor/components/subpages/subpages-menu", () => ({
  default: () => null,
}));
vi.mock("@/features/editor/components/excalidraw/excalidraw-menu-lazy", () => ({
  default: () => null,
}));
vi.mock("@/features/editor/components/drawio/drawio-menu", () => ({
  default: () => null,
}));
vi.mock("@/features/editor/components/columns/columns-menu", () => ({
  default: () => null,
}));
vi.mock(
  "@/features/editor/components/integration-link/integration-paste-menu",
  () => ({
    IntegrationPasteMenu: () => null,
  }),
);
vi.mock("@/features/editor/components/base-embed/base-paste-menu", () => ({
  BasePasteMenu: () => null,
}));
vi.mock("@/features/editor/components/common/lightbox-view", () => ({
  default: () => null,
  getLightboxClickRequest: () => null,
}));

function installDomMocks() {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });

  if (typeof window.ResizeObserver === "undefined") {
    class MockResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    Object.defineProperty(window, "ResizeObserver", {
      configurable: true,
      writable: true,
      value: MockResizeObserver,
    });
  }

  if (!HTMLElement.prototype.scrollIntoView) {
    HTMLElement.prototype.scrollIntoView = vi.fn();
  }
}

const baseInfoFixture: IBaseInfoResponse = {
  page: {
    id: "page-uuid-1",
    slugId: "slug123456",
    title: "Product Roadmap",
    icon: null,
    spaceId: "space-1",
    spaceSlug: "general",
    parentPageId: null,
    isBase: true,
    baseSchemaVersion: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  permissions: { canView: true, canEdit: true },
  properties: [
    {
      id: "prpTitle",
      pageId: "page-uuid-1",
      name: "Title",
      type: "text",
      position: "a0",
      typeOptions: null,
      isPrimary: true,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  views: [
    {
      id: "view-table-1",
      pageId: "page-uuid-1",
      name: "Table",
      type: "table",
      position: "a0",
      config: {
        columnOrder: ["prpTitle"],
      },
      workspaceId: "ws-1",
      creatorId: "user-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  members: [],
  pages: [],
};

const unlinkedRowsFixture: IBaseRowsQueryResponse = {
  rows: [
    {
      id: "row-1",
      pageId: "page-uuid-1",
      position: "a0",
      cells: { prpTitle: "Milestone 1" },
      computedCells: {},
      bodyPage: null,
      workspaceId: "ws-1",
      creatorId: "user-1",
      lastUpdatedById: "user-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  totalCount: 1,
  limit: 200,
  offset: 0,
  hasMore: false,
  nextOffset: null,
  relationTitles: {},
};

describe("BaseView + real useOpenBaseDataController ensure-page stability regression", () => {
  beforeEach(() => {
    installDomMocks();
    vi.clearAllMocks();
    collabRoomLifecycle.mountCount = 0;
    collabRoomLifecycle.unmountCount = 0;
    collabRoomLifecycle.lastRoomName = null;
  });

  afterEach(() => {
    cleanup();
  });

  it("calls ensureBaseRowPage strictly 1 time on opening an unlinked row (bodyPage: null) without React #185 loop or editor unmount flash", async () => {
    serviceMocks.getBaseInfo.mockResolvedValue(baseInfoFixture);
    serviceMocks.queryBaseRows.mockResolvedValue(unlinkedRowsFixture);
    serviceMocks.ensureBaseRowPage.mockImplementation(
      async () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve({
              created: true,
              page: {
                id: "body-page-1",
                slugId: "body123456",
                title: "Milestone 1",
                icon: null,
                spaceId: "space-1",
                spaceSlug: "general",
                hasContent: false,
                content: null,
                canOpenFullPage: true,
              },
              row: {
                ...unlinkedRowsFixture.rows[0],
                bodyPage: {
                  id: "body-page-1",
                  slugId: "body123456",
                  hasContent: false,
                },
              },
            });
          }, 15);
        }),
    );

    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    render(
      <MemoryRouter initialEntries={["/s/general/p/roadmap-slug123456"]}>
        <QueryClientProvider client={queryClient}>
          <MantineProvider>
            <BaseView pageId="slug123456" editable />
          </MantineProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );

    const openBtn = await screen.findByRole("button", {
      name: "Open row Milestone 1",
    });
    fireEvent.click(openBtn);

    expect(
      await screen.findByTestId("collab-editor-content"),
    ).toBeTruthy();

    // Let all post-mutation React Query cache patches & microtasks settle
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(serviceMocks.ensureBaseRowPage).toHaveBeenCalledTimes(1);
    expect(serviceMocks.ensureBaseRowPage).toHaveBeenCalledWith({
      pageId: "page-uuid-1",
      rowId: "row-1",
    });
    expect(screen.getByTestId("collab-editor-content")).toBeTruthy();
    expect(collabRoomLifecycle.mountCount).toBe(1);
    expect(collabRoomLifecycle.unmountCount).toBe(0);
  });

  it("keeps all mutation callback identities referentially stable across mutation pending/settled state transitions", async () => {
    serviceMocks.getBaseInfo.mockResolvedValue(baseInfoFixture);
    serviceMocks.queryBaseRows.mockResolvedValue(unlinkedRowsFixture);
    serviceMocks.getBaseRowByBodyPage.mockResolvedValue({
      found: true,
      basePage: baseInfoFixture.page,
      row: {
        ...unlinkedRowsFixture.rows[0],
        bodyPage: {
          id: "body-page-1",
          slugId: "body123456",
          hasContent: false,
        },
      },
      properties: baseInfoFixture.properties,
      permissions: { canView: true, canEdit: true },
    });
    serviceMocks.ensureBaseRowPage.mockImplementation(
      async () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve({
              created: true,
              page: {
                id: "body-page-1",
                slugId: "body123456",
                title: "Milestone 1",
                icon: null,
                spaceId: "space-1",
                spaceSlug: "general",
                hasContent: false,
                content: null,
                canOpenFullPage: true,
              },
              row: {
                ...unlinkedRowsFixture.rows[0],
                bodyPage: {
                  id: "body-page-1",
                  slugId: "body123456",
                  hasContent: false,
                },
              },
            });
          }, 15);
        }),
    );
    serviceMocks.updateBaseRowCells.mockResolvedValue({
      row: {
        ...unlinkedRowsFixture.rows[0],
        cells: { prpTitle: "Milestone 1 Updated" },
        bodyPage: {
          id: "body-page-1",
          slugId: "body123456",
          hasContent: false,
        },
      },
    });

    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={["/s/general/p/roadmap-slug123456"]}>
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </MemoryRouter>
    );

    const seenEnsureRefs = new Set<unknown>();
    const { result } = renderHook(
      () => {
        const baseCtrl = useOpenBaseController({
          pageId: "slug123456",
          embedded: false,
          editable: true,
        });
        const rowPageCtrl = useOpenBaseRowPageController({
          bodyPageId: "body-page-1",
          editable: true,
        });
        seenEnsureRefs.add(baseCtrl.ensureRowBodyPage);
        return { baseCtrl, rowPageCtrl };
      },
      { wrapper },
    );

    await waitFor(() =>
      expect(result.current.baseCtrl.base?.page.id).toBe("page-uuid-1"),
    );
    seenEnsureRefs.clear();
    seenEnsureRefs.add(result.current.baseCtrl.ensureRowBodyPage);

    const initialCallbacks = {
      createProperty: result.current.baseCtrl.createProperty,
      updateProperty: result.current.baseCtrl.updateProperty,
      moveProperty: result.current.baseCtrl.moveProperty,
      deleteProperty: result.current.baseCtrl.deleteProperty,
      createRow: result.current.baseCtrl.createRow,
      updateRowCells: result.current.baseCtrl.updateRowCells,
      moveRow: result.current.baseCtrl.moveRow,
      deleteRows: result.current.baseCtrl.deleteRows,
      ensureRowBodyPage: result.current.baseCtrl.ensureRowBodyPage,
      createView: result.current.baseCtrl.createView,
      updateView: result.current.baseCtrl.updateView,
      deleteView: result.current.baseCtrl.deleteView,
      rowPageUpdateCells: result.current.rowPageCtrl.updateRowCells,
      rowPageUpdateProperty: result.current.rowPageCtrl.updateProperty,
    };

    await act(async () => {
      await result.current.baseCtrl.ensureRowBodyPage!("row-1");
      await result.current.baseCtrl.updateRowCells("row-1", {
        prpTitle: "Milestone 1 Updated",
      });
      await result.current.rowPageCtrl.updateRowCells("page-uuid-1", "row-1", {
        prpTitle: "Milestone 1 Updated",
      });
    });

    expect(seenEnsureRefs.size).toBe(1);
    expect(result.current.baseCtrl.createProperty).toBe(
      initialCallbacks.createProperty,
    );
    expect(result.current.baseCtrl.updateProperty).toBe(
      initialCallbacks.updateProperty,
    );
    expect(result.current.baseCtrl.moveProperty).toBe(
      initialCallbacks.moveProperty,
    );
    expect(result.current.baseCtrl.deleteProperty).toBe(
      initialCallbacks.deleteProperty,
    );
    expect(result.current.baseCtrl.createRow).toBe(initialCallbacks.createRow);
    expect(result.current.baseCtrl.updateRowCells).toBe(
      initialCallbacks.updateRowCells,
    );
    expect(result.current.baseCtrl.moveRow).toBe(initialCallbacks.moveRow);
    expect(result.current.baseCtrl.deleteRows).toBe(
      initialCallbacks.deleteRows,
    );
    expect(result.current.baseCtrl.ensureRowBodyPage).toBe(
      initialCallbacks.ensureRowBodyPage,
    );
    expect(result.current.baseCtrl.createView).toBe(
      initialCallbacks.createView,
    );
    expect(result.current.baseCtrl.updateView).toBe(
      initialCallbacks.updateView,
    );
    expect(result.current.baseCtrl.deleteView).toBe(
      initialCallbacks.deleteView,
    );
    expect(result.current.rowPageCtrl.updateRowCells).toBe(
      initialCallbacks.rowPageUpdateCells,
    );
    expect(result.current.rowPageCtrl.updateProperty).toBe(
      initialCallbacks.rowPageUpdateProperty,
    );
  });
});
