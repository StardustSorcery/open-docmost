import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button, Group, Stack, Text } from "@mantine/core";
import { IconAlertTriangle } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import {
  useInRouterContext,
  useLocation,
  useSearchParams,
} from "react-router-dom";
import {
  useOpenBaseController,
  type BaseCellPatchValue,
  type BaseFilterCondition,
  type BaseFilterConjunction,
  type BasePropertyType,
  type BaseSelectOption,
  type BaseSortDirection,
  type BaseSortRule,
  type BaseViewConfig,
  type BaseViewProps,
  type BaseViewType,
  type IBaseProperty,
  type StatusPropertyOptions,
} from "../types/open-base.types";
import { BaseTableSkeleton } from "./base-table-skeleton";
import {
  BOARD_GROUPABLE_PROPERTY_TYPES,
  createDefaultStatusOptions,
  generateClientChoiceId,
  getDefaultTypeOptionsForType,
  getOrderedProperties,
  getPropertyChoiceOptions,
  pickNextOptionColor,
} from "./base-utils";
import { BaseBoardView } from "./board/base-board-view";
import { BaseRowDetailDrawer } from "./drawer/base-row-detail-drawer";
import { BaseTable } from "./table/base-table";
import { BaseToolbar } from "./toolbar/base-toolbar";
import classes from "./base-view.module.css";

function RouterRowParamBridge({
  openRowId,
  hasInitialRowProp,
  suppressUrlSyncRef,
  onUrlRowIdChange,
}: {
  openRowId: string | null;
  hasInitialRowProp: boolean;
  suppressUrlSyncRef: React.MutableRefObject<boolean>;
  onUrlRowIdChange: (rowId: string | null) => void;
}) {
  const { pathname } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlRowId = searchParams.get("row");
  const initializedRef = useRef(false);
  const prevPathnameRef = useRef<string>(pathname);
  const prevOpenRowIdRef = useRef<string | null>(openRowId);
  const prevUrlRowIdRef = useRef<string | null>(urlRowId);

  useEffect(() => {
    if (suppressUrlSyncRef.current) {
      suppressUrlSyncRef.current = false;
      prevPathnameRef.current = pathname;
      prevOpenRowIdRef.current = openRowId;
      prevUrlRowIdRef.current = urlRowId;
      return;
    }

    if (pathname !== prevPathnameRef.current) {
      prevPathnameRef.current = pathname;
      prevOpenRowIdRef.current = openRowId;
      prevUrlRowIdRef.current = urlRowId;
      return;
    }

    if (!initializedRef.current) {
      initializedRef.current = true;
      if (hasInitialRowProp && openRowId && openRowId !== urlRowId) {
        prevOpenRowIdRef.current = openRowId;
        prevUrlRowIdRef.current = openRowId;
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.set("row", openRowId);
            return next;
          },
          { replace: true },
        );
      } else if (urlRowId && openRowId !== urlRowId) {
        prevOpenRowIdRef.current = urlRowId;
        prevUrlRowIdRef.current = urlRowId;
        onUrlRowIdChange(urlRowId);
      } else {
        prevOpenRowIdRef.current = openRowId;
        prevUrlRowIdRef.current = urlRowId;
      }
      return;
    }

    if (openRowId !== prevOpenRowIdRef.current) {
      prevOpenRowIdRef.current = openRowId;
      prevUrlRowIdRef.current = openRowId;
      if ((openRowId ?? null) !== (urlRowId ?? null)) {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            if (openRowId) {
              next.set("row", openRowId);
            } else {
              next.delete("row");
            }
            return next;
          },
          { replace: true },
        );
      }
      return;
    }

    if (urlRowId !== prevUrlRowIdRef.current) {
      prevUrlRowIdRef.current = urlRowId;
      prevOpenRowIdRef.current = urlRowId;
      onUrlRowIdChange(urlRowId);
    }
  }, [
    pathname,
    openRowId,
    urlRowId,
    hasInitialRowProp,
    suppressUrlSyncRef,
    onUrlRowIdChange,
    setSearchParams,
  ]);

  return null;
}

export function BaseView({
  pageId,
  editable,
  embedded = false,
  titleSlot,
  publicContext,
  initialViewId,
  initialRowId,
  controller: externalController,
}: BaseViewProps) {
  const { t } = useTranslation();
  const inRouter = useInRouterContext();
  const controller = useOpenBaseController(
    {
      pageId,
      editable,
      embedded,
      publicContext,
      initialViewId,
    },
    externalController,
  );

  const suppressRowUrlSyncRef = useRef(false);
  const [openRowId, setOpenRowId] = useState<string | null>(() => {
    if (initialRowId) return initialRowId;
    if (!embedded && typeof window !== "undefined") {
      return new URLSearchParams(window.location.search).get("row");
    }
    return null;
  });

  const base = controller.base;
  const isEditable =
    editable === false
      ? false
      : Boolean(editable ?? base?.permissions?.canEdit) &&
        (base?.permissions?.canEdit ?? true);

  const activeView = controller.activeView ?? base?.views?.[0] ?? null;
  const viewConfig = activeView?.config;

  const [collapsedOverrides, setCollapsedOverrides] = useState<
    Record<string, Record<string, boolean>>
  >({});

  const collapsedGroupKeys = useMemo(() => {
    const viewKey = activeView?.id ?? "__default__";
    const overrides = collapsedOverrides[viewKey] ?? {};
    const set = new Set(viewConfig?.collapsedGroupKeys ?? []);
    for (const [groupKey, isCollapsed] of Object.entries(overrides)) {
      if (isCollapsed) {
        set.add(groupKey);
      } else {
        set.delete(groupKey);
      }
    }
    return Array.from(set);
  }, [activeView?.id, viewConfig?.collapsedGroupKeys, collapsedOverrides]);

  const { orderedAll, visibleProperties, primaryProperty } = useMemo(
    () => getOrderedProperties(base?.properties ?? [], viewConfig),
    [base?.properties, viewConfig],
  );

  const patchActiveViewConfig = useCallback(
    (configPatch: Partial<BaseViewConfig>) => {
      if (!isEditable || !activeView) return;
      void controller.updateView({
        viewId: activeView.id,
        config: {
          ...activeView.config,
          ...configPatch,
        },
      });
    },
    [isEditable, activeView, controller],
  );

  const handleUpdateCell = useCallback(
    (rowId: string, propertyId: string, value: BaseCellPatchValue) => {
      if (!isEditable) return;
      return controller.updateRowCells(rowId, { [propertyId]: value });
    },
    [isEditable, controller],
  );

  const handleCreateChoiceOption = useCallback(
    async (
      property: IBaseProperty,
      optionName: string,
    ): Promise<BaseSelectOption | null> => {
      if (!isEditable) return null;
      const existing = getPropertyChoiceOptions(property);
      const newOpt: BaseSelectOption = {
        id: generateClientChoiceId(),
        name: optionName.trim(),
        color: pickNextOptionColor(existing.length),
      };
      const nextOptions = [...existing, newOpt];

      if (property.type === "status") {
        const prevStatus = property.typeOptions as StatusPropertyOptions | null;
        const groups = (prevStatus?.groups ?? []).map((g, idx) =>
          idx === 0 ? { ...g, optionIds: [...g.optionIds, newOpt.id] } : g,
        );
        await controller.updateProperty({
          propertyId: property.id,
          typeOptions: {
            options: nextOptions,
            groups,
            defaultOptionId: prevStatus?.defaultOptionId ?? newOpt.id,
          },
        });
      } else {
        await controller.updateProperty({
          propertyId: property.id,
          typeOptions: {
            options: nextOptions,
          },
        });
      }

      return newOpt;
    },
    [isEditable, controller],
  );

  const handleCreateView = useCallback(
    (type: BaseViewType) => {
      if (!isEditable || !base) return;
      const existingCount = base.views.filter((v) => v.type === type).length;
      const baseLabel = type === "board" ? t("Board") : t("Table");
      const name =
        existingCount === 0 ? baseLabel : `${baseLabel} ${existingCount + 1}`;
      const defaultGroupProp =
        type === "board"
          ? orderedAll.find((p) =>
              BOARD_GROUPABLE_PROPERTY_TYPES.includes(p.type),
            )
          : undefined;

      void controller
        .createView({
          name,
          type,
          config: defaultGroupProp
            ? { groupByPropertyId: defaultGroupProp.id }
            : {},
        })
        .then((res) => {
          if (res?.view?.id) {
            controller.setActiveViewId(res.view.id);
          }
        });
    },
    [isEditable, base, orderedAll, controller, t],
  );

  const handleChangeFilters = useCallback(
    (
      nextFilters: BaseFilterCondition[],
      nextConjunction: BaseFilterConjunction,
    ) => {
      patchActiveViewConfig({
        filters: nextFilters,
        filterConjunction: nextConjunction,
      });
    },
    [patchActiveViewConfig],
  );

  const handleChangeSorts = useCallback(
    (nextSorts: BaseSortRule[]) => {
      patchActiveViewConfig({ sorts: nextSorts });
    },
    [patchActiveViewConfig],
  );

  const handleSortSingleColumn = useCallback(
    (propertyId: string, direction: BaseSortDirection) => {
      const rest = controller.sorts.filter((s) => s.propertyId !== propertyId);
      patchActiveViewConfig({
        sorts: [{ propertyId, direction }, ...rest],
      });
    },
    [controller.sorts, patchActiveViewConfig],
  );

  const handleToggleColumnVisibility = useCallback(
    (propertyId: string, visible: boolean) => {
      const target = orderedAll.find((p) => p.id === propertyId);
      if (!target || target.isPrimary) return;
      const currentHidden = new Set(viewConfig?.hiddenPropertyIds ?? []);
      if (visible) {
        currentHidden.delete(propertyId);
      } else {
        currentHidden.add(propertyId);
      }
      patchActiveViewConfig({
        hiddenPropertyIds: Array.from(currentHidden),
      });
    },
    [orderedAll, viewConfig?.hiddenPropertyIds, patchActiveViewConfig],
  );

  const handleMoveColumnOrder = useCallback(
    (propertyId: string, direction: "up" | "down" | "left" | "right") => {
      if (!isEditable) return;
      const delta = direction === "up" || direction === "left" ? -1 : 1;
      const currentIds = orderedAll.map((p) => p.id);
      const index = currentIds.indexOf(propertyId);
      const targetIdx = index + delta;
      if (index < 0 || targetIdx < 0 || targetIdx >= currentIds.length) return;

      const neighborId = currentIds[targetIdx];
      const nextOrder = [...currentIds];
      const [moved] = nextOrder.splice(index, 1);
      nextOrder.splice(targetIdx, 0, moved);

      patchActiveViewConfig({ columnOrder: nextOrder });
      void controller.moveProperty({
        propertyId,
        ...(delta < 0
          ? { beforePropertyId: neighborId }
          : { afterPropertyId: neighborId }),
        viewId: activeView?.id,
      });
    },
    [isEditable, orderedAll, patchActiveViewConfig, controller, activeView?.id],
  );

  const handleToggleCollapseGroup = useCallback(
    (groupKey: string) => {
      const viewKey = activeView?.id ?? "__default__";
      const currentlyCollapsed = collapsedGroupKeys.includes(groupKey);
      const nextCollapsed = !currentlyCollapsed;
      const nextSet = new Set(collapsedGroupKeys);
      if (nextCollapsed) {
        nextSet.add(groupKey);
      } else {
        nextSet.delete(groupKey);
      }
      setCollapsedOverrides((prev) => ({
        ...prev,
        [viewKey]: {
          ...(prev[viewKey] ?? {}),
          [groupKey]: nextCollapsed,
        },
      }));
      if (isEditable && activeView) {
        patchActiveViewConfig({
          collapsedGroupKeys: Array.from(nextSet),
        });
      }
    },
    [activeView, collapsedGroupKeys, isEditable, patchActiveViewConfig],
  );

  const handleCreateProperty = useCallback(
    (type: BasePropertyType, name?: string) => {
      if (!isEditable || !base) return;
      const typeOptions = getDefaultTypeOptionsForType(
        type,
        undefined,
        base.page.id,
      );
      return controller.createProperty({
        name,
        type,
        typeOptions,
      });
    },
    [isEditable, base, controller],
  );

  const handleCreateDefaultStatusProperty = useCallback(async () => {
    if (!isEditable) return;
    const res = await controller.createProperty({
      name: t("Status"),
      type: "status",
      typeOptions: createDefaultStatusOptions(),
    });
    if (res?.property?.id && activeView) {
      patchActiveViewConfig({ groupByPropertyId: res.property.id });
    }
  }, [isEditable, controller, activeView, patchActiveViewConfig, t]);

  if (controller.isLoadingBase && !base) {
    return (
      <div className={classes.root} data-embedded={embedded ? "true" : "false"}>
        {!embedded && titleSlot && (
          <div className={classes.headerArea}>{titleSlot}</div>
        )}
        <BaseTableSkeleton
          rows={embedded ? 1 : 4}
          columns={3}
          embedded={embedded}
        />
      </div>
    );
  }

  if (controller.isBaseError || !base) {
    return (
      <div className={classes.root} data-embedded={embedded ? "true" : "false"}>
        {!embedded && titleSlot && (
          <div className={classes.headerArea}>{titleSlot}</div>
        )}
        <div className={classes.errorBox} role="alert">
          <Stack gap="xs" align="flex-start">
            <Group gap="xs">
              <IconAlertTriangle
                size={18}
                color="var(--mantine-color-red-6)"
                aria-hidden="true"
              />
              <Text fw={600} size="sm">
                {t("Failed to load base")}
              </Text>
            </Group>
            {controller.baseError?.message && (
              <Text size="xs" c="dimmed">
                {controller.baseError.message}
              </Text>
            )}
            <Button
              variant="default"
              size="xs"
              onClick={() => void controller.refetchAll()}
            >
              {t("Try again")}
            </Button>
          </Stack>
        </div>
      </div>
    );
  }

  const effectiveGroupById =
    controller.groupByPropertyId ?? viewConfig?.groupByPropertyId ?? null;
  const groupByProperty =
    orderedAll.find((p) => p.id === effectiveGroupById) ?? null;

  const activeRow = openRowId
    ? (controller.rows.find((r) => r.id === openRowId) ?? null)
    : null;

  const baseTitle = base.page.title?.trim() || t("Untitled base");

  return (
    <div className={classes.root} data-embedded={embedded ? "true" : "false"}>
      {!embedded && inRouter && (
        <RouterRowParamBridge
          openRowId={openRowId}
          hasInitialRowProp={Boolean(initialRowId)}
          suppressUrlSyncRef={suppressRowUrlSyncRef}
          onUrlRowIdChange={setOpenRowId}
        />
      )}

      {titleSlot && <div className={classes.headerArea}>{titleSlot}</div>}

      <BaseToolbar
        views={base.views}
        activeView={activeView}
        orderedProperties={orderedAll}
        members={base.members}
        pages={base.pages}
        filters={controller.filters}
        filterConjunction={controller.filterConjunction}
        sorts={controller.sorts}
        groupByPropertyId={effectiveGroupById}
        hiddenPropertyIds={viewConfig?.hiddenPropertyIds ?? []}
        wrapCells={Boolean(viewConfig?.wrapCells)}
        search={controller.search}
        editable={isEditable}
        onSelectView={(viewId) => controller.setActiveViewId(viewId)}
        onCreateView={handleCreateView}
        onRenameView={(viewId, name) => {
          if (!isEditable) return;
          void controller.updateView({ viewId, name });
        }}
        onDeleteView={(viewId) => {
          if (!isEditable || base.views.length <= 1) return;
          void controller.deleteView(viewId);
        }}
        onToggleWrapCells={(wrap) => patchActiveViewConfig({ wrapCells: wrap })}
        onChangeFilters={handleChangeFilters}
        onChangeSorts={handleChangeSorts}
        onToggleColumnVisibility={handleToggleColumnVisibility}
        onShowAllColumns={() =>
          patchActiveViewConfig({ hiddenPropertyIds: [] })
        }
        onHideAllColumns={() =>
          patchActiveViewConfig({
            hiddenPropertyIds: orderedAll
              .filter((p) => !p.isPrimary)
              .map((p) => p.id),
          })
        }
        onMoveColumnOrder={(propId, dir) => handleMoveColumnOrder(propId, dir)}
        onChangeGroupBy={(propId) =>
          patchActiveViewConfig({ groupByPropertyId: propId })
        }
        onSearchChange={(s) => controller.setSearch(s)}
        onExportCsv={() =>
          void controller.exportCsv({
            viewId: activeView?.id,
            filters: controller.filters,
            filterConjunction: controller.filterConjunction,
            sorts: controller.sorts,
            search: controller.search || undefined,
            visiblePropertyIds: visibleProperties.map((p) => p.id),
          })
        }
        onCreateRow={() => {
          if (!isEditable) return;
          void controller.createRow();
        }}
      />

      <div className={classes.contentArea}>
        {activeView?.type === "board" ? (
          <BaseBoardView
            allProperties={orderedAll}
            visibleProperties={visibleProperties}
            primaryProperty={primaryProperty}
            groupByPropertyId={effectiveGroupById}
            rows={controller.rows}
            editable={isEditable}
            members={base.members}
            pages={base.pages}
            relationTitles={controller.relationTitles}
            serverGroups={controller.groups}
            onCreateRow={(cells) => controller.createRow({ cells })}
            onMoveRow={(input) => controller.moveRow(input)}
            onOpenRow={(rowId) => setOpenRowId(rowId)}
            onCreateDefaultStatusProperty={handleCreateDefaultStatusProperty}
          />
        ) : (
          <BaseTable
            baseTitle={baseTitle}
            currentBaseId={base.page.id}
            allProperties={orderedAll}
            visibleProperties={visibleProperties}
            primaryProperty={primaryProperty}
            rows={controller.rows}
            hasMore={controller.hasMore}
            isFetchingRows={controller.isFetchingRows}
            sorts={controller.sorts}
            groupByProperty={groupByProperty}
            collapsedGroupKeys={collapsedGroupKeys}
            columnWidths={viewConfig?.columnWidths ?? {}}
            wrapCells={Boolean(viewConfig?.wrapCells)}
            editable={isEditable}
            members={base.members}
            pages={base.pages}
            relationTitles={controller.relationTitles}
            serverGroups={controller.groups}
            presencePeers={controller.presencePeers}
            onUpdateCell={handleUpdateCell}
            onCreateOption={handleCreateChoiceOption}
            onCreateRow={(cells) =>
              controller.createRow(cells ? { cells } : undefined)
            }
            onMoveRow={(input) => controller.moveRow(input)}
            onDeleteRows={(rowIds) => controller.deleteRows(rowIds)}
            onLoadMore={() => controller.loadMoreRows()}
            onOpenRow={(rowId) => setOpenRowId(rowId)}
            onCreateProperty={handleCreateProperty}
            onUpdateProperty={(input) => controller.updateProperty(input)}
            onDeleteProperty={(propertyId) =>
              controller.deleteProperty(propertyId)
            }
            onMoveColumn={(propId, dir) => handleMoveColumnOrder(propId, dir)}
            onHideColumn={(propId) =>
              handleToggleColumnVisibility(propId, false)
            }
            onSortColumn={handleSortSingleColumn}
            onCommitColumnWidth={(propId, width) =>
              patchActiveViewConfig({
                columnWidths: {
                  ...(viewConfig?.columnWidths ?? {}),
                  [propId]: width,
                },
              })
            }
            onToggleCollapseGroup={handleToggleCollapseGroup}
            onFocusCell={(rowId, propId) =>
              controller.broadcastPresence(rowId, propId)
            }
            onBlurCell={() => controller.broadcastPresence(null, null)}
          />
        )}
      </div>

      <BaseRowDetailDrawer
        row={activeRow}
        opened={Boolean(activeRow)}
        spaceSlug={base.page.spaceSlug}
        publicContext={publicContext}
        orderedProperties={orderedAll}
        primaryProperty={primaryProperty}
        editable={isEditable}
        members={base.members}
        pages={base.pages}
        relationTitles={controller.relationTitles}
        allRows={controller.rows}
        presencePeers={controller.presencePeers}
        onClose={() => setOpenRowId(null)}
        onBeforeNavigateFullPage={() => {
          suppressRowUrlSyncRef.current = true;
          setOpenRowId(null);
        }}
        onUpdateCell={handleUpdateCell}
        onCreateOption={handleCreateChoiceOption}
        onDeleteRow={async (rowId) => {
          if (!isEditable) return;
          await controller.deleteRows([rowId]);
          setOpenRowId(null);
        }}
        onFocusCell={(rowId, propId) =>
          controller.broadcastPresence(rowId, propId)
        }
        onBlurCell={() => controller.broadcastPresence(null, null)}
        ensureRowBodyPage={controller.ensureRowBodyPage}
        getRowBodyPageContent={controller.getRowBodyPageContent}
      />
    </div>
  );
}
