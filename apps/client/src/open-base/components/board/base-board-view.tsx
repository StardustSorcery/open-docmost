import React, { useMemo, useState } from "react";
import {
  ActionIcon,
  Badge,
  Button,
  Group,
  Menu,
  Stack,
  Text,
  Tooltip,
} from "@mantine/core";
import { IconDots, IconFileText, IconPlus } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type {
  BaseCellPatchMap,
  IBasePageSummary,
  IBaseProperty,
  IBaseRelationRowSummary,
  IBaseRow,
  IBaseRowGroupSummary,
  IBaseUserSummary,
  MoveBaseRowInput,
} from "../../types/open-base.types";
import {
  BOARD_GROUPABLE_PROPERTY_TYPES,
  buildRowGroups,
  getOptionBadgeProps,
  getRowTitle,
} from "../base-utils";
import { BaseCellRenderer } from "../cells/base-cell-renderer";
import viewClasses from "../base-view.module.css";

export interface BaseBoardViewProps {
  allProperties: IBaseProperty[];
  visibleProperties: IBaseProperty[];
  primaryProperty: IBaseProperty | null;
  groupByPropertyId: string | null;
  rows: IBaseRow[];
  editable: boolean;
  members: IBaseUserSummary[];
  pages: IBasePageSummary[];
  relationTitles: Record<string, IBaseRelationRowSummary>;
  serverGroups?: IBaseRowGroupSummary[];
  onCreateRow: (cells?: BaseCellPatchMap) => Promise<unknown> | void;
  onMoveRow: (
    input: Omit<MoveBaseRowInput, "pageId">,
  ) => Promise<unknown> | void;
  onOpenRow: (rowId: string) => void;
  onCreateDefaultStatusProperty: () => Promise<unknown> | void;
}

export function BaseBoardView({
  allProperties,
  visibleProperties,
  primaryProperty,
  groupByPropertyId,
  rows,
  editable,
  members,
  pages,
  relationTitles,
  serverGroups,
  onCreateRow,
  onMoveRow,
  onOpenRow,
  onCreateDefaultStatusProperty,
}: BaseBoardViewProps) {
  const { t } = useTranslation();
  const [draggedRowId, setDraggedRowId] = useState<string | null>(null);
  const [dropBucketKey, setDropBucketKey] = useState<string | null>(null);

  const groupByProperty = useMemo(() => {
    if (groupByPropertyId) {
      const explicit = allProperties.find(
        (p) =>
          p.id === groupByPropertyId &&
          BOARD_GROUPABLE_PROPERTY_TYPES.includes(p.type),
      );
      if (explicit) return explicit;
    }
    return (
      allProperties.find((p) =>
        BOARD_GROUPABLE_PROPERTY_TYPES.includes(p.type),
      ) ?? null
    );
  }, [allProperties, groupByPropertyId]);

  if (!groupByProperty) {
    return (
      <div className={viewClasses.errorBox} style={{ marginTop: 12 }}>
        <Stack gap="xs" align="flex-start">
          <Text size="sm" fw={500}>
            {t("This board has no grouping property yet.")}
          </Text>
          <Text size="xs" c="dimmed">
            {t("Group this board by a select or status property.")}
          </Text>
          {editable && (
            <Button
              size="xs"
              variant="light"
              leftSection={<IconPlus size={14} aria-hidden="true" />}
              onClick={() => void onCreateDefaultStatusProperty()}
            >
              {t("Create a status property")}
            </Button>
          )}
        </Stack>
      </div>
    );
  }

  const buckets = buildRowGroups(
    rows,
    groupByProperty,
    members,
    serverGroups,
    true,
    t,
  );

  const cardProperties = visibleProperties.filter(
    (p) => !p.isPrimary && p.id !== groupByProperty.id,
  );

  return (
    <div className={viewClasses.boardScrollport}>
      {buckets.map((bucket) => {
        const badgeProps = getOptionBadgeProps(bucket.color);
        const isDropTarget = dropBucketKey === bucket.key;

        return (
          <section
            key={bucket.key}
            data-testid={`board-column-${bucket.key}`}
            data-drop-target={isDropTarget ? "true" : "false"}
            aria-label={bucket.label}
            className={viewClasses.boardColumn}
            onDragOver={(e) => {
              if (!editable || !draggedRowId) return;
              e.preventDefault();
              setDropBucketKey(bucket.key);
            }}
            onDragLeave={() => {
              if (dropBucketKey === bucket.key) {
                setDropBucketKey(null);
              }
            }}
            onDrop={(e) => {
              if (!editable || !draggedRowId) return;
              e.preventDefault();
              setDropBucketKey(null);
              void onMoveRow({
                rowId: draggedRowId,
                groupPatch: bucket.defaultCellPatch,
              });
              setDraggedRowId(null);
            }}
          >
            <div className={viewClasses.boardColumnHeader}>
              <Group gap={6} wrap="nowrap">
                <Badge
                  variant="light"
                  size="sm"
                  color={badgeProps.color}
                  style={badgeProps.style}
                >
                  {bucket.label}
                </Badge>
                <Badge variant="outline" color="gray" size="xs">
                  {bucket.totalCount}
                </Badge>
              </Group>

              {editable && (
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="xs"
                  aria-label={t("Add card to {{column}}", {
                    column: bucket.label,
                  })}
                  onClick={() => void onCreateRow(bucket.defaultCellPatch)}
                >
                  <IconPlus size={14} aria-hidden="true" />
                </ActionIcon>
              )}
            </div>

            <div className={viewClasses.boardCardsList}>
              {bucket.rows.map((row) => {
                const cardTitle = getRowTitle(
                  row,
                  primaryProperty,
                  t("Untitled"),
                );

                return (
                  <article
                    key={row.id}
                    className={viewClasses.boardCard}
                    draggable={editable}
                    onDragStart={(e) => {
                      if (!editable) return;
                      setDraggedRowId(row.id);
                      e.dataTransfer?.setData("text/plain", row.id);
                    }}
                    onDragEnd={() => {
                      setDraggedRowId(null);
                      setDropBucketKey(null);
                    }}
                  >
                    <div className={viewClasses.boardCardHeader}>
                      <button
                        type="button"
                        className={viewClasses.boardCardTitleButton}
                        aria-label={t("Open card {{title}}", {
                          title: cardTitle,
                        })}
                        onClick={() => onOpenRow(row.id)}
                      >
                        {cardTitle}
                      </button>

                      {row.bodyPage?.hasContent === true && (
                        <Tooltip
                          label={t("Has page content")}
                          withArrow
                          openDelay={200}
                        >
                          <span
                            className={viewClasses.boardCardBodyIndicator}
                            role="img"
                            aria-label={t("Has page content")}
                            data-testid={`card-body-indicator-${row.id}`}
                          >
                            <IconFileText size={14} aria-hidden="true" />
                          </span>
                        </Tooltip>
                      )}

                      {editable && buckets.length > 1 && (
                        <Menu position="bottom-end" withinPortal shadow="md">
                          <Menu.Target>
                            <ActionIcon
                              variant="subtle"
                              color="gray"
                              size="xs"
                              aria-label={t("Move card {{title}}", {
                                title: cardTitle,
                              })}
                            >
                              <IconDots size={14} aria-hidden="true" />
                            </ActionIcon>
                          </Menu.Target>
                          <Menu.Dropdown>
                            {buckets
                              .filter((b) => b.key !== bucket.key)
                              .map((targetBucket) => (
                                <Menu.Item
                                  key={targetBucket.key}
                                  onClick={() =>
                                    void onMoveRow({
                                      rowId: row.id,
                                      groupPatch: targetBucket.defaultCellPatch,
                                    })
                                  }
                                >
                                  {t("Move to {{column}}", {
                                    column: targetBucket.label,
                                  })}
                                </Menu.Item>
                              ))}
                          </Menu.Dropdown>
                        </Menu>
                      )}
                    </div>

                    {cardProperties.length > 0 && (
                      <div className={viewClasses.boardCardMetaList}>
                        {cardProperties.map((prop) => {
                          const hasVal =
                            prop.type === "formula"
                              ? row.computedCells?.[prop.id] !== null &&
                                row.computedCells?.[prop.id] !== undefined
                              : prop.type === "created_by" ||
                                  prop.type === "last_edited_by" ||
                                  prop.type === "created_time" ||
                                  prop.type === "last_edited_time"
                                ? true
                                : row.cells?.[prop.id] !== undefined &&
                                  row.cells?.[prop.id] !== null &&
                                  row.cells?.[prop.id] !== "";

                          if (!hasVal) return null;

                          return (
                            <div
                              key={prop.id}
                              className={viewClasses.boardCardMetaItem}
                            >
                              <Text size="xs" c="dimmed" truncate>
                                {prop.name}
                              </Text>
                              <div style={{ minWidth: 0 }}>
                                <BaseCellRenderer
                                  row={row}
                                  property={prop}
                                  primaryProperty={primaryProperty}
                                  editable={false}
                                  members={members}
                                  pages={pages}
                                  relationTitles={relationTitles}
                                  allRows={rows}
                                  onUpdateCell={() => undefined}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>

            {editable && (
              <Button
                variant="subtle"
                color="gray"
                size="xs"
                fullWidth
                justify="flex-start"
                leftSection={<IconPlus size={13} aria-hidden="true" />}
                onClick={() => void onCreateRow(bucket.defaultCellPatch)}
              >
                {t("New")}
              </Button>
            )}
          </section>
        );
      })}
    </div>
  );
}
