import React, { useState } from "react";
import {
  ActionIcon,
  Badge,
  Button,
  Group,
  Popover,
  Stack,
  Text,
} from "@mantine/core";
import {
  IconArrowDown,
  IconArrowsSort,
  IconArrowUp,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type {
  BaseSortDirection,
  BaseSortRule,
  IBaseProperty,
} from "../../types/open-base.types";
import tableClasses from "../table/base-table.module.css";

export interface BaseSortBuilderProps {
  properties: IBaseProperty[];
  sorts: BaseSortRule[];
  editable: boolean;
  onChange: (nextSorts: BaseSortRule[]) => void;
}

export function BaseSortBuilder({
  properties,
  sorts,
  editable,
  onChange,
}: BaseSortBuilderProps) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);

  const usedPropertyIds = new Set(sorts.map((s) => s.propertyId));

  const handleAddSort = () => {
    if (!editable || properties.length === 0) return;
    const nextProp =
      properties.find((p) => !usedPropertyIds.has(p.id)) ?? properties[0];
    if (!nextProp) return;
    if (usedPropertyIds.has(nextProp.id)) return;
    onChange([...sorts, { propertyId: nextProp.id, direction: "asc" }]);
  };

  const handleUpdateSort = (index: number, patch: Partial<BaseSortRule>) => {
    if (!editable) return;
    const next = sorts.map((s, idx) =>
      idx === index ? { ...s, ...patch } : s,
    );
    onChange(next);
  };

  const handleMoveSort = (index: number, delta: -1 | 1) => {
    if (!editable) return;
    const target = index + delta;
    if (target < 0 || target >= sorts.length) return;
    const next = [...sorts];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    onChange(next);
  };

  const handleRemoveSort = (index: number) => {
    if (!editable) return;
    onChange(sorts.filter((_, idx) => idx !== index));
  };

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-start"
      width={380}
      withinPortal
      hideDetached={false}
      shadow="md"
    >
      <Popover.Target>
        <Button
          variant={sorts.length > 0 ? "light" : "subtle"}
          color={sorts.length > 0 ? "blue" : "gray"}
          size="xs"
          leftSection={<IconArrowsSort size={14} aria-hidden="true" />}
          rightSection={
            sorts.length > 0 ? (
              <Badge size="xs" variant="filled" color="blue" circle>
                {sorts.length}
              </Badge>
            ) : null
          }
          onClick={() => setOpened((v) => !v)}
        >
          {t("Sort")}
        </Button>
      </Popover.Target>

      <Popover.Dropdown>
        <Stack gap="xs">
          <Text size="xs" fw={600}>
            {t("Sort by")}
          </Text>

          {sorts.length === 0 ? (
            <Text size="xs" c="dimmed">
              {t("No sorts applied")}
            </Text>
          ) : (
            <Stack gap={6}>
              {sorts.map((rule, idx) => (
                <Group key={`${rule.propertyId}-${idx}`} gap={6} wrap="nowrap">
                  <select
                    aria-label={t("Sort property")}
                    className={tableClasses.inlineInput}
                    disabled={!editable}
                    value={rule.propertyId}
                    onChange={(e) =>
                      handleUpdateSort(idx, { propertyId: e.target.value })
                    }
                  >
                    {properties.map((p) => (
                      <option
                        key={p.id}
                        value={p.id}
                        disabled={
                          p.id !== rule.propertyId && usedPropertyIds.has(p.id)
                        }
                      >
                        {p.name}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label={t("Sort direction")}
                    className={tableClasses.inlineInput}
                    style={{ width: 130 }}
                    disabled={!editable}
                    value={rule.direction}
                    onChange={(e) =>
                      handleUpdateSort(idx, {
                        direction: e.target.value as BaseSortDirection,
                      })
                    }
                  >
                    <option value="asc">{t("Ascending")}</option>
                    <option value="desc">{t("Descending")}</option>
                  </select>

                  {editable && (
                    <>
                      <ActionIcon
                        variant="subtle"
                        color="gray"
                        size="xs"
                        aria-label={t("Move sort up")}
                        disabled={idx === 0}
                        onClick={() => handleMoveSort(idx, -1)}
                      >
                        <IconArrowUp size={12} aria-hidden="true" />
                      </ActionIcon>
                      <ActionIcon
                        variant="subtle"
                        color="gray"
                        size="xs"
                        aria-label={t("Move sort down")}
                        disabled={idx === sorts.length - 1}
                        onClick={() => handleMoveSort(idx, 1)}
                      >
                        <IconArrowDown size={12} aria-hidden="true" />
                      </ActionIcon>
                      <ActionIcon
                        variant="subtle"
                        color="red"
                        size="xs"
                        aria-label={t("Remove sort")}
                        onClick={() => handleRemoveSort(idx)}
                      >
                        <IconTrash size={12} aria-hidden="true" />
                      </ActionIcon>
                    </>
                  )}
                </Group>
              ))}
            </Stack>
          )}

          {editable && (
            <Group justify="space-between">
              <Button
                variant="subtle"
                size="xs"
                leftSection={<IconPlus size={13} aria-hidden="true" />}
                disabled={sorts.length >= properties.length}
                onClick={handleAddSort}
              >
                {t("Add sort")}
              </Button>
              {sorts.length > 0 && (
                <Button
                  variant="subtle"
                  color="gray"
                  size="xs"
                  onClick={() => onChange([])}
                >
                  {t("Reset")}
                </Button>
              )}
            </Group>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
