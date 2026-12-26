import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  BaseCellPatchValue,
  IBaseProperty,
  IBaseRow,
  NumberPropertyOptions,
} from "../../types/open-base.types";
import { formatBaseNumber, isImeComposing } from "../base-utils";
import classes from "../table/base-table.module.css";

export interface NumberCellProps {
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

export function NumberCell({
  row,
  property,
  editable,
  inDrawer = false,
  onUpdateCell,
  onFocusCell,
  onBlurCell,
}: NumberCellProps) {
  const { t } = useTranslation();
  const rawVal = row.cells?.[property.id];
  const numVal =
    typeof rawVal === "number" && Number.isFinite(rawVal) ? rawVal : null;
  const options = property.typeOptions as NumberPropertyOptions | null;

  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(numVal !== null ? String(numVal) : "");

  const startEdit = () => {
    if (!editable) return;
    setDraft(numVal !== null ? String(numVal) : "");
    setIsEditing(true);
    onFocusCell?.(row.id, property.id);
  };

  const commitEdit = () => {
    setIsEditing(false);
    onBlurCell?.();

    const cleaned = draft.trim().replace(/[,$%\s]/g, "");
    if (!cleaned) {
      if (numVal !== null) {
        void onUpdateCell(row.id, property.id, null);
      }
      return;
    }

    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed)) {
      setDraft(numVal !== null ? String(numVal) : "");
      return;
    }

    if (parsed !== numVal) {
      void onUpdateCell(row.id, property.id, parsed);
    }
  };

  const cancelEdit = () => {
    setDraft(numVal !== null ? String(numVal) : "");
    setIsEditing(false);
    onBlurCell?.();
  };

  if (isEditing && editable) {
    return (
      <div className={classes.cellContainer}>
        <input
          type="text"
          inputMode="decimal"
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
      </div>
    );
  }

  const formatted = formatBaseNumber(numVal, options);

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
      <span className={inDrawer ? classes.cellText : classes.numberText}>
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
