import React, { useState } from "react";
import { ActionIcon } from "@mantine/core";
import { IconX } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type {
  BaseCellPatchValue,
  DatePropertyOptions,
  IBaseProperty,
  IBaseRow,
} from "../../types/open-base.types";
import { formatBaseDate, isImeComposing } from "../base-utils";
import classes from "../table/base-table.module.css";

export interface DateCellProps {
  row: IBaseRow;
  property: IBaseProperty;
  editable: boolean;
  inDrawer?: boolean;
  onUpdateCell: (
    rowId: string,
    propertyId: string,
    value: BaseCellPatchValue,
  ) => Promise<unknown> | void;
  onFocusCell?: (rowId: string, propertyId: string) => void;
  onBlurCell?: () => void;
}

function toInputDateValue(raw: string, includeTime: boolean): string {
  if (!raw) return "";
  if (!includeTime) {
    return raw.slice(0, 10);
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) {
    return raw.slice(0, 16);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return `${raw}T00:00`;
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "";
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

export function DateCell({
  row,
  property,
  editable,
  inDrawer = false,
  onUpdateCell,
  onFocusCell,
  onBlurCell,
}: DateCellProps) {
  const { t } = useTranslation();
  const options = property.typeOptions as DatePropertyOptions | null;
  const includeTime = Boolean(options?.includeTime);
  const rawVal = row.cells?.[property.id];
  const strValue = typeof rawVal === "string" ? rawVal : "";

  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(() =>
    toInputDateValue(strValue, includeTime),
  );

  const startEdit = () => {
    if (!editable) return;
    setDraft(toInputDateValue(strValue, includeTime));
    setIsEditing(true);
    onFocusCell?.(row.id, property.id);
  };

  const commitEdit = () => {
    setIsEditing(false);
    onBlurCell?.();
    const trimmed = draft.trim();
    const nextPatch: BaseCellPatchValue = trimmed || null;
    const prevNormalized = toInputDateValue(strValue, includeTime) || null;
    if (nextPatch !== prevNormalized) {
      void onUpdateCell(row.id, property.id, nextPatch);
    }
  };

  const cancelEdit = () => {
    setDraft(toInputDateValue(strValue, includeTime));
    setIsEditing(false);
    onBlurCell?.();
  };

  if (isEditing && editable) {
    return (
      <div className={classes.cellContainer}>
        <input
          type={includeTime ? "datetime-local" : "date"}
          aria-label={property.name}
          className={classes.inlineInput}
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitEdit}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              if (isImeComposing(e)) return;
              e.preventDefault();
              cancelEdit();
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (isImeComposing(e)) return;
              commitEdit();
            }
          }}
        />
        {draft && (
          <ActionIcon
            variant="subtle"
            color="gray"
            size="xs"
            aria-label={t("Clear date")}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setDraft("");
              setIsEditing(false);
              onBlurCell?.();
              void onUpdateCell(row.id, property.id, null);
            }}
          >
            <IconX size={12} aria-hidden="true" />
          </ActionIcon>
        )}
      </div>
    );
  }

  const formatted = formatBaseDate(strValue, options);

  return (
    <div
      className={`${classes.cellContainer} ${editable ? classes.cellInteractive : ""}`}
      tabIndex={editable ? 0 : undefined}
      onClick={startEdit}
      onKeyDown={(e) => {
        if (editable && e.key === "Enter") {
          e.preventDefault();
          startEdit();
        }
      }}
    >
      <span className={classes.cellText}>
        {formatted ||
          (inDrawer && editable ? (
            <span style={{ color: "var(--mantine-color-dimmed)" }}>
              {t("Empty")}
            </span>
          ) : null)}
      </span>
    </div>
  );
}
