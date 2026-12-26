import React, { useState } from "react";
import { ActionIcon, Tooltip } from "@mantine/core";
import {
  IconExternalLink,
  IconFileText,
  IconMail,
  IconPencil,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type {
  BaseCellPatchValue,
  IBaseProperty,
  IBaseRow,
  TextPropertyOptions,
} from "../../types/open-base.types";
import {
  isImeComposing,
  isSafeExternalUrl,
  toSafeMailtoHref,
} from "../base-utils";
import classes from "../table/base-table.module.css";

export interface TextCellProps {
  row: IBaseRow;
  property: IBaseProperty;
  editable: boolean;
  wrapCells?: boolean;
  inDrawer?: boolean;
  rowTitle?: string;
  onUpdateCell: (
    rowId: string,
    propertyId: string,
    value: BaseCellPatchValue,
  ) => Promise<unknown> | void;
  onOpenRow?: (rowId: string) => void;
  onFocusCell?: (rowId: string, propertyId: string) => void;
  onBlurCell?: () => void;
}

export function TextCell({
  row,
  property,
  editable,
  wrapCells = false,
  inDrawer = false,
  rowTitle,
  onUpdateCell,
  onOpenRow,
  onFocusCell,
  onBlurCell,
}: TextCellProps) {
  const { t } = useTranslation();
  const rawVal = row.cells?.[property.id];
  const strValue = typeof rawVal === "string" ? rawVal : "";
  const multiline = Boolean(
    (property.typeOptions as TextPropertyOptions | null)?.multiline,
  );

  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(strValue);

  const startEdit = () => {
    if (!editable) return;
    setDraft(strValue);
    setIsEditing(true);
    onFocusCell?.(row.id, property.id);
  };

  const commitEdit = () => {
    setIsEditing(false);
    onBlurCell?.();
    const normalized =
      property.type === "url" || property.type === "email"
        ? draft.trim()
        : draft;
    const nextPatch: BaseCellPatchValue =
      normalized.trim().length === 0 ? null : normalized;
    const prevPatch: BaseCellPatchValue =
      strValue.trim().length === 0 ? null : strValue;

    if (nextPatch !== prevPatch) {
      void onUpdateCell(row.id, property.id, nextPatch);
    }
  };

  const cancelEdit = () => {
    setDraft(strValue);
    setIsEditing(false);
    onBlurCell?.();
  };

  if (isEditing && editable) {
    return (
      <div className={classes.cellContainer}>
        {multiline ? (
          <textarea
            aria-label={property.name}
            className={classes.inlineInput}
            rows={3}
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitEdit}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                if (isImeComposing(e)) return;
                e.preventDefault();
                cancelEdit();
              } else if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (isImeComposing(e)) return;
                commitEdit();
              }
            }}
          />
        ) : (
          <input
            type="text"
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
        )}
      </div>
    );
  }

  if (property.type === "url") {
    const safeUrl = isSafeExternalUrl(strValue);
    return (
      <div
        className={`${classes.cellContainer} ${editable ? classes.cellInteractive : ""}`}
        data-wrap={wrapCells ? "true" : "false"}
        tabIndex={editable ? 0 : undefined}
        onClick={() => {
          if (editable) startEdit();
        }}
        onKeyDown={(e) => {
          if (editable && e.key === "Enter") {
            e.preventDefault();
            startEdit();
          }
        }}
      >
        <span className={classes.cellText}>
          {strValue ? (
            safeUrl ? (
              <a
                href={strValue.trim()}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  color: "var(--mantine-color-blue-6)",
                  textDecoration: "underline",
                }}
              >
                <span>{strValue.trim()}</span>
                <IconExternalLink size={13} aria-hidden="true" />
              </a>
            ) : (
              <span>{strValue}</span>
            )
          ) : inDrawer && editable ? (
            <span style={{ color: "var(--mantine-color-dimmed)" }}>
              {t("Empty")}
            </span>
          ) : null}
        </span>
        {editable && strValue && (
          <ActionIcon
            variant="subtle"
            color="gray"
            size="xs"
            aria-label={t("Edit {{name}}", { name: property.name })}
            onClick={(e) => {
              e.stopPropagation();
              startEdit();
            }}
          >
            <IconPencil size={12} aria-hidden="true" />
          </ActionIcon>
        )}
      </div>
    );
  }

  if (property.type === "email") {
    const mailto = toSafeMailtoHref(strValue);
    return (
      <div
        className={`${classes.cellContainer} ${editable ? classes.cellInteractive : ""}`}
        data-wrap={wrapCells ? "true" : "false"}
        tabIndex={editable ? 0 : undefined}
        onClick={() => {
          if (editable) startEdit();
        }}
        onKeyDown={(e) => {
          if (editable && e.key === "Enter") {
            e.preventDefault();
            startEdit();
          }
        }}
      >
        <span className={classes.cellText}>
          {strValue ? (
            mailto ? (
              <a
                href={mailto}
                onClick={(e) => e.stopPropagation()}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  color: "var(--mantine-color-blue-6)",
                  textDecoration: "underline",
                }}
              >
                <IconMail size={13} aria-hidden="true" />
                <span>{strValue.trim()}</span>
              </a>
            ) : (
              <span>{strValue}</span>
            )
          ) : inDrawer && editable ? (
            <span style={{ color: "var(--mantine-color-dimmed)" }}>
              {t("Empty")}
            </span>
          ) : null}
        </span>
        {editable && strValue && (
          <ActionIcon
            variant="subtle"
            color="gray"
            size="xs"
            aria-label={t("Edit {{name}}", { name: property.name })}
            onClick={(e) => {
              e.stopPropagation();
              startEdit();
            }}
          >
            <IconPencil size={12} aria-hidden="true" />
          </ActionIcon>
        )}
      </div>
    );
  }

  const displayTitle = rowTitle || strValue || t("Untitled");

  return (
    <div
      className={`${classes.cellContainer} ${editable ? classes.cellInteractive : ""}`}
      data-wrap={wrapCells ? "true" : "false"}
      tabIndex={editable ? 0 : undefined}
      onClick={startEdit}
      onKeyDown={(e) => {
        if (editable && e.key === "Enter" && e.target === e.currentTarget) {
          e.preventDefault();
          startEdit();
        }
      }}
    >
      <span
        className={classes.cellText}
        style={{ fontWeight: property.isPrimary ? 500 : undefined }}
      >
        {strValue ||
          (inDrawer && editable ? (
            <span style={{ color: "var(--mantine-color-dimmed)" }}>
              {t("Empty")}
            </span>
          ) : null)}
      </span>
      {property.isPrimary && !inDrawer && row.bodyPage?.hasContent === true && (
        <Tooltip label={t("Has page content")} withArrow openDelay={200}>
          <span
            className={classes.bodyPageIndicator}
            role="img"
            aria-label={t("Has page content")}
            data-testid={`row-body-indicator-${row.id}`}
          >
            <IconFileText size={14} aria-hidden="true" />
          </span>
        </Tooltip>
      )}
      {property.isPrimary && !inDrawer && onOpenRow && (
        <button
          type="button"
          className={classes.openRowBtn}
          aria-label={t("Open row {{title}}", { title: displayTitle })}
          onClick={(e) => {
            e.stopPropagation();
            onOpenRow(row.id);
          }}
        >
          {t("Open record", { defaultValue: "Open" })}
        </button>
      )}
    </div>
  );
}
