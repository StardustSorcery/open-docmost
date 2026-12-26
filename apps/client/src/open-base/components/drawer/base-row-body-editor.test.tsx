import React from "react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  createStore,
  Provider as JotaiProvider,
  useSetAtom,
  type WritableAtom,
} from "jotai";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  currentPageEditModeAtom,
  pageEditorAtom,
  pageEditorBindingAtom,
  readOnlyEditorAtom,
  titleEditorAtom,
  yjsConnectionStatusAtom,
  yjsSyncedAtom,
} from "@/features/editor/atoms/editor-atoms";
import { currentUserAtom } from "@/features/user/atoms/current-user-atom";
import { PageEditMode } from "@/features/user/types/user.types";
import { registerOpenBaseRowBodyHasContentSyncHook } from "../../types/open-base-row-bridge";
import type { IBaseRowBodyPageSummary } from "../../types/open-base.types";
import { installDomMocks } from "../test-utils";
import { BaseRowBodyEditor } from "./base-row-body-editor";

const collabMocks = vi.hoisted(() => ({
  token: "mock-collab-jwt-token" as string | null,
  refetch: vi.fn(),
  acquireCollabSocket: vi.fn(),
  releaseCollabSocket: vi.fn(),
  socketStatus: "connected" as string,
  emitStatusEvent: true,
  emitSyncedEvent: true,
  providerIsSynced: false,
  localAlreadySynced: false,
  bindRoom: vi.fn(() => vi.fn()),
  resume: vi.fn(),
  getCollabSocket: vi.fn(() => ({
    status: "connected",
    bindRoom: collabMocks.bindRoom,
    resume: collabMocks.resume,
  })),
  lastRoomName: null as string | null,
  latestOnUpdate: null as ((args: { editor: any }) => void) | null,
}));

vi.mock("@/main.tsx", async () => ({
  queryClient: new (await import("@tanstack/react-query")).QueryClient(),
}));

vi.mock("react-i18next", () => ({
  initReactI18next: {
    type: "3rdParty",
    init: () => undefined,
  },
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock("@/features/auth/queries/auth-query", () => ({
  useCollabToken: () => ({
    data: collabMocks.token ? { token: collabMocks.token } : undefined,
    refetch: collabMocks.refetch,
  }),
}));

vi.mock("@/features/editor/collab-socket", () => ({
  acquireCollabSocket: collabMocks.acquireCollabSocket,
  releaseCollabSocket: collabMocks.releaseCollabSocket,
  getCollabSocket: collabMocks.getCollabSocket,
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
    collabMocks.lastRoomName = name;
    return <div data-testid="hocuspocus-room">{children}</div>;
  },
  useHocuspocusProvider: () =>
    React.useMemo(
      () => ({
        isSynced: collabMocks.providerIsSynced,
        configuration: {
          name: collabMocks.lastRoomName ?? "page.body-1",
          websocketProvider: {
            status: collabMocks.socketStatus,
            connect: vi.fn(),
            disconnect: vi.fn(),
          },
        },
        document: {},
      }),
      [],
    ),
  useHocuspocusEvent: (event: string, cb: (payload: any) => void) => {
    React.useEffect(() => {
      if (event === "synced" && collabMocks.emitSyncedEvent) {
        cb({ state: true });
      }
      if (event === "status" && collabMocks.emitStatusEvent) {
        cb({ status: collabMocks.socketStatus });
      }
    }, [event]);
  },
}));

vi.mock("@/features/editor/extensions/extensions", () => ({
  mainExtensions: [],
  collabExtensions: () => [],
}));

const writableTitleEditorAtom = titleEditorAtom as unknown as WritableAtom<
  unknown,
  [unknown],
  void
>;
const writableReadOnlyEditorAtom =
  readOnlyEditorAtom as unknown as WritableAtom<unknown, [unknown], void>;

// Simulate TipTap writing into Jotai atoms inside whatever <Provider> wraps it!
vi.mock("@tiptap/react", () => ({
  useEditor: (config: any) => {
    const setPageEditorBinding = useSetAtom(pageEditorBindingAtom);
    const setYjsSynced = useSetAtom(yjsSyncedAtom);
    const fakeDrawerEditor = React.useMemo(
      () => ({
        isDestroyed: false,
        isEditable: Boolean(config?.editable),
        isEmpty: true,
        storage: {} as Record<string, unknown>,
        setEditable: vi.fn(),
        getJSON: () => ({
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Drawer body edit" }],
            },
          ],
        }),
        commands: { focus: vi.fn() },
      }),
      [],
    );

    React.useEffect(() => {
      setPageEditorBinding({
        pageId: "drawer-body-page",
        editor: fakeDrawerEditor as any,
        editable: Boolean(config?.editable),
      });
      setYjsSynced(true);
      config?.onCreate?.({ editor: fakeDrawerEditor });
      collabMocks.latestOnUpdate = config?.onUpdate ?? null;
      return () => {
        setYjsSynced(false);
      };
    }, [fakeDrawerEditor]);

    return fakeDrawerEditor;
  },
  useEditorState: () => true,
  EditorContent: ({ editor }: { editor: any }) => (
    <div
      data-testid="collab-editor-content"
      aria-label="Page content"
      contentEditable={Boolean(editor?.isEditable)}
      suppressContentEditableWarning
      data-page-id={String(editor?.storage?.pageId ?? "")}
    >
      Collaborative TipTap Content
    </div>
  ),
  EditorProvider: ({
    content,
    onCreate,
  }: {
    content: any;
    onCreate?: (args: { editor: any }) => void;
  }) => {
    const setReadOnly = useSetAtom(writableReadOnlyEditorAtom);
    React.useEffect(() => {
      const roEditor = { isDestroyed: false, storage: {} };
      setReadOnly(roEditor);
      onCreate?.({ editor: roEditor });
    }, []);
    const firstText =
      content?.content?.[0]?.content?.[0]?.text ?? "Static ProseMirror Body";
    return <div data-testid="readonly-editor-body">{firstText}</div>;
  },
}));

// Stub open-source TipTap floating menus for isolated unit testing
vi.mock("@/features/editor/components/bubble-menu/bubble-menu", () => ({
  EditorBubbleMenu: () => <div data-testid="editor-bubble-menu" />,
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

const sampleBodyPage: IBaseRowBodyPageSummary = {
  id: "row-body-uuid-1",
  slugId: "rowbody123",
  title: "Launch Alpha",
  icon: null,
  spaceId: "space-1",
  spaceSlug: "eng",
  hasContent: true,
  content: {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [{ type: "text", text: "Existing row body notes" }],
      },
    ],
  },
  canOpenFullPage: true,
};

describe("BaseRowBodyEditor", () => {
  beforeEach(() => {
    installDomMocks();
    collabMocks.token = "mock-collab-jwt-token";
    collabMocks.socketStatus = "connected";
    collabMocks.emitStatusEvent = true;
    collabMocks.emitSyncedEvent = true;
    collabMocks.providerIsSynced = false;
    collabMocks.localAlreadySynced = false;
    collabMocks.acquireCollabSocket.mockClear();
    collabMocks.releaseCollabSocket.mockClear();
    collabMocks.lastRoomName = null;
    collabMocks.latestOnUpdate = null;
  });

  afterEach(() => {
    registerOpenBaseRowBodyHasContentSyncHook(() => () => undefined);
    cleanup();
  });

  it("isolates editor Jotai atoms inside a scoped store so a host Inline /base FullEditor and ['pages', pageSlug] cache are NEVER clobbered", () => {
    const outerStore = createStore();
    const hostPageEditor = { id: "host-page-editor" } as any;
    const hostTitleEditor = { id: "host-title-editor" } as any;
    const hostReadOnlyEditor = { id: "host-readonly-editor" } as any;

    outerStore.set(pageEditorBindingAtom, {
      pageId: "host-page-uuid",
      editor: hostPageEditor,
      editable: true,
    });
    outerStore.set(writableTitleEditorAtom, hostTitleEditor);
    outerStore.set(writableReadOnlyEditorAtom, hostReadOnlyEditor);
    outerStore.set(yjsSyncedAtom, true);
    outerStore.set(yjsConnectionStatusAtom, "connected");
    outerStore.set(currentPageEditModeAtom, PageEditMode.Read);
    outerStore.set(currentUserAtom, {
      user: {
        id: "user-1",
        name: "Alice Rivera",
        email: "alice@example.com",
        avatarUrl: "",
        settings: { preferences: { editorToolbar: true } },
      } as any,
      workspace: {
        id: "ws-1",
        name: "Acme",
        settings: { ai: { generative: true } },
      } as any,
    });

    const queryClient = new QueryClient();
    const hostCachedPage = {
      id: "host-page-uuid",
      slugId: "hostslug12",
      title: "Host Document With Inline /base",
      content: { type: "doc", content: [{ type: "base" }] },
    };
    queryClient.setQueryData(["pages", "hostslug12"], hostCachedPage);

    const hasContentSyncSpy = vi.fn();
    registerOpenBaseRowBodyHasContentSyncHook(() => hasContentSyncSpy);

    const { unmount } = render(
      <MantineProvider>
        <QueryClientProvider client={queryClient}>
          <JotaiProvider store={outerStore}>
            <MemoryRouter initialEntries={["/s/eng/p/host-doc-hostslug12"]}>
              <Routes>
                <Route
                  path="/s/:spaceSlug/p/:pageSlug"
                  element={
                    <BaseRowBodyEditor
                      editable
                      bodyPage={sampleBodyPage}
                      basePageId="page-base-1"
                      rowId="row-1"
                    />
                  }
                />
              </Routes>
            </MemoryRouter>
          </JotaiProvider>
        </QueryClientProvider>
      </MantineProvider>,
    );

    // Connected to row body page Hocuspocus room using ref-counted collab socket
    expect(collabMocks.acquireCollabSocket).toHaveBeenCalledTimes(1);
    expect(collabMocks.lastRoomName).toBe("page.row-body-uuid-1");
    expect(screen.getByTestId("collab-editor-content")).toBeTruthy();

    // Simulate user typing inside drawer body editor -> updates Base hasContent optimistically, NEVER touches host ['pages', 'hostslug12']
    expect(collabMocks.latestOnUpdate).toBeTypeOf("function");
    collabMocks.latestOnUpdate?.({
      editor: {
        isEmpty: false,
        getJSON: () => ({ type: "doc", content: [{ type: "paragraph" }] }),
      },
    });
    expect(hasContentSyncSpy).toHaveBeenCalledWith({
      basePageId: "page-base-1",
      rowId: "row-1",
      bodyPageId: "row-body-uuid-1",
      hasContent: true,
    });
    expect(queryClient.getQueryData(["pages", "hostslug12"])).toEqual(
      hostCachedPage,
    );

    // Outer store atoms MUST remain untouched while drawer is open AND after drawer unmounts!
    expect(outerStore.get(pageEditorAtom)).toBe(hostPageEditor);
    expect(outerStore.get(titleEditorAtom)).toBe(hostTitleEditor);
    expect(outerStore.get(readOnlyEditorAtom)).toBe(hostReadOnlyEditor);
    expect(outerStore.get(yjsSyncedAtom)).toBe(true);
    expect(outerStore.get(yjsConnectionStatusAtom)).toBe("connected");
    expect(outerStore.get(currentPageEditModeAtom)).toBe(PageEditMode.Read);

    unmount();

    expect(collabMocks.releaseCollabSocket).toHaveBeenCalledTimes(1);
    expect(outerStore.get(pageEditorAtom)).toBe(hostPageEditor);
    expect(outerStore.get(yjsSyncedAtom)).toBe(true);
    expect(queryClient.getQueryData(["pages", "hostslug12"])).toEqual(
      hostCachedPage,
    );
  });

  it("renders read-only ProseMirror body when !editable && hasContent, placeholder when empty, and loading/error states", () => {
    const outerStore = createStore();
    const hostReadOnly = { id: "public-docs-main-editor" } as any;
    outerStore.set(writableReadOnlyEditorAtom, hostReadOnly);

    const retrySpy = vi.fn();

    // 1. Loading state
    const { rerender } = render(
      <MantineProvider>
        <JotaiProvider store={outerStore}>
          <BaseRowBodyEditor editable={false} bodyPage={null} isLoading />
        </JotaiProvider>
      </MantineProvider>,
    );
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.getByText("Preparing page content...")).toBeTruthy();

    // 2. Error state with retry
    rerender(
      <MantineProvider>
        <JotaiProvider store={outerStore}>
          <BaseRowBodyEditor
            editable={false}
            bodyPage={null}
            error={new Error("Failed")}
            onRetry={retrySpy}
          />
        </JotaiProvider>
      </MantineProvider>,
    );
    expect(screen.getByText("Failed to load page content")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retrySpy).toHaveBeenCalledTimes(1);

    // 3. Empty read-only placeholder (zero collab socket usage)
    rerender(
      <MantineProvider>
        <JotaiProvider store={outerStore}>
          <BaseRowBodyEditor
            editable={false}
            bodyPage={{ ...sampleBodyPage, hasContent: false, content: null }}
          />
        </JotaiProvider>
      </MantineProvider>,
    );
    expect(screen.getByText("No page content")).toBeTruthy();
    expect(collabMocks.acquireCollabSocket).not.toHaveBeenCalled();

    // 4. Populated read-only content (isolated from outer readOnlyEditorAtom!)
    rerender(
      <MantineProvider>
        <JotaiProvider store={outerStore}>
          <BaseRowBodyEditor
            editable={false}
            bodyPage={sampleBodyPage}
            publicContext={{ shareId: "shr_123" }}
          />
        </JotaiProvider>
      </MantineProvider>,
    );
    expect(screen.getByTestId("readonly-editor-body").textContent).toBe(
      "Existing row body notes",
    );
    expect(outerStore.get(readOnlyEditorAtom)).toBe(hostReadOnly);
    expect(collabMocks.acquireCollabSocket).not.toHaveBeenCalled();
  });

  it("exits StaticBodyEditor and mounts editable contenteditable='true' editor when shared collab-socket is already Connected without emitting a new 'status' event", async () => {
    // Simulate Inline /base host page (or sequential drawer open within 5s RELEASE_GRACE_MS):
    // shared HocuspocusProviderWebsocket is ALREADY at status='connected' so zero 'status' events fire!
    collabMocks.socketStatus = "connected";
    collabMocks.emitStatusEvent = false;
    collabMocks.emitSyncedEvent = false;
    collabMocks.providerIsSynced = true;
    collabMocks.localAlreadySynced = true;

    const queryClient = new QueryClient();
    const outerStore = createStore();
    outerStore.set(currentUserAtom, {
      user: {
        id: "user-1",
        name: "Alice Rivera",
        email: "alice@example.com",
        avatarUrl: "",
        settings: { preferences: {} },
      } as any,
      workspace: {
        id: "ws-1",
        name: "Acme",
        settings: {},
      } as any,
    });

    render(
      <MantineProvider>
        <QueryClientProvider client={queryClient}>
          <JotaiProvider store={outerStore}>
            <MemoryRouter initialEntries={["/s/eng/p/host-doc-hostslug12"]}>
              <BaseRowBodyEditor
                editable
                bodyPage={sampleBodyPage}
                basePageId="page-base-1"
                rowId="row-1"
              />
            </MemoryRouter>
          </JotaiProvider>
        </QueryClientProvider>
      </MantineProvider>,
    );

    const editableSurface = await screen.findByTestId("collab-editor-content");
    expect(editableSurface).toBeTruthy();
    expect(editableSurface.getAttribute("contenteditable")).toBe("true");
    expect(screen.queryByTestId("readonly-editor-body")).toBeNull();
  });
});
