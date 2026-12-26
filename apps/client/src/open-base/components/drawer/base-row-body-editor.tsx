import "@/features/editor/styles/index.css";
import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button, Group, Skeleton, Stack, Text } from "@mantine/core";
import { IconAlertTriangle } from "@tabler/icons-react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { IndexeddbPersistence } from "y-indexeddb";
import { WebSocketStatus } from "@hocuspocus/provider";
import {
  HocuspocusProviderWebsocketComponent,
  HocuspocusRoom,
  useHocuspocusEvent,
  useHocuspocusProvider,
} from "@hocuspocus/provider-react";
import {
  Editor,
  EditorContent,
  EditorProvider,
  useEditor,
  useEditorState,
} from "@tiptap/react";
import type { Editor as CoreEditor } from "@tiptap/core";
import { matchIntegrationLink, UniqueID } from "@docmost/editor-ext";
import {
  createStore,
  Provider as JotaiProvider,
  useAtom,
  useAtomValue,
  useSetAtom,
  type WritableAtom,
} from "jotai";
import { jwtDecode } from "jwt-decode";
import { useTranslation } from "react-i18next";
import { useCollabToken } from "@/features/auth/queries/auth-query";
import {
  acquireCollabSocket,
  getCollabSocket,
  releaseCollabSocket,
} from "@/features/editor/collab-socket";
import { useSeedCollabProviderState } from "@/features/editor/hooks/use-seed-collab-provider";
import {
  currentPageEditModeAtom,
  lightboxRequestAtom,
  pageEditorAtom,
  readOnlyEditorAtom,
  yjsConnectionStatusAtom,
  yjsSyncedAtom,
} from "@/features/editor/atoms/editor-atoms";
import { BasePasteMenu } from "@/features/editor/components/base-embed/base-paste-menu";
import { uploadAttachmentAction } from "@/features/editor/components/attachment/upload-attachment-action";
import { EditorBubbleMenu } from "@/features/editor/components/bubble-menu/bubble-menu";
import CalloutMenu from "@/features/editor/components/callout/callout-menu";
import ColumnsMenu from "@/features/editor/components/columns/columns-menu";
import LightboxView, {
  getLightboxClickRequest,
} from "@/features/editor/components/common/lightbox-view";
import DrawioMenu from "@/features/editor/components/drawio/drawio-menu";
import ExcalidrawMenu from "@/features/editor/components/excalidraw/excalidraw-menu-lazy";
import ImageMenu from "@/features/editor/components/image/image-menu";
import { uploadImageAction } from "@/features/editor/components/image/upload-image-action";
import { canPlaceIntegrationCard } from "@/features/editor/components/integration-link/integration-display";
import { IntegrationPasteMenu } from "@/features/editor/components/integration-link/integration-paste-menu";
import { createMentionAction } from "@/features/editor/components/link/internal-link-paste";
import { EditorLinkMenu } from "@/features/editor/components/link/link-menu";
import PdfMenu from "@/features/editor/components/pdf/pdf-menu";
import { uploadPdfAction } from "@/features/editor/components/pdf/upload-pdf-action";
import SubpagesMenu from "@/features/editor/components/subpages/subpages-menu";
import { TableHandlesLayer } from "@/features/editor/components/table/handle/table-handles-layer";
import TableMenu from "@/features/editor/components/table/table-menu";
import { TransclusionLookupProvider } from "@/features/editor/components/transclusion/transclusion-lookup-context";
import VideoMenu from "@/features/editor/components/video/video-menu";
import { uploadVideoAction } from "@/features/editor/components/video/upload-video-action";
import {
  collabExtensions,
  mainExtensions,
} from "@/features/editor/extensions/extensions";
import type { Integration } from "@/features/integration/types/integration.types";
import { searchSpotlight } from "@/features/search/constants";
import { currentUserAtom } from "@/features/user/atoms/current-user-atom";
import { PageEditMode } from "@/features/user/types/user.types";
import { platformModifierKey } from "@/lib";
import { INTERNAL_LINK_REGEX } from "@/lib/constants";
import { useOpenBaseRowBodyHasContentSync } from "../../types/open-base-row-bridge";
import type {
  BasePublicAccessContext,
  IBaseRowBodyPageSummary,
} from "../../types/open-base.types";

const writablePageEditorAtom = pageEditorAtom as unknown as WritableAtom<
  Editor | null,
  [Editor | null],
  void
>;
const writableReadOnlyEditorAtom =
  readOnlyEditorAtom as unknown as WritableAtom<
    Editor | null,
    [Editor | null],
    void
  >;

export interface BaseRowBodyEditorProps {
  bodyPage: IBaseRowBodyPageSummary | null;
  basePageId?: string;
  rowId?: string;
  editable: boolean;
  isLoading?: boolean;
  error?: Error | string | null;
  onRetry?: () => void;
  publicContext?: BasePublicAccessContext;
}

/**
 * Clean-room GNU AGPL-3.0 rich-text body editor for Open Base row detail drawers.
 * Wraps TipTap + Hocuspocus inside an isolated Jotai `<Provider store={drawerStore}>`
 * so opening a row drawer inside an Inline `/base` embed NEVER clobbers the host
 * document's `pageEditorAtom`, `titleEditorAtom`, `readOnlyEditorAtom`, `yjsSyncedAtom`,
 * or React Query `['pages', pageSlug]` cache.
 */
export function BaseRowBodyEditor({
  bodyPage,
  basePageId,
  rowId,
  editable,
  isLoading = false,
  error = null,
  onRetry,
  publicContext,
}: BaseRowBodyEditorProps) {
  const { t } = useTranslation();
  const outerCurrentUser = useAtomValue(currentUserAtom);
  const syncRowBodyHasContent = useOpenBaseRowBodyHasContentSync();

  const [drawerStore] = useState(() => {
    const store = createStore();
    if (outerCurrentUser !== null) {
      store.set(currentUserAtom, outerCurrentUser);
    }
    store.set(currentPageEditModeAtom, PageEditMode.Edit);
    return store;
  });

  useLayoutEffect(() => {
    if (
      outerCurrentUser !== null &&
      drawerStore.get(currentUserAtom) !== outerCurrentUser
    ) {
      drawerStore.set(currentUserAtom, outerCurrentUser);
    }
    drawerStore.set(currentPageEditModeAtom, PageEditMode.Edit);
  }, [drawerStore, outerCurrentUser]);

  if (isLoading) {
    return (
      <Stack
        gap="xs"
        py="xs"
        role="status"
        aria-busy="true"
        aria-label={t("Preparing page content...")}
      >
        <Text size="xs" c="dimmed">
          {t("Preparing page content...")}
        </Text>
        <Skeleton height={14} width="85%" radius="sm" />
        <Skeleton height={14} width="92%" radius="sm" />
        <Skeleton height={14} width="60%" radius="sm" />
      </Stack>
    );
  }

  if (error) {
    return (
      <Stack gap="xs" py="xs" role="alert">
        <Group gap={6}>
          <IconAlertTriangle
            size={16}
            color="var(--mantine-color-red-6)"
            aria-hidden="true"
          />
          <Text size="xs" fw={500}>
            {t("Failed to load page content")}
          </Text>
        </Group>
        {onRetry && (
          <div>
            <Button variant="default" size="compact-xs" onClick={onRetry}>
              {t("Try again")}
            </Button>
          </div>
        )}
      </Stack>
    );
  }

  if (!editable) {
    if (!bodyPage || !bodyPage.hasContent || !bodyPage.content) {
      return (
        <Text size="sm" c="dimmed" py="xs">
          {t("No page content")}
        </Text>
      );
    }

    return (
      <JotaiProvider store={drawerStore}>
        <TransclusionLookupProvider
          shareId={publicContext?.shareId}
          spaceSlug={publicContext?.spaceSlug}
        >
          <ScopedReadonlyBodyEditor
            bodyPage={bodyPage}
            isPublicView={Boolean(
              publicContext?.shareId || publicContext?.spaceSlug,
            )}
          />
        </TransclusionLookupProvider>
      </JotaiProvider>
    );
  }

  if (!bodyPage?.id) {
    return (
      <Stack
        gap="xs"
        py="xs"
        role="status"
        aria-busy="true"
        aria-label={t("Preparing page content...")}
      >
        <Text size="xs" c="dimmed">
          {t("Preparing page content...")}
        </Text>
      </Stack>
    );
  }

  const handleHasContentChange = (hasContent: boolean) => {
    syncRowBodyHasContent({
      basePageId,
      rowId,
      bodyPageId: bodyPage.id,
      hasContent,
    });
  };

  return (
    <JotaiProvider store={drawerStore}>
      <ScopedEditableBodyContainer
        key={bodyPage.id}
        bodyPage={bodyPage}
        onHasContentChange={handleHasContentChange}
      />
    </JotaiProvider>
  );
}

function ScopedEditableBodyContainer({
  bodyPage,
  onHasContentChange,
}: {
  bodyPage: IBaseRowBodyPageSummary;
  onHasContentChange: (hasContent: boolean) => void;
}) {
  const { t } = useTranslation();
  const { data: collabQuery, refetch: refetchCollabToken } = useCollabToken();
  const hasCollabToken = Boolean(collabQuery?.token);
  const socket = useMemo(
    () => (hasCollabToken ? getCollabSocket() : null),
    [hasCollabToken],
  );

  useEffect(() => {
    if (!hasCollabToken) return;
    acquireCollabSocket();
    return () => releaseCollabSocket();
  }, [hasCollabToken]);

  const handleAuthenticationFailed = () => {
    if (!collabQuery?.token) return;
    try {
      const payload = jwtDecode<{ exp?: number }>(collabQuery.token);
      const now = Date.now() / 1000;
      if (typeof payload.exp === "number" && now >= payload.exp) {
        void refetchCollabToken();
      }
    } catch {
      void refetchCollabToken();
    }
  };

  return (
    <TransclusionLookupProvider>
      {collabQuery?.token && socket ? (
        <HocuspocusProviderWebsocketComponent websocketProvider={socket}>
          <HocuspocusRoom
            name={`page.${bodyPage.id}`}
            token={collabQuery.token}
            flushDelay={500}
            onAuthenticationFailed={handleAuthenticationFailed}
          >
            <ScopedCollabBodyEditor
              bodyPage={bodyPage}
              onHasContentChange={onHasContentChange}
            />
          </HocuspocusRoom>
        </HocuspocusProviderWebsocketComponent>
      ) : (
        <StaticBodyEditor
          content={bodyPage.content}
          ariaLabel={t("Page content")}
        />
      )}
    </TransclusionLookupProvider>
  );
}

function handleRowBodyPaste(
  editor: CoreEditor,
  event: ClipboardEvent,
  bodyPageId: string,
  creatorId: string | undefined,
  queryClient: QueryClient,
): boolean {
  const clipboardText = event.clipboardData?.getData("text/plain") ?? "";
  const trimmedText = clipboardText.trim();
  const htmlData = event.clipboardData?.getData("text/html") ?? "";

  if (trimmedText) {
    const installed =
      queryClient.getQueryData<Integration[]>(["installed-integrations"]) ?? [];
    const unfurlHosts = Object.fromEntries(
      installed
        .filter((item) => item.unfurlHosts)
        .map((item) => [item.type, item.unfurlHosts]),
    );
    const integrationMatch = matchIntegrationLink(trimmedText, unfurlHosts);
    const isInstalledProvider =
      integrationMatch &&
      installed.some((item) => item.type === integrationMatch.provider);

    if (
      isInstalledProvider &&
      !/data-type="integration(Card|Mention)"/.test(htmlData) &&
      editor.state.selection.empty &&
      editor.state.selection.$from.parent.type.name === "paragraph" &&
      !editor.isActive("code")
    ) {
      const { $from } = editor.state.selection;
      if (canPlaceIntegrationCard(editor, $from.pos)) {
        event.preventDefault();
        editor
          .chain()
          .focus()
          .setIntegrationCard({
            url: trimmedText,
            provider: integrationMatch.provider,
          })
          .run();
        return true;
      }
    }
  }

  const pageLink = clipboardText.replace(/\?[^#]*/, "");
  if (INTERNAL_LINK_REGEX.test(pageLink)) {
    event.preventDefault();
    const url = pageLink.trim();
    const { from: pos, empty } = editor.state.selection;
    const match = INTERNAL_LINK_REGEX.exec(url);
    if (!empty || !match || match[2] !== window.location.host) {
      return false;
    }
    const anchorId = match[6] ? match[6].split("#")[0] : undefined;
    const urlWithoutAnchor = anchorId
      ? url.substring(0, url.indexOf("#"))
      : url;
    createMentionAction(
      urlWithoutAnchor,
      editor.view,
      pos,
      creatorId,
      anchorId,
    );
    return true;
  }

  const hasHtmlTable = Boolean(htmlData && /<table[\s>]/i.test(htmlData));
  if (event.clipboardData?.files?.length && !hasHtmlTable) {
    event.preventDefault();
    for (const file of event.clipboardData.files) {
      const pos = editor.state.selection.from;
      uploadImageAction(file, editor, pos, bodyPageId);
      uploadVideoAction(file, editor, pos, bodyPageId);
      uploadPdfAction(file, editor, pos, bodyPageId);
      uploadAttachmentAction(file, editor, pos, bodyPageId);
    }
    return true;
  }

  return false;
}

function handleRowBodyFileDrop(
  editor: CoreEditor,
  event: DragEvent,
  moved: boolean,
  bodyPageId: string,
): boolean {
  if (!moved && event.dataTransfer?.files?.length) {
    event.preventDefault();
    for (const file of event.dataTransfer.files) {
      const coordinates = editor.view.posAtCoords({
        left: event.clientX,
        top: event.clientY,
      });
      const targetPos = coordinates?.pos ?? -1;
      uploadImageAction(file, editor, targetPos, bodyPageId);
      uploadVideoAction(file, editor, targetPos, bodyPageId);
      uploadPdfAction(file, editor, targetPos, bodyPageId);
      uploadAttachmentAction(file, editor, targetPos, bodyPageId);
    }
    return true;
  }
  return false;
}

function ScopedCollabBodyEditor({
  bodyPage,
  onHasContentChange,
}: {
  bodyPage: IBaseRowBodyPageSummary;
  onHasContentChange: (hasContent: boolean) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const provider = useHocuspocusProvider();
  const editorRef = useRef<Editor | null>(null);
  const lastHasContentRef = useRef<boolean | null>(null);
  const onHasContentChangeRef = useRef(onHasContentChange);

  useLayoutEffect(() => {
    onHasContentChangeRef.current = onHasContentChange;
  }, [onHasContentChange]);

  const [currentUser] = useAtom(currentUserAtom);
  const setEditor = useSetAtom(writablePageEditorAtom);
  const [lightboxRequest, setLightboxRequest] = useAtom(lightboxRequestAtom);
  const [isLocalSynced, setIsLocalSynced] = useState(false);
  const [hasLocalSyncedOnce, setHasLocalSyncedOnce] = useState(false);
  const [isRemoteSynced, setIsRemoteSynced] = useState(() =>
    Boolean(provider.isSynced),
  );
  const [hasRemoteSyncedOnce, setHasRemoteSyncedOnce] = useState(() =>
    Boolean(provider.isSynced),
  );
  const [hasConnectedOnce, setHasConnectedOnce] = useState(
    () =>
      provider.configuration.websocketProvider?.status ===
      WebSocketStatus.Connected,
  );
  const [, setYjsConnectionStatus] = useAtom(yjsConnectionStatusAtom);
  const [, setYjsSynced] = useAtom(yjsSyncedAtom);

  useEffect(() => {
    let cancelled = false;
    const local = new IndexeddbPersistence(
      provider.configuration.name,
      provider.document,
    );
    const handleLocalSynced = () => {
      if (cancelled) return;
      setIsLocalSynced(true);
      setHasLocalSyncedOnce(true);
    };
    local.on("synced", handleLocalSynced);
    if ((local as { synced?: boolean }).synced) {
      void Promise.resolve().then(handleLocalSynced);
    }
    return () => {
      cancelled = true;
      void local.destroy();
    };
  }, [provider]);

  useHocuspocusEvent("synced", ({ state }) => {
    setIsRemoteSynced(state);
    if (state) {
      setHasRemoteSyncedOnce(true);
    }
  });
  useHocuspocusEvent("status", ({ status }) => {
    setYjsConnectionStatus(status);
    if (status === WebSocketStatus.Connected) {
      setHasConnectedOnce(true);
    }
  });
  useSeedCollabProviderState(provider, {
    onStatus: (status) => {
      setYjsConnectionStatus(status);
      if (status === WebSocketStatus.Connected) {
        setHasConnectedOnce(true);
      }
    },
    onSynced: (state) => {
      setIsRemoteSynced(state);
      if (state) {
        setHasRemoteSyncedOnce(true);
      }
    },
  });

  const activeUser = currentUser?.user ?? null;
  const activeUserId = activeUser?.id;

  const extensions = useMemo(() => {
    if (!activeUser) {
      return mainExtensions;
    }
    return [...mainExtensions, ...collabExtensions(provider, activeUser)];
  }, [provider, activeUser]);

  const editor = useEditor(
    {
      extensions,
      editable: true,
      textDirection: "auto",
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
      editorProps: {
        scrollThreshold: 60,
        scrollMargin: 60,
        attributes: {
          "aria-label": t("Page content"),
        },
        handleDOMEvents: {
          keydown: (_view, event) => {
            if (platformModifierKey(event) && event.code === "KeyS") {
              event.preventDefault();
              return true;
            }
            if (platformModifierKey(event) && event.code === "KeyK") {
              searchSpotlight.open();
              return true;
            }
            if (["ArrowUp", "ArrowDown", "Enter"].includes(event.key)) {
              const slashCommand = document.querySelector("#slash-command");
              if (slashCommand) {
                return true;
              }
            }
            if (
              [
                "ArrowUp",
                "ArrowDown",
                "ArrowLeft",
                "ArrowRight",
                "Enter",
              ].includes(event.key)
            ) {
              const emojiCommand = document.querySelector("#emoji-command");
              if (emojiCommand) {
                return true;
              }
            }
            return false;
          },
        },
        handlePaste: (_view, event) => {
          if (!editorRef.current) return false;
          return handleRowBodyPaste(
            editorRef.current,
            event,
            bodyPage.id,
            activeUserId,
            queryClient,
          );
        },
        handleDrop: (_view, event, _slice, moved) => {
          if (!editorRef.current) return false;
          return handleRowBodyFileDrop(
            editorRef.current,
            event,
            moved,
            bodyPage.id,
          );
        },
        handleDoubleClickOn: (_view, _pos, node) => {
          const request = getLightboxClickRequest(node);
          if (!request) return false;
          setLightboxRequest(request);
          return true;
        },
      },
      onCreate({ editor: createdEditor }) {
        if (createdEditor) {
          setEditor(createdEditor as unknown as Editor);
          (createdEditor.storage as unknown as Record<string, unknown>).pageId =
            bodyPage.id;
          editorRef.current = createdEditor;
        }
      },
      onUpdate({ editor: updatedEditor }) {
        const nextHasContent = !updatedEditor.isEmpty;
        if (lastHasContentRef.current !== nextHasContent) {
          lastHasContentRef.current = nextHasContent;
          onHasContentChangeRef.current(nextHasContent);
        }
      },
    },
    [bodyPage.id, extensions],
  );

  useLayoutEffect(() => {
    if (editor && !editor.isDestroyed) {
      setEditor(editor as unknown as Editor);
      editorRef.current = editor;
    }
  }, [editor, setEditor]);

  const editorIsEditable = useEditorState({
    editor,
    selector: (ctx) => ctx.editor?.isEditable ?? false,
  });

  const isSynced = isLocalSynced && isRemoteSynced;

  useEffect(() => {
    setYjsSynced(isSynced);
    return () => setYjsSynced(false);
  }, [isSynced, setYjsSynced]);

  const showStatic = !(
    hasConnectedOnce &&
    hasLocalSyncedOnce &&
    hasRemoteSyncedOnce
  );

  if (showStatic) {
    return (
      <StaticBodyEditor
        content={bodyPage.content}
        ariaLabel={t("Page content")}
      />
    );
  }

  return (
    <div
      className="editor-container"
      style={{ position: "relative", minHeight: 220 }}
    >
      <div>
        <EditorContent editor={editor} />

        {editor && editorIsEditable && (
          <div>
            <EditorLinkMenu editor={editor} />
            <EditorBubbleMenu editor={editor} templateMode />
            <TableMenu editor={editor} />
            <TableHandlesLayer editor={editor} />
            <ImageMenu editor={editor} />
            <VideoMenu editor={editor} />
            <PdfMenu editor={editor} />
            <CalloutMenu editor={editor} />
            <SubpagesMenu editor={editor} />
            <ExcalidrawMenu editor={editor} />
            <DrawioMenu editor={editor} />
            <ColumnsMenu editor={editor} />
            <IntegrationPasteMenu editor={editor} />
            <BasePasteMenu editor={editor} />
          </div>
        )}

        {editor && (
          <LightboxView
            editor={editor}
            open={Boolean(lightboxRequest)}
            src={lightboxRequest?.src ?? ""}
            type={lightboxRequest?.type ?? "image"}
            onClose={() => setLightboxRequest(null)}
          />
        )}
      </div>
      <div
        onClick={() => {
          if (editor && !editor.isDestroyed) {
            editor.commands.focus("end");
          }
        }}
        style={{ paddingBottom: 80 }}
      />
    </div>
  );
}

function ScopedReadonlyBodyEditor({
  bodyPage,
  isPublicView,
}: {
  bodyPage: IBaseRowBodyPageSummary;
  isPublicView: boolean;
}) {
  const { t } = useTranslation();
  const setReadOnlyEditor = useSetAtom(writableReadOnlyEditorAtom);
  const [lightboxRequest, setLightboxRequest] = useAtom(lightboxRequestAtom);
  const [contentEditor, setContentEditor] = useState<Editor | null>(null);

  const extensions = useMemo(() => {
    const filtered = (mainExtensions as Array<{ name: string }>).filter(
      (ext) => ext.name !== "uniqueID",
    );
    return [
      ...filtered,
      UniqueID.configure({
        types: ["heading", "paragraph"],
        updateDocument: false,
      }),
    ];
  }, []);

  return (
    <div className="editor-container" style={{ position: "relative" }}>
      <EditorProvider
        editable={false}
        immediatelyRender={true}
        textDirection="auto"
        extensions={extensions as any}
        content={bodyPage.content}
        editorProps={{
          attributes: {
            "aria-label": t("Page content"),
          },
          ...(isPublicView
            ? {
                handleClickOn: (_view, _pos, node) => {
                  const request = getLightboxClickRequest(node);
                  if (!request) return false;
                  setLightboxRequest(request);
                  return true;
                },
              }
            : {}),
        }}
        onCreate={({ editor }) => {
          if (editor) {
            (editor.storage as unknown as Record<string, unknown>).pageId =
              bodyPage.id;
            setReadOnlyEditor(editor as unknown as Editor);
            setContentEditor(editor);
          }
        }}
      />
      {isPublicView && contentEditor && (
        <LightboxView
          editor={contentEditor}
          open={Boolean(lightboxRequest)}
          src={lightboxRequest?.src ?? ""}
          type={lightboxRequest?.type ?? "image"}
          onClose={() => setLightboxRequest(null)}
        />
      )}
    </div>
  );
}

function StaticBodyEditor({
  content,
  ariaLabel,
}: {
  content: Record<string, unknown> | null;
  ariaLabel: string;
}) {
  return (
    <EditorProvider
      editable={false}
      immediatelyRender={true}
      textDirection="auto"
      extensions={mainExtensions}
      content={content ?? undefined}
      editorProps={{
        attributes: {
          "aria-label": ariaLabel,
        },
      }}
    />
  );
}
