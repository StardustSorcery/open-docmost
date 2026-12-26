import React from "react";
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
import { CheckboxCell } from "./checkbox-cell";
import { ChoiceCell } from "./choice-cell";
import { ComputedCell } from "./computed-cell";
import { DateCell } from "./date-cell";
import { EntityCell } from "./entity-cell";
import { NumberCell } from "./number-cell";
import { TextCell } from "./text-cell";
import classes from "../table/base-table.module.css";

export interface BaseCellRendererProps {
  row: IBaseRow;
  property: IBaseProperty;
  primaryProperty: IBaseProperty | null;
  editable: boolean;
  wrapCells?: boolean;
  inDrawer?: boolean;
  rowTitle?: string;
  members: IBaseUserSummary[];
  pages: IBasePageSummary[];
  relationTitles: Record<string, IBaseRelationRowSummary>;
  allRows?: IBaseRow[];
  presencePeers?: BasePresencePeer[];
  onUpdateCell: (
    rowId: string,
    propertyId: string,
    value: BaseCellPatchValue,
  ) => Promise<unknown> | void;
  onCreateOption?: (
    property: IBaseProperty,
    optionName: string,
  ) => Promise<BaseSelectOption | null>;
  onOpenRow?: (rowId: string) => void;
  onFocusCell?: (rowId: string, propertyId: string) => void;
  onBlurCell?: () => void;
}

export function BaseCellRenderer({
  row,
  property,
  primaryProperty,
  editable,
  wrapCells = false,
  inDrawer = false,
  rowTitle,
  members,
  pages,
  relationTitles,
  allRows,
  presencePeers = [],
  onUpdateCell,
  onCreateOption,
  onOpenRow,
  onFocusCell,
  onBlurCell,
}: BaseCellRendererProps) {
  const { t } = useTranslation();
  const activePeers = presencePeers.filter(
    (peer) => peer.rowId === row.id && peer.propertyId === property.id,
  );
  const peerNames = activePeers
    .map(
      (p) => members.find((m) => m.id === p.userId)?.name ?? t("Collaborator"),
    )
    .join(", ");

  let cellBody: React.ReactNode;

  switch (property.type) {
    case "text":
    case "url":
    case "email":
      cellBody = (
        <TextCell
          row={row}
          property={property}
          editable={editable}
          wrapCells={wrapCells}
          inDrawer={inDrawer}
          rowTitle={rowTitle}
          onUpdateCell={onUpdateCell}
          onOpenRow={onOpenRow}
          onFocusCell={onFocusCell}
          onBlurCell={onBlurCell}
        />
      );
      break;

    case "number":
      cellBody = (
        <NumberCell
          row={row}
          property={property}
          editable={editable}
          inDrawer={inDrawer}
          onUpdateCell={onUpdateCell}
          onFocusCell={onFocusCell}
          onBlurCell={onBlurCell}
        />
      );
      break;

    case "select":
    case "multi_select":
    case "status":
      cellBody = (
        <ChoiceCell
          row={row}
          property={property}
          editable={editable}
          inDrawer={inDrawer}
          onUpdateCell={onUpdateCell}
          onCreateOption={onCreateOption}
          onFocusCell={onFocusCell}
          onBlurCell={onBlurCell}
        />
      );
      break;

    case "date":
      cellBody = (
        <DateCell
          row={row}
          property={property}
          editable={editable}
          inDrawer={inDrawer}
          onUpdateCell={onUpdateCell}
          onFocusCell={onFocusCell}
          onBlurCell={onBlurCell}
        />
      );
      break;

    case "checkbox":
      cellBody = (
        <CheckboxCell
          row={row}
          property={property}
          editable={editable}
          onUpdateCell={onUpdateCell}
        />
      );
      break;

    case "person":
    case "page":
    case "relation":
      cellBody = (
        <EntityCell
          row={row}
          property={property}
          primaryProperty={primaryProperty}
          editable={editable}
          inDrawer={inDrawer}
          members={members}
          pages={pages}
          relationTitles={relationTitles}
          allRows={allRows}
          onUpdateCell={onUpdateCell}
          onFocusCell={onFocusCell}
          onBlurCell={onBlurCell}
        />
      );
      break;

    case "formula":
    case "created_time":
    case "last_edited_time":
    case "created_by":
    case "last_edited_by":
    default:
      cellBody = (
        <ComputedCell
          row={row}
          property={property}
          members={members}
          wrapCells={wrapCells}
        />
      );
      break;
  }

  return (
    <div style={{ position: "relative", width: "100%" }}>
      {activePeers.length > 0 && (
        <span className={classes.presenceBadge} title={peerNames}>
          {peerNames}
        </span>
      )}
      {cellBody}
    </div>
  );
}
