import React, { useState } from "react";
import {
  Button,
  Divider,
  Drawer,
  Group,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type {
  BaseCellPatchValue,
  BasePresencePeer,
  BaseSelectOption,
  IBasePageSummary,
  IBaseProperty,
  IBaseRelationRowSummary,
  IBaseRow,
  IBaseUserSummary,
} from "../../types/open-base.types";
import { getRowTitle, PROPERTY_TYPE_META } from "../base-utils";
import { BaseCellRenderer } from "../cells/base-cell-renderer";
import viewClasses from "../base-view.module.css";

export interface BaseRowDetailDrawerProps {
  row: IBaseRow | null;
  opened: boolean;
  orderedProperties: IBaseProperty[];
  primaryProperty: IBaseProperty | null;
  editable: boolean;
  members: IBaseUserSummary[];
  pages: IBasePageSummary[];
  relationTitles: Record<string, IBaseRelationRowSummary>;
  allRows: IBaseRow[];
  presencePeers: BasePresencePeer[];
  onClose: () => void;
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
}

export function BaseRowDetailDrawer({
  row,
  opened,
  orderedProperties,
  primaryProperty,
  editable,
  members,
  pages,
  relationTitles,
  allRows,
  presencePeers,
  onClose,
  onUpdateCell,
  onCreateOption,
  onDeleteRow,
  onFocusCell,
  onBlurCell,
}: BaseRowDetailDrawerProps) {
  const { t } = useTranslation();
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

  return (
    <Drawer
      opened={opened && Boolean(row)}
      onClose={onClose}
      position="right"
      size="lg"
      title={t("Record details")}
      withinPortal
    >
      {row && (
        <Stack gap="md">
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

          {editable && (
            <>
              <Divider />
              <Group justify="flex-end">
                <Button
                  variant="light"
                  color="red"
                  size="xs"
                  leftSection={<IconTrash size={14} aria-hidden="true" />}
                  onClick={() => void onDeleteRow(row.id)}
                >
                  {t("Delete row")}
                </Button>
              </Group>
            </>
          )}
        </Stack>
      )}
    </Drawer>
  );
}
