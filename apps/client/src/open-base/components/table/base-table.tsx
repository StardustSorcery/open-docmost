import React, { useMemo, useState } from "react";
import { ActionIcon, Button, Checkbox, Group, Text } from "@mantine/core";
import {
  IconArrowDown,
  IconArrowUp,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type {
  BaseCellPatchMap,
  BaseCellPatchValue,
  BasePresencePeer,
  BasePropertyType,
  BaseSelectOption,
  BaseSortDirection,
  BaseSortRule,
  IBasePageSummary,
  IBaseProperty,
  IBaseRelationRowSummary,
  IBaseRow,
  IBaseRowGroupSummary,
  IBaseUserSummary,
  MoveBaseRowInput,
  UpdateBasePropertyInput,
} from "../../types/open-base.types";
import { buildRowGroups, getRowTitle } from "../base-utils";
import { BaseCellRenderer } from "../cells/base-cell-renderer";
import { BaseAddPropertyHeader, BaseColumnHeader } from "./base-column-header";
import { BaseGroupSection } from "./base-group-section";
import classes from "./base-table.module.css";

const DEFAULT_PRIMARY_COL_WIDTH = 240;
const DEFAULT_COL_WIDTH = 180;

export interface BaseTableProps {
  baseTitle: string;
  currentBaseId: string;
  allProperties: IBaseProperty[];
  visibleProperties: IBaseProperty[];
  primaryProperty: IBaseProperty | null;
  rows: IBaseRow[];
  hasMore: boolean;
  isFetchingRows: boolean;
  sorts: BaseSortRule[];
  groupByProperty: IBaseProperty | null;
  collapsedGroupKeys: string[];
  columnWidths: Record<string, number>;
  wrapCells: boolean;
  editable: boolean;
  members: IBaseUserSummary[];
  pages: IBasePageSummary[];
  relationTitles: Record<string, IBaseRelationRowSummary>;
  serverGroups?: IBaseRowGroupSummary[];
  presencePeers: BasePresencePeer[];
  onUpdateCell: (
    rowId: string,
    propertyId: string,
    value: BaseCellPatchValue,
  ) => Promise<unknown> | void;
  onCreateOption: (
    property: IBaseProperty,
    optionName: string,
  ) => Promise<BaseSelectOption | null>;
  onCreateRow: (cells?: BaseCellPatchMap) => Promise<unknown> | void;
  onMoveRow: (
    input: Omit<MoveBaseRowInput, "pageId">,
  ) => Promise<unknown> | void;
  onDeleteRows: (rowIds: string[]) => Promise<unknown> | void;
  onLoadMore: () => Promise<unknown> | void;
  onOpenRow: (rowId: string) => void;
  onCreateProperty: (
    type: BasePropertyType,
    name?: string,
  ) => Promise<unknown> | void;
  onUpdateProperty: (
    input: Omit<UpdateBasePropertyInput, "pageId">,
  ) => Promise<unknown> | void;
  onDeleteProperty: (propertyId: string) => Promise<unknown> | void;
  onMoveColumn: (propertyId: string, direction: "left" | "right") => void;
  onHideColumn: (propertyId: string) => void;
  onSortColumn: (propertyId: string, direction: BaseSortDirection) => void;
  onCommitColumnWidth: (propertyId: string, width: number) => void;
  onToggleCollapseGroup: (groupKey: string) => void;
  onFocusCell: (rowId: string, propertyId: string) => void;
  onBlurCell: () => void;
}

export function BaseTable({
  baseTitle,
  currentBaseId,
  allProperties,
  visibleProperties,
  primaryProperty,
  rows,
  hasMore,
  isFetchingRows,
  sorts,
  groupByProperty,
  collapsedGroupKeys,
  columnWidths,
  wrapCells,
  editable,
  members,
  pages,
  relationTitles,
  serverGroups,
  presencePeers,
  onUpdateCell,
  onCreateOption,
  onCreateRow,
  onMoveRow,
  onDeleteRows,
  onLoadMore,
  onOpenRow,
  onCreateProperty,
  onUpdateProperty,
  onDeleteProperty,
  onMoveColumn,
  onHideColumn,
  onSortColumn,
  onCommitColumnWidth,
  onToggleCollapseGroup,
  onFocusCell,
  onBlurCell,
}: BaseTableProps) {
  const { t } = useTranslation();
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [liveWidths, setLiveWidths] = useState<Record<string, number>>({});
  const [draggedRowId, setDraggedRowId] = useState<string | null>(null);

  const validSelectedIds = useMemo(() => {
    const aliveIds = new Set(rows.map((r) => r.id));
    return Array.from(selectedRowIds).filter((id) => aliveIds.has(id));
  }, [rows, selectedRowIds]);

  const selectedSet = useMemo(
    () => new Set(validSelectedIds),
    [validSelectedIds],
  );

  const allSelected =
    rows.length > 0 && validSelectedIds.length === rows.length;
  const someSelected = validSelectedIds.length > 0 && !allSelected;

  const toggleSelectAll = () => {
    if (!editable) return;
    if (allSelected) {
      setSelectedRowIds(new Set());
    } else {
      setSelectedRowIds(new Set(rows.map((r) => r.id)));
    }
  };

  const toggleSelectRow = (rowId: string) => {
    if (!editable) return;
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) {
        next.delete(rowId);
      } else {
        next.add(rowId);
      }
      return next;
    });
  };

  const handleBatchDelete = async () => {
    if (!editable || validSelectedIds.length === 0) return;
    await onDeleteRows(validSelectedIds);
    setSelectedRowIds(new Set());
  };

  const getColWidth = (prop: IBaseProperty) =>
    liveWidths[prop.id] ??
    columnWidths[prop.id] ??
    (prop.isPrimary ? DEFAULT_PRIMARY_COL_WIDTH : DEFAULT_COL_WIDTH);

  const handleResizeColumn = (
    propertyId: string,
    width: number,
    commit: boolean,
  ) => {
    setLiveWidths((prev) => ({ ...prev, [propertyId]: width }));
    if (commit) {
      onCommitColumnWidth(propertyId, width);
    }
  };

  const primarySort = sorts[0] ?? null;

  const groupedBuckets = useMemo(() => {
    if (!groupByProperty) return null;
    return buildRowGroups(
      rows,
      groupByProperty,
      members,
      serverGroups,
      true,
      t,
    );
  }, [groupByProperty, rows, members, serverGroups, t]);

  const collapsedSet = useMemo(
    () => new Set(collapsedGroupKeys),
    [collapsedGroupKeys],
  );

  const totalColSpan = visibleProperties.length + (editable ? 2 : 0);

  const renderDataRow = (
    row: IBaseRow,
    indexInList: number,
    siblingRows: IBaseRow[],
  ) => {
    const isSelected = selectedSet.has(row.id);
    const rowTitle = getRowTitle(row, primaryProperty, t("Untitled"));

    return (
      <tr
        key={row.id}
        className={classes.tr}
        data-selected={isSelected ? "true" : "false"}
        draggable={editable}
        onDragStart={(e) => {
          if (!editable) return;
          setDraggedRowId(row.id);
          e.dataTransfer?.setData("text/plain", row.id);
        }}
        onDragOver={(e) => {
          if (editable && draggedRowId && draggedRowId !== row.id) {
            e.preventDefault();
          }
        }}
        onDrop={(e) => {
          if (!editable || !draggedRowId || draggedRowId === row.id) return;
          e.preventDefault();
          void onMoveRow({
            rowId: draggedRowId,
            beforeRowId: row.id,
          });
          setDraggedRowId(null);
        }}
      >
        {editable && (
          <td className={classes.gutterCell}>
            <div className={classes.gutterControls}>
              <Checkbox
                size="xs"
                aria-label={t("Select row {{title}}", { title: rowTitle })}
                checked={isSelected}
                onChange={() => toggleSelectRow(row.id)}
              />
              <ActionIcon
                variant="subtle"
                color="gray"
                size="xs"
                aria-label={t("Move row {{title}} up", { title: rowTitle })}
                disabled={indexInList === 0}
                onClick={() => {
                  const prevRow = siblingRows[indexInList - 1];
                  if (prevRow) {
                    void onMoveRow({
                      rowId: row.id,
                      beforeRowId: prevRow.id,
                    });
                  }
                }}
              >
                <IconArrowUp size={11} aria-hidden="true" />
              </ActionIcon>
              <ActionIcon
                variant="subtle"
                color="gray"
                size="xs"
                aria-label={t("Move row {{title}} down", { title: rowTitle })}
                disabled={indexInList >= siblingRows.length - 1}
                onClick={() => {
                  const nextRow = siblingRows[indexInList + 1];
                  if (nextRow) {
                    void onMoveRow({
                      rowId: row.id,
                      afterRowId: nextRow.id,
                    });
                  }
                }}
              >
                <IconArrowDown size={11} aria-hidden="true" />
              </ActionIcon>
            </div>
          </td>
        )}

        {visibleProperties.map((prop) => {
          const w = getColWidth(prop);
          const hasPresence = presencePeers.some(
            (peer) => peer.rowId === row.id && peer.propertyId === prop.id,
          );
          return (
            <td
              key={prop.id}
              className={classes.td}
              data-row-id={row.id}
              data-property-id={prop.id}
              data-has-presence={hasPresence ? "true" : undefined}
              style={{ width: w, minWidth: w, maxWidth: w }}
            >
              <BaseCellRenderer
                row={row}
                property={prop}
                primaryProperty={primaryProperty}
                editable={editable}
                wrapCells={wrapCells}
                rowTitle={rowTitle}
                members={members}
                pages={pages}
                relationTitles={relationTitles}
                allRows={rows}
                presencePeers={presencePeers}
                onUpdateCell={onUpdateCell}
                onCreateOption={onCreateOption}
                onOpenRow={onOpenRow}
                onFocusCell={onFocusCell}
                onBlurCell={onBlurCell}
              />
            </td>
          );
        })}

        {editable && <td className={classes.td} />}
      </tr>
    );
  };

  return (
    <div
      role="region"
      aria-label={baseTitle}
      tabIndex={0}
      className={classes.tableRegion}
    >
      {editable && validSelectedIds.length > 0 && (
        <div
          className={classes.batchBar}
          role="region"
          aria-label={t("Batch actions")}
        >
          <Text size="xs" fw={600}>
            {t("{{count}} selected", {
              count: validSelectedIds.length,
            }).replace("{{count}}", String(validSelectedIds.length))}
          </Text>
          <Group gap="xs">
            <Button
              variant="filled"
              color="red"
              size="compact-xs"
              aria-label={t("Delete selected rows")}
              leftSection={<IconTrash size={12} aria-hidden="true" />}
              onClick={() => void handleBatchDelete()}
            >
              {t("Delete")}
            </Button>
            <Button
              variant="subtle"
              color="gray"
              size="compact-xs"
              onClick={() => setSelectedRowIds(new Set())}
            >
              {t("Clear selection")}
            </Button>
          </Group>
        </div>
      )}

      <table className={classes.table}>
        <caption className={classes.srOnly}>{baseTitle}</caption>
        <thead className={classes.thead}>
          <tr>
            {editable && (
              <th scope="col" className={classes.gutterHeader}>
                <div
                  className={classes.headerInner}
                  style={{ justifyContent: "center" }}
                >
                  <Checkbox
                    size="xs"
                    aria-label={t("Select all loaded rows")}
                    checked={allSelected}
                    indeterminate={someSelected}
                    onChange={toggleSelectAll}
                  />
                </div>
              </th>
            )}

            {visibleProperties.map((prop, index) => (
              <BaseColumnHeader
                key={prop.id}
                property={prop}
                allProperties={allProperties}
                basePages={pages}
                currentBaseId={currentBaseId}
                width={getColWidth(prop)}
                sortDirection={
                  primarySort?.propertyId === prop.id
                    ? primarySort.direction
                    : undefined
                }
                canMoveLeft={index > 0}
                canMoveRight={index < visibleProperties.length - 1}
                editable={editable}
                onUpdateProperty={onUpdateProperty}
                onDeleteProperty={onDeleteProperty}
                onMoveColumn={onMoveColumn}
                onHideColumn={onHideColumn}
                onSortColumn={onSortColumn}
                onResizeColumn={handleResizeColumn}
              />
            ))}

            {editable && (
              <BaseAddPropertyHeader
                currentBaseId={currentBaseId}
                onCreateProperty={(type, name) => onCreateProperty(type, name)}
              />
            )}
          </tr>
        </thead>

        <tbody>
          {groupedBuckets ? (
            groupedBuckets.map((bucket) => {
              const isCollapsed = collapsedSet.has(bucket.key);
              return (
                <React.Fragment key={bucket.key}>
                  <BaseGroupSection
                    bucket={bucket}
                    colSpan={totalColSpan}
                    collapsed={isCollapsed}
                    editable={editable}
                    onToggleCollapse={onToggleCollapseGroup}
                    onCreateRowInGroup={(defaultCells) =>
                      void onCreateRow(defaultCells)
                    }
                  />
                  {!isCollapsed &&
                    bucket.rows.map((row, idx) =>
                      renderDataRow(row, idx, bucket.rows),
                    )}
                </React.Fragment>
              );
            })
          ) : rows.length > 0 ? (
            rows.map((row, idx) => renderDataRow(row, idx, rows))
          ) : (
            <tr>
              <td
                colSpan={totalColSpan}
                className={classes.footerRowCell}
                style={{ padding: "16px 12px" }}
              >
                <Text size="xs" c="dimmed">
                  {t("No rows yet")}
                </Text>
              </td>
            </tr>
          )}

          {editable && (
            <tr>
              <td colSpan={totalColSpan} className={classes.footerRowCell}>
                <button
                  type="button"
                  className={classes.newRowButton}
                  onClick={() => void onCreateRow()}
                >
                  <IconPlus size={14} aria-hidden="true" />
                  <span>{t("New row")}</span>
                </button>
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {hasMore && (
        <Group justify="center" py="xs">
          <Button
            variant="default"
            size="xs"
            loading={isFetchingRows}
            onClick={() => void onLoadMore()}
          >
            {t("Load more")}
          </Button>
        </Group>
      )}
    </div>
  );
}
