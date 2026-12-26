import React from "react";
import { ActionIcon, Badge, Button } from "@mantine/core";
import {
  IconChevronDown,
  IconChevronRight,
  IconPlus,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { BaseCellPatchMap } from "../../types/open-base.types";
import {
  getOptionBadgeProps,
  type ComputedRowGroupBucket,
} from "../base-utils";
import classes from "./base-table.module.css";

export interface BaseGroupSectionProps {
  bucket: ComputedRowGroupBucket;
  colSpan: number;
  collapsed: boolean;
  editable: boolean;
  onToggleCollapse: (groupKey: string) => void;
  onCreateRowInGroup: (defaultCells: BaseCellPatchMap) => void;
}

export function BaseGroupSection({
  bucket,
  colSpan,
  collapsed,
  editable,
  onToggleCollapse,
  onCreateRowInGroup,
}: BaseGroupSectionProps) {
  const { t } = useTranslation();
  const badgeProps = getOptionBadgeProps(bucket.color);

  return (
    <tr>
      <td colSpan={colSpan} className={classes.groupHeaderCell}>
        <div className={classes.groupHeaderInner}>
          <Button
            variant="subtle"
            color="gray"
            size="compact-xs"
            aria-expanded={!collapsed}
            aria-label={t("Toggle group {{label}}", { label: bucket.label })}
            leftSection={
              collapsed ? (
                <IconChevronRight size={14} aria-hidden="true" />
              ) : (
                <IconChevronDown size={14} aria-hidden="true" />
              )
            }
            onClick={() => onToggleCollapse(bucket.key)}
          >
            <Badge
              variant="light"
              size="sm"
              color={badgeProps.color}
              style={badgeProps.style}
            >
              {bucket.label}
            </Badge>
          </Button>

          <Badge variant="outline" color="gray" size="xs">
            {bucket.totalCount}
          </Badge>

          {editable && (
            <ActionIcon
              variant="subtle"
              color="gray"
              size="xs"
              aria-label={t("Add row in {{label}}", { label: bucket.label })}
              onClick={() => onCreateRowInGroup(bucket.defaultCellPatch)}
            >
              <IconPlus size={13} aria-hidden="true" />
            </ActionIcon>
          )}
        </div>
      </td>
    </tr>
  );
}
