import React, { useMemo, useState } from "react";
import {
  Badge,
  Button,
  Group,
  Popover,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import {
  IconArrowsLeftRight,
  IconCheck,
  IconFileText,
  IconUser,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type {
  BaseCellPatchValue,
  IBasePageSummary,
  IBaseProperty,
  IBaseRelationRowSummary,
  IBaseRow,
  IBaseUserSummary,
  PagePropertyOptions,
  PersonPropertyOptions,
  RelationPropertyOptions,
} from "../../types/open-base.types";
import { getRowTitle } from "../base-utils";
import classes from "../table/base-table.module.css";

export interface EntityCellProps {
  row: IBaseRow;
  property: IBaseProperty;
  primaryProperty: IBaseProperty | null;
  editable: boolean;
  inDrawer?: boolean;
  members: IBaseUserSummary[];
  pages: IBasePageSummary[];
  relationTitles: Record<string, IBaseRelationRowSummary>;
  allRows?: IBaseRow[];
  onUpdateCell: (
    rowId: string,
    propertyId: string,
    value: BaseCellPatchValue,
  ) => Promise<unknown> | void;
  onFocusCell?: (rowId: string, propertyId: string) => void;
  onBlurCell?: () => void;
}

interface CandidateEntity {
  id: string;
  label: string;
  subtitle?: string;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function EntityCell({
  row,
  property,
  primaryProperty,
  editable,
  inDrawer = false,
  members,
  pages,
  relationTitles,
  allRows = [],
  onUpdateCell,
  onFocusCell,
  onBlurCell,
}: EntityCellProps) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  const [query, setQuery] = useState("");

  const allowMultiple =
    (
      property.typeOptions as
        | PersonPropertyOptions
        | PagePropertyOptions
        | RelationPropertyOptions
        | null
    )?.allowMultiple !== false;

  const rawVal = row.cells?.[property.id];
  const selectedIds: string[] = useMemo(() => {
    if (Array.isArray(rawVal)) {
      return rawVal.filter((v): v is string => typeof v === "string");
    }
    if (typeof rawVal === "string" && rawVal) {
      return [rawVal];
    }
    return [];
  }, [rawVal]);

  const candidates: CandidateEntity[] = useMemo(() => {
    if (property.type === "person") {
      return members.map((m) => ({
        id: m.id,
        label: m.name,
        subtitle: m.email,
      }));
    }
    if (property.type === "page") {
      const targetSpaceId = (property.typeOptions as PagePropertyOptions | null)
        ?.spaceId;
      return pages
        .filter((p) => !targetSpaceId || p.spaceId === targetSpaceId)
        .map((p) => ({
          id: p.id,
          label: p.title || t("Untitled"),
        }));
    }
    // relation
    const targetPageId = (
      property.typeOptions as RelationPropertyOptions | null
    )?.targetPageId;
    const byId = new Map<string, CandidateEntity>();

    for (const rel of Object.values(relationTitles)) {
      if (!targetPageId || rel.pageId === targetPageId) {
        byId.set(rel.id, {
          id: rel.id,
          label: rel.title || t("Untitled"),
        });
      }
    }

    if (!targetPageId || targetPageId === row.pageId) {
      for (const candidateRow of allRows) {
        if (!byId.has(candidateRow.id)) {
          byId.set(candidateRow.id, {
            id: candidateRow.id,
            label: getRowTitle(candidateRow, primaryProperty, t("Untitled")),
          });
        }
      }
    }

    return Array.from(byId.values());
  }, [
    property.type,
    property.typeOptions,
    members,
    pages,
    relationTitles,
    allRows,
    row.pageId,
    primaryProperty,
    t,
  ]);

  const candidateMap = useMemo(
    () => new Map(candidates.map((c) => [c.id, c])),
    [candidates],
  );

  const filteredCandidates = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return candidates;
    return candidates.filter(
      (c) =>
        c.label.toLowerCase().includes(trimmed) ||
        (c.subtitle && c.subtitle.toLowerCase().includes(trimmed)),
    );
  }, [candidates, query]);

  const handleOpenChange = (next: boolean) => {
    if (!editable) return;
    setOpened(next);
    if (next) {
      setQuery("");
      onFocusCell?.(row.id, property.id);
    } else {
      onBlurCell?.();
    }
  };

  const toggleEntity = (entityId: string) => {
    if (!editable) return;
    if (allowMultiple) {
      const exists = selectedIds.includes(entityId);
      const next = exists
        ? selectedIds.filter((id) => id !== entityId)
        : [...selectedIds, entityId];
      void onUpdateCell(row.id, property.id, next.length > 0 ? next : null);
    } else {
      const next = selectedIds[0] === entityId ? null : [entityId];
      void onUpdateCell(row.id, property.id, next);
      setOpened(false);
      onBlurCell?.();
    }
  };

  const renderChip = (id: string) => {
    const resolved =
      candidateMap.get(id) ??
      (relationTitles[id]
        ? { id, label: relationTitles[id].title || id }
        : { id, label: id });

    if (property.type === "person") {
      return (
        <Badge
          key={id}
          variant="light"
          color="blue"
          size="sm"
          leftSection={
            <span
              aria-hidden="true"
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 14,
                height: 14,
                borderRadius: "50%",
                fontSize: 9,
                fontWeight: 700,
              }}
            >
              {getInitials(resolved.label)}
            </span>
          }
        >
          {resolved.label}
        </Badge>
      );
    }

    const IconComp =
      property.type === "page" ? IconFileText : IconArrowsLeftRight;
    return (
      <Badge
        key={id}
        variant="light"
        color={property.type === "page" ? "indigo" : "teal"}
        size="sm"
        leftSection={<IconComp size={11} aria-hidden="true" />}
      >
        {resolved.label}
      </Badge>
    );
  };

  const chipsContent = (
    <Group gap={4} wrap="wrap" style={{ minHeight: 24, flex: 1 }}>
      {selectedIds.length > 0 ? (
        selectedIds.map(renderChip)
      ) : inDrawer && editable ? (
        <Text size="xs" c="dimmed">
          {t("Empty")}
        </Text>
      ) : null}
    </Group>
  );

  if (!editable) {
    return <div className={classes.cellContainer}>{chipsContent}</div>;
  }

  const selectedLabels = selectedIds.map(
    (id) =>
      candidateMap.get(id)?.label ??
      (relationTitles[id] ? relationTitles[id].title || id : id),
  );

  return (
    <Popover
      opened={opened}
      onChange={handleOpenChange}
      position="bottom-start"
      width={260}
      withinPortal
      hideDetached={false}
      shadow="md"
    >
      <Popover.Target>
        <div
          role="button"
          tabIndex={0}
          aria-haspopup="dialog"
          aria-expanded={opened}
          aria-label={`${property.name}: ${selectedLabels.join(", ") || t("Empty")}`}
          className={`${classes.cellContainer} ${classes.cellInteractive}`}
          onClick={() => handleOpenChange(!opened)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              handleOpenChange(!opened);
            }
          }}
        >
          {chipsContent}
        </div>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="xs">
          <TextInput
            size="xs"
            placeholder={t("Search...")}
            aria-label={t("Search {{name}}", { name: property.name })}
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
          {selectedIds.length > 0 && (
            <Button
              variant="subtle"
              color="gray"
              size="compact-xs"
              onClick={() => {
                void onUpdateCell(row.id, property.id, null);
                if (!allowMultiple) {
                  setOpened(false);
                  onBlurCell?.();
                }
              }}
            >
              {t("Clear")}
            </Button>
          )}
          <Stack gap={2} style={{ maxHeight: 220, overflowY: "auto" }}>
            {filteredCandidates.map((item) => {
              const isSelected = selectedIds.includes(item.id);
              return (
                <Button
                  key={item.id}
                  variant={isSelected ? "light" : "subtle"}
                  color="gray"
                  size="compact-sm"
                  justify="space-between"
                  fullWidth
                  leftSection={
                    property.type === "person" ? (
                      <IconUser size={13} aria-hidden="true" />
                    ) : property.type === "page" ? (
                      <IconFileText size={13} aria-hidden="true" />
                    ) : (
                      <IconArrowsLeftRight size={13} aria-hidden="true" />
                    )
                  }
                  rightSection={
                    isSelected ? (
                      <IconCheck size={13} aria-hidden="true" />
                    ) : null
                  }
                  onClick={() => toggleEntity(item.id)}
                >
                  {item.label}
                </Button>
              );
            })}
            {filteredCandidates.length === 0 && (
              <Text size="xs" c="dimmed">
                {t("No match")}
              </Text>
            )}
          </Stack>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
