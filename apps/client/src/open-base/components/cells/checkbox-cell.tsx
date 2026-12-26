import React from "react";
import { Checkbox } from "@mantine/core";
import type {
  BaseCellPatchValue,
  IBaseProperty,
  IBaseRow,
} from "../../types/open-base.types";
import classes from "../table/base-table.module.css";

export interface CheckboxCellProps {
  row: IBaseRow;
  property: IBaseProperty;
  editable: boolean;
  onUpdateCell: (
    rowId: string,
    propertyId: string,
    value: BaseCellPatchValue,
  ) => Promise<unknown> | void;
}

export function CheckboxCell({
  row,
  property,
  editable,
  onUpdateCell,
}: CheckboxCellProps) {
  const checked = Boolean(row.cells?.[property.id]);

  return (
    <div className={classes.cellContainer}>
      <Checkbox
        size="xs"
        aria-label={property.name}
        checked={checked}
        readOnly={!editable}
        aria-disabled={!editable ? "true" : undefined}
        onChange={() => {
          if (!editable) return;
          void onUpdateCell(row.id, property.id, !checked);
        }}
      />
    </div>
  );
}
