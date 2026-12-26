import React from "react";
import { Skeleton } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { BaseTableSkeletonProps } from "../types/open-base.types";
import classes from "./table/base-table.module.css";

export function BaseTableSkeleton({
  rows = 3,
  columns = 3,
  embedded = false,
}: BaseTableSkeletonProps) {
  const { t } = useTranslation();
  const safeRows = Math.max(1, rows);
  const safeCols = Math.max(1, columns);

  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t("Loading base")}
      className={classes.skeletonRoot}
      data-embedded={embedded ? "true" : "false"}
    >
      <div className={classes.skeletonToolbar}>
        <Skeleton height={24} width={92} radius="sm" />
        <Skeleton height={24} width={76} radius="sm" />
      </div>
      <div className={classes.skeletonTable}>
        <div className={classes.skeletonHeaderRow}>
          {Array.from({ length: safeCols }).map((_, colIdx) => (
            <div
              key={`hdr-${colIdx}`}
              data-testid="skeleton-header-cell"
              className={classes.skeletonCell}
            >
              <Skeleton
                height={14}
                width={colIdx === 0 ? "65%" : "50%"}
                radius="sm"
              />
            </div>
          ))}
        </div>
        {Array.from({ length: safeRows }).map((_, rowIdx) => (
          <div
            key={`row-${rowIdx}`}
            data-testid="skeleton-body-row"
            className={classes.skeletonBodyRow}
          >
            {Array.from({ length: safeCols }).map((__, colIdx) => (
              <div
                key={`cell-${rowIdx}-${colIdx}`}
                className={classes.skeletonCell}
              >
                <Skeleton
                  height={14}
                  width={colIdx === 0 ? "78%" : "55%"}
                  radius="sm"
                />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
