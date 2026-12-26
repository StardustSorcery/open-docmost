import React from "react";
import { Badge, Tooltip } from "@mantine/core";
import { IconAlertCircle } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type {
  FormulaPropertyOptions,
  IBaseProperty,
  IBaseRow,
  IBaseUserSummary,
} from "../../types/open-base.types";
import { formatBaseDate, formatFormulaValue } from "../base-utils";
import classes from "../table/base-table.module.css";

export interface ComputedCellProps {
  row: IBaseRow;
  property: IBaseProperty;
  members: IBaseUserSummary[];
  wrapCells?: boolean;
}

export function ComputedCell({
  row,
  property,
  members,
  wrapCells = false,
}: ComputedCellProps) {
  const { t } = useTranslation();

  if (property.type === "formula") {
    const rawComputed = row.computedCells?.[property.id];
    const formatted = formatFormulaValue(
      rawComputed,
      property.typeOptions as FormulaPropertyOptions | null,
      t,
    );

    if (formatted.isError && formatted.error) {
      return (
        <div className={classes.cellContainer}>
          <Tooltip label={formatted.error.message} withinPortal>
            <span
              className={classes.formulaErrorBadge}
              data-formula-error={formatted.error.code}
              title={formatted.error.message}
            >
              <IconAlertCircle size={12} aria-hidden="true" />
              <span>{formatted.error.code}</span>
            </span>
          </Tooltip>
        </div>
      );
    }

    return (
      <div
        className={classes.cellContainer}
        data-wrap={wrapCells ? "true" : "false"}
      >
        <span className={classes.cellText}>{formatted.text}</span>
      </div>
    );
  }

  if (property.type === "created_time") {
    return (
      <div className={classes.cellContainer}>
        <span className={classes.cellText}>
          {formatBaseDate(row.createdAt, {
            dateFormat: "friendly",
            includeTime: true,
          })}
        </span>
      </div>
    );
  }

  if (property.type === "last_edited_time") {
    return (
      <div className={classes.cellContainer}>
        <span className={classes.cellText}>
          {formatBaseDate(row.updatedAt, {
            dateFormat: "friendly",
            includeTime: true,
          })}
        </span>
      </div>
    );
  }

  if (property.type === "created_by" || property.type === "last_edited_by") {
    const userSummary =
      property.type === "created_by"
        ? (row.creator ?? members.find((m) => m.id === row.creatorId) ?? null)
        : (row.lastUpdatedBy ??
          members.find((m) => m.id === row.lastUpdatedById) ??
          null);
    const fallbackId =
      property.type === "created_by" ? row.creatorId : row.lastUpdatedById;

    return (
      <div className={classes.cellContainer}>
        {userSummary ? (
          <Badge variant="light" color="gray" size="sm">
            {userSummary.name}
          </Badge>
        ) : fallbackId ? (
          <span className={classes.cellText}>{fallbackId}</span>
        ) : null}
      </div>
    );
  }

  return <div className={classes.cellContainer} />;
}
