import React, { useState } from "react";
import {
  ActionIcon,
  Button,
  Group,
  Menu,
  Popover,
  Stack,
  Switch,
  Text,
  TextInput,
} from "@mantine/core";
import {
  IconCheck,
  IconDots,
  IconDownload,
  IconLayoutKanban,
  IconLayersSubtract,
  IconPlus,
  IconSearch,
  IconTable,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type {
  BaseFilterCondition,
  BaseFilterConjunction,
  BaseSortRule,
  BaseViewType,
  IBasePageSummary,
  IBaseProperty,
  IBaseUserSummary,
  IBaseView,
} from "../../types/open-base.types";
import {
  BOARD_GROUPABLE_PROPERTY_TYPES,
  GROUPABLE_PROPERTY_TYPES,
  isImeComposing,
} from "../base-utils";
import { BaseColumnVisibilityMenu } from "./base-column-visibility-menu";
import { BaseFilterBuilder } from "./base-filter-builder";
import { BaseSortBuilder } from "./base-sort-builder";
import viewClasses from "../base-view.module.css";

export interface BaseToolbarProps {
  views: IBaseView[];
  activeView: IBaseView | null;
  orderedProperties: IBaseProperty[];
  members: IBaseUserSummary[];
  pages: IBasePageSummary[];
  filters: BaseFilterCondition[];
  filterConjunction: BaseFilterConjunction;
  sorts: BaseSortRule[];
  groupByPropertyId: string | null;
  hiddenPropertyIds: string[];
  wrapCells: boolean;
  search: string;
  editable: boolean;
  onSelectView: (viewId: string) => void;
  onCreateView: (type: BaseViewType) => void;
  onRenameView: (viewId: string, name: string) => void;
  onDeleteView: (viewId: string) => void;
  onToggleWrapCells: (wrap: boolean) => void;
  onChangeFilters: (
    nextFilters: BaseFilterCondition[],
    nextConjunction: BaseFilterConjunction,
  ) => void;
  onChangeSorts: (nextSorts: BaseSortRule[]) => void;
  onToggleColumnVisibility: (propertyId: string, visible: boolean) => void;
  onShowAllColumns: () => void;
  onHideAllColumns: () => void;
  onMoveColumnOrder: (propertyId: string, direction: "up" | "down") => void;
  onChangeGroupBy: (propertyId: string | null) => void;
  onSearchChange: (search: string) => void;
  onExportCsv: () => void;
  onCreateRow: () => void;
}

export function BaseToolbar({
  views,
  activeView,
  orderedProperties,
  members,
  pages,
  filters,
  filterConjunction,
  sorts,
  groupByPropertyId,
  hiddenPropertyIds,
  wrapCells,
  search,
  editable,
  onSelectView,
  onCreateView,
  onRenameView,
  onDeleteView,
  onToggleWrapCells,
  onChangeFilters,
  onChangeSorts,
  onToggleColumnVisibility,
  onShowAllColumns,
  onHideAllColumns,
  onMoveColumnOrder,
  onChangeGroupBy,
  onSearchChange,
  onExportCsv,
  onCreateRow,
}: BaseToolbarProps) {
  const { t } = useTranslation();
  const [viewSettingsOpened, setViewSettingsOpened] = useState(false);
  const [draftViewName, setDraftViewName] = useState(activeView?.name ?? "");

  const handleOpenViewSettings = (nextOpened: boolean) => {
    setViewSettingsOpened(nextOpened);
    if (nextOpened) {
      setDraftViewName(activeView?.name ?? "");
    }
  };

  const isBoard = activeView?.type === "board";
  const allowedGroupTypes = isBoard
    ? BOARD_GROUPABLE_PROPERTY_TYPES
    : GROUPABLE_PROPERTY_TYPES;
  const groupableProperties = orderedProperties.filter((p) =>
    allowedGroupTypes.includes(p.type),
  );
  const activeGroupProp =
    orderedProperties.find((p) => p.id === groupByPropertyId) ?? null;

  const commitViewRename = () => {
    if (!editable || !activeView) return;
    const trimmed = draftViewName.trim();
    if (trimmed && trimmed !== activeView.name) {
      onRenameView(activeView.id, trimmed);
    } else {
      setDraftViewName(activeView.name);
    }
  };

  return (
    <div className={viewClasses.toolbarWrapper}>
      <div className={viewClasses.viewTabsRow}>
        <div
          className={viewClasses.tabsList}
          role="tablist"
          aria-label={t("Views")}
        >
          {views.map((view) => {
            const isActive = view.id === activeView?.id;
            const ViewIcon =
              view.type === "board" ? IconLayoutKanban : IconTable;
            return (
              <button
                key={view.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-active={isActive ? "true" : "false"}
                className={viewClasses.viewTabButton}
                onClick={() => onSelectView(view.id)}
              >
                <ViewIcon size={14} aria-hidden="true" />
                <span>{view.name}</span>
              </button>
            );
          })}

          {editable && activeView && (
            <Popover
              opened={viewSettingsOpened}
              onChange={handleOpenViewSettings}
              position="bottom-start"
              width={240}
              withinPortal
              hideDetached={false}
              shadow="md"
            >
              <Popover.Target>
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="sm"
                  aria-label={t("View options")}
                  onClick={() => handleOpenViewSettings(!viewSettingsOpened)}
                >
                  <IconDots size={15} aria-hidden="true" />
                </ActionIcon>
              </Popover.Target>
              <Popover.Dropdown>
                <Stack gap="xs">
                  <TextInput
                    size="xs"
                    label={t("View name")}
                    aria-label={t("View name")}
                    value={draftViewName}
                    onChange={(e) => setDraftViewName(e.currentTarget.value)}
                    onBlur={commitViewRename}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        if (isImeComposing(e)) return;
                        commitViewRename();
                      }
                    }}
                  />
                  {!isBoard && (
                    <Switch
                      size="xs"
                      label={t("Wrap cells")}
                      checked={wrapCells}
                      onChange={(e) =>
                        onToggleWrapCells(e.currentTarget.checked)
                      }
                    />
                  )}
                  <Button
                    variant="subtle"
                    color="red"
                    size="xs"
                    leftSection={<IconTrash size={13} aria-hidden="true" />}
                    disabled={views.length <= 1}
                    onClick={() => {
                      setViewSettingsOpened(false);
                      onDeleteView(activeView.id);
                    }}
                  >
                    {t("Delete view")}
                  </Button>
                </Stack>
              </Popover.Dropdown>
            </Popover>
          )}

          {editable && (
            <Menu position="bottom-start" withinPortal shadow="md">
              <Menu.Target>
                <Button
                  variant="subtle"
                  color="gray"
                  size="xs"
                  aria-label={t("Add view")}
                  leftSection={<IconPlus size={13} aria-hidden="true" />}
                >
                  {t("Add view")}
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item
                  leftSection={<IconTable size={14} aria-hidden="true" />}
                  onClick={() => onCreateView("table")}
                >
                  {t("Table")}
                </Menu.Item>
                <Menu.Item
                  leftSection={
                    <IconLayoutKanban size={14} aria-hidden="true" />
                  }
                  onClick={() => onCreateView("board")}
                >
                  {t("Board")}
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          )}
        </div>

        <div className={viewClasses.controlsRow}>
          <BaseFilterBuilder
            properties={orderedProperties}
            members={members}
            pages={pages}
            filters={filters}
            filterConjunction={filterConjunction}
            editable={editable}
            onChange={onChangeFilters}
          />

          <BaseSortBuilder
            properties={orderedProperties}
            sorts={sorts}
            editable={editable}
            onChange={onChangeSorts}
          />

          <BaseColumnVisibilityMenu
            orderedProperties={orderedProperties}
            hiddenPropertyIds={hiddenPropertyIds}
            editable={editable}
            onToggleVisibility={onToggleColumnVisibility}
            onShowAll={onShowAllColumns}
            onHideAll={onHideAllColumns}
            onMoveColumnOrder={onMoveColumnOrder}
          />

          <Menu position="bottom-start" withinPortal shadow="md">
            <Menu.Target>
              <Button
                variant={activeGroupProp ? "light" : "subtle"}
                color={activeGroupProp ? "blue" : "gray"}
                size="xs"
                leftSection={
                  <IconLayersSubtract size={14} aria-hidden="true" />
                }
                disabled={!editable}
              >
                {activeGroupProp
                  ? `${t("Group by")}: ${activeGroupProp.name}`
                  : t("Group by")}
              </Button>
            </Menu.Target>
            <Menu.Dropdown>
              {!isBoard && (
                <Menu.Item
                  rightSection={
                    !groupByPropertyId ? (
                      <IconCheck size={13} aria-hidden="true" />
                    ) : null
                  }
                  onClick={() => onChangeGroupBy(null)}
                >
                  {t("None")}
                </Menu.Item>
              )}
              {groupableProperties.length === 0 ? (
                <Menu.Item disabled>
                  <Text size="xs" c="dimmed">
                    {t("No groupable properties")}
                  </Text>
                </Menu.Item>
              ) : (
                groupableProperties.map((prop) => (
                  <Menu.Item
                    key={prop.id}
                    rightSection={
                      groupByPropertyId === prop.id ? (
                        <IconCheck size={13} aria-hidden="true" />
                      ) : null
                    }
                    onClick={() => onChangeGroupBy(prop.id)}
                  >
                    {prop.name}
                  </Menu.Item>
                ))
              )}
            </Menu.Dropdown>
          </Menu>

          <TextInput
            size="xs"
            w={165}
            aria-label={t("Search rows")}
            placeholder={t("Search...")}
            leftSection={<IconSearch size={13} aria-hidden="true" />}
            rightSection={
              search ? (
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="xs"
                  aria-label={t("Clear search")}
                  onClick={() => onSearchChange("")}
                >
                  <IconX size={12} aria-hidden="true" />
                </ActionIcon>
              ) : null
            }
            value={search}
            onChange={(e) => onSearchChange(e.currentTarget.value)}
          />

          <Button
            variant="subtle"
            color="gray"
            size="xs"
            leftSection={<IconDownload size={14} aria-hidden="true" />}
            onClick={onExportCsv}
          >
            {t("Export CSV")}
          </Button>

          {editable && (
            <Button
              variant="filled"
              size="xs"
              leftSection={<IconPlus size={14} aria-hidden="true" />}
              onClick={onCreateRow}
            >
              {t("New")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
