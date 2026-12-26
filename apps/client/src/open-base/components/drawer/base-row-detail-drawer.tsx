import React, {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Button,
  Divider,
  Drawer,
  Group,
  Skeleton,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import {
  IconAlertTriangle,
  IconArrowsMaximize,
  IconTrash,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useInRouterContext, useNavigate } from "react-router-dom";
import {
  buildPageUrl,
  buildPublicSpaceUrl,
  buildSharedPageUrl,
} from "@/features/page/page.utils";
import type {
  BaseCellPatchValue,
  BasePresencePeer,
  BasePublicAccessContext,
  BaseSelectOption,
  IBasePageSummary,
  IBaseProperty,
  IBaseRelationRowSummary,
  IBaseRow,
  IBaseRowBodyPageSummary,
  IBaseRowEnsurePageResponse,
  IBaseRowPageContentResponse,
  IBaseUserSummary,
} from "../../types/open-base.types";
import { getRowTitle, isImeComposing, PROPERTY_TYPE_META } from "../base-utils";
import { BaseCellRenderer } from "../cells/base-cell-renderer";
import viewClasses from "../base-view.module.css";

const LazyBaseRowBodyEditor = lazy(() =>
  import("./base-row-body-editor").then((mod) => ({
    default: mod.BaseRowBodyEditor,
  })),
);

export interface BaseRowDetailDrawerProps {
  row: IBaseRow | null;
  opened: boolean;
  spaceSlug?: string;
  publicContext?: BasePublicAccessContext;
  orderedProperties: IBaseProperty[];
  primaryProperty: IBaseProperty | null;
  editable: boolean;
  members: IBaseUserSummary[];
  pages: IBasePageSummary[];
  relationTitles: Record<string, IBaseRelationRowSummary>;
  allRows: IBaseRow[];
  presencePeers: BasePresencePeer[];
  onClose: () => void;
  onBeforeNavigateFullPage?: () => void;
  onUpdateCell: (
    rowId: string,
    propertyId: string,
    value: BaseCellPatchValue,
  ) => Promise<unknown> | void;
  onCreateOption: (
    property: IBaseProperty,
    optionName: string,
  ) => Promise<BaseSelectOption | null>;
  onDeleteRow: (rowId: string) => Promise<unknown> | void;
  onFocusCell: (rowId: string, propertyId: string) => void;
  onBlurCell: () => void;
  ensureRowBodyPage?: (rowId: string) => Promise<IBaseRowEnsurePageResponse>;
  getRowBodyPageContent?: (
    rowId: string,
  ) => Promise<IBaseRowPageContentResponse>;
}

interface RowBodyLoadState {
  requestKey: string | null;
  page: IBaseRowBodyPageSummary | null;
  error: Error | null;
}

function RouterNavigateBridge({
  navigateRef,
}: {
  navigateRef: React.MutableRefObject<((to: string) => void) | null>;
}) {
  const navigate = useNavigate();
  useEffect(() => {
    navigateRef.current = navigate;
    return () => {
      navigateRef.current = null;
    };
  }, [navigate, navigateRef]);
  return null;
}

export function BaseRowDetailDrawer({
  row,
  opened,
  spaceSlug,
  publicContext,
  orderedProperties,
  primaryProperty,
  editable,
  members,
  pages,
  relationTitles,
  allRows,
  presencePeers,
  onClose,
  onBeforeNavigateFullPage,
  onUpdateCell,
  onCreateOption,
  onDeleteRow,
  onFocusCell,
  onBlurCell,
  ensureRowBodyPage,
  getRowBodyPageContent,
}: BaseRowDetailDrawerProps) {
  const { t } = useTranslation();
  const inRouter = useInRouterContext();
  const navigateRef = useRef<((to: string) => void) | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [bodyState, setBodyState] = useState<RowBodyLoadState>({
    requestKey: null,
    page: null,
    error: null,
  });

  const ensureRowBodyPageRef = useRef(ensureRowBodyPage);
  const getRowBodyPageContentRef = useRef(getRowBodyPageContent);

  useLayoutEffect(() => {
    ensureRowBodyPageRef.current = ensureRowBodyPage;
    getRowBodyPageContentRef.current = getRowBodyPageContent;
  }, [ensureRowBodyPage, getRowBodyPageContent]);

  const hasEnsureRowBodyPage = Boolean(ensureRowBodyPage);
  const hasGetRowBodyPageContent = Boolean(getRowBodyPageContent);

  const activeRowId = opened && row ? row.id : null;
  const hasLinkedBodyIndicator = Boolean(row?.bodyPage?.id);
  const needsAsyncBodyFetch = Boolean(
    activeRowId &&
    (editable
      ? hasEnsureRowBodyPage
      : Boolean(hasLinkedBodyIndicator && hasGetRowBodyPageContent)),
  );
  const activeRequestKey =
    activeRowId && needsAsyncBodyFetch
      ? editable
        ? `${activeRowId}::edit::${retryNonce}`
        : `${activeRowId}::ro::${hasLinkedBodyIndicator ? "1" : "0"}::${retryNonce}`
      : null;

  useEffect(() => {
    if (!activeRowId || !activeRequestKey) {
      return;
    }

    let cancelled = false;

    if (editable) {
      const ensureFn = ensureRowBodyPageRef.current;
      if (!ensureFn) {
        return;
      }
      void ensureFn(activeRowId)
        .then((res) => {
          if (cancelled) return;
          setBodyState({
            requestKey: activeRequestKey,
            page: res.page,
            error: null,
          });
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setBodyState({
            requestKey: activeRequestKey,
            page: null,
            error:
              err instanceof Error
                ? err
                : new Error("Failed to ensure row page"),
          });
        });
    } else {
      // Read-only mode: strictly zero DB writes (never call ensureRowBodyPage).
      const getContentFn = getRowBodyPageContentRef.current;
      if (!getContentFn) {
        return;
      }
      void getContentFn(activeRowId)
        .then((res) => {
          if (cancelled) return;
          setBodyState({
            requestKey: activeRequestKey,
            page: res.page,
            error: null,
          });
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setBodyState({
            requestKey: activeRequestKey,
            page: null,
            error:
              err instanceof Error
                ? err
                : new Error("Failed to load row page content"),
          });
        });
    }

    return () => {
      cancelled = true;
    };
  }, [activeRowId, activeRequestKey, editable]);

  const rawPrimary =
    row &&
    primaryProperty &&
    typeof row.cells?.[primaryProperty.id] === "string"
      ? (row.cells[primaryProperty.id] as string)
      : "";
  const [draftTitleOverride, setDraftTitleOverride] = useState<{
    rowId: string;
    value: string;
  } | null>(null);

  const draftTitle =
    row && draftTitleOverride?.rowId === row.id
      ? draftTitleOverride.value
      : rawPrimary;

  const commitTitle = () => {
    if (!editable || !row || !primaryProperty) return;
    const currentVal = draftTitle;
    setDraftTitleOverride(null);
    const nextPatch: BaseCellPatchValue =
      currentVal.trim().length === 0 ? null : currentVal;
    const prevPatch: BaseCellPatchValue =
      rawPrimary.trim().length === 0 ? null : rawPrimary;
    if (nextPatch !== prevPatch) {
      void onUpdateCell(row.id, primaryProperty.id, nextPatch);
    }
  };

  const nonPrimaryProperties = orderedProperties.filter((p) => !p.isPrimary);

  const fallbackStaticBodyPage: IBaseRowBodyPageSummary | null =
    editable && !ensureRowBodyPage && row?.bodyPage
      ? {
          id: row.bodyPage.id,
          slugId: row.bodyPage.slugId,
          title: null,
          icon: null,
          spaceId: "",
          spaceSlug,
          hasContent: row.bodyPage.hasContent,
          content: null,
          canOpenFullPage: true,
        }
      : null;

  const currentBodyPage = activeRequestKey
    ? bodyState.requestKey === activeRequestKey
      ? bodyState.page
      : null
    : fallbackStaticBodyPage;
  const isBodyLoading = Boolean(
    activeRequestKey && bodyState.requestKey !== activeRequestKey,
  );
  const bodyError =
    activeRequestKey && bodyState.requestKey === activeRequestKey
      ? bodyState.error
      : null;

  const readySlugId =
    currentBodyPage?.slugId ?? row?.bodyPage?.slugId ?? undefined;
  const effectiveSpaceSlug = currentBodyPage?.spaceSlug ?? spaceSlug;
  const canOpenFullPage = editable
    ? true
    : Boolean(readySlugId) &&
      !isBodyLoading &&
      currentBodyPage?.canOpenFullPage !== false &&
      (getRowBodyPageContent ? currentBodyPage !== null : true);

  const handleOpenAsFullPage = () => {
    if (!row || !readySlugId) return;
    const effectiveTitle =
      draftTitle.trim() ||
      currentBodyPage?.title?.trim() ||
      getRowTitle(row, primaryProperty, "untitled");

    let targetUrl: string;
    if (!editable && publicContext?.shareId) {
      targetUrl = buildSharedPageUrl({
        shareId: publicContext.shareId,
        pageSlugId: readySlugId,
        pageTitle: effectiveTitle,
      });
    } else if (!editable && publicContext?.spaceSlug) {
      targetUrl = buildPublicSpaceUrl({
        spaceSlug: publicContext.spaceSlug,
        pageSlugId: readySlugId,
        pageTitle: effectiveTitle,
      });
    } else {
      targetUrl = buildPageUrl(
        effectiveSpaceSlug as string,
        readySlugId,
        effectiveTitle,
      );
    }

    if (onBeforeNavigateFullPage) {
      onBeforeNavigateFullPage();
    } else {
      onClose();
    }
    if (navigateRef.current) {
      navigateRef.current(targetUrl);
    } else if (typeof window !== "undefined") {
      window.location.assign(targetUrl);
    }
  };

  return (
    <>
      {inRouter && <RouterNavigateBridge navigateRef={navigateRef} />}
      <Drawer
        opened={opened && Boolean(row)}
        onClose={onClose}
        position="right"
        size="xl"
        title={t("Record details")}
        withinPortal
      >
        {row && (
          <Stack gap="md">
            {(canOpenFullPage || editable) && (
              <Group justify="space-between" gap="xs" wrap="wrap">
                {canOpenFullPage ? (
                  <Button
                    variant="light"
                    color="gray"
                    size="xs"
                    disabled={!readySlugId}
                    leftSection={
                      <IconArrowsMaximize size={14} aria-hidden="true" />
                    }
                    onClick={handleOpenAsFullPage}
                  >
                    {t("Open as full page")}
                  </Button>
                ) : (
                  <span />
                )}

                {editable && (
                  <Button
                    variant="light"
                    color="red"
                    size="xs"
                    leftSection={<IconTrash size={14} aria-hidden="true" />}
                    onClick={() => void onDeleteRow(row.id)}
                  >
                    {t("Delete row")}
                  </Button>
                )}
              </Group>
            )}

            {editable && primaryProperty ? (
              <TextInput
                size="md"
                aria-label={t("Record title")}
                placeholder={t("Untitled")}
                value={draftTitle}
                onFocus={() => onFocusCell(row.id, primaryProperty.id)}
                onChange={(e) =>
                  setDraftTitleOverride({
                    rowId: row.id,
                    value: e.currentTarget.value,
                  })
                }
                onBlur={() => {
                  onBlurCell();
                  commitTitle();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (isImeComposing(e)) return;
                    commitTitle();
                  }
                }}
                styles={{
                  input: {
                    fontWeight: 600,
                    fontSize: 18,
                  },
                }}
              />
            ) : (
              <Text size="lg" fw={700}>
                {getRowTitle(row, primaryProperty, t("Untitled"))}
              </Text>
            )}

            <Divider />

            <div>
              {nonPrimaryProperties.map((prop) => {
                const meta =
                  PROPERTY_TYPE_META[prop.type] ?? PROPERTY_TYPE_META.text;
                const IconComp = meta.icon;
                return (
                  <div key={prop.id} className={viewClasses.drawerFieldRow}>
                    <div className={viewClasses.drawerFieldLabel}>
                      <IconComp size={15} aria-hidden="true" />
                      <Text size="xs" fw={500} truncate>
                        {prop.name}
                      </Text>
                    </div>
                    <div>
                      <BaseCellRenderer
                        row={row}
                        property={prop}
                        primaryProperty={primaryProperty}
                        editable={editable}
                        inDrawer
                        wrapCells
                        members={members}
                        pages={pages}
                        relationTitles={relationTitles}
                        allRows={allRows}
                        presencePeers={presencePeers}
                        onUpdateCell={onUpdateCell}
                        onCreateOption={onCreateOption}
                        onFocusCell={onFocusCell}
                        onBlurCell={onBlurCell}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <Divider />

            <section aria-labelledby={`base-row-body-heading-${row.id}`}>
              <Text
                component="h3"
                id={`base-row-body-heading-${row.id}`}
                size="xs"
                fw={600}
                c="dimmed"
                mb="xs"
                style={{ margin: 0, marginBottom: 8 }}
              >
                {t("Row body")}
              </Text>

              {isBodyLoading ? (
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
              ) : bodyError ? (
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
                  <div>
                    <Button
                      variant="default"
                      size="compact-xs"
                      onClick={() => setRetryNonce((n) => n + 1)}
                    >
                      {t("Try again")}
                    </Button>
                  </div>
                </Stack>
              ) : !editable &&
                (!currentBodyPage ||
                  !currentBodyPage.hasContent ||
                  !currentBodyPage.content) ? (
                <Text size="sm" c="dimmed" py="xs">
                  {t("No page content")}
                </Text>
              ) : (
                <Suspense
                  fallback={
                    <Text size="xs" c="dimmed" role="status">
                      {t("Preparing page content...")}
                    </Text>
                  }
                >
                  <LazyBaseRowBodyEditor
                    bodyPage={currentBodyPage}
                    basePageId={row.pageId}
                    rowId={row.id}
                    editable={editable}
                    isLoading={false}
                    error={null}
                    onRetry={() => setRetryNonce((n) => n + 1)}
                    publicContext={publicContext}
                  />
                </Suspense>
              )}
            </section>
          </Stack>
        )}
      </Drawer>
    </>
  );
}
