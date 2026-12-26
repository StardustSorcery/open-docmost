import React, { useState } from "react";
import {
  ActionIcon,
  Badge,
  Button,
  Checkbox,
  Group,
  Popover,
  Stack,
  Text,
} from "@mantine/core";
import { IconArrowDown, IconArrowUp, IconColumns } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { IBaseProperty } from "../../types/open-base.types";
import { PROPERTY_TYPE_META } from "../base-utils";

export interface BaseColumnVisibilityMenuProps {
  orderedProperties: IBaseProperty[];
  hiddenPropertyIds: string[];
  editable: boolean;
  onToggleVisibility: (propertyId: string, visible: boolean) => void;
  onShowAll: () => void;
  onHideAll: () => void;
  onMoveColumnOrder: (propertyId: string, direction: "up" | "down") => void;
}

export function BaseColumnVisibilityMenu({
  orderedProperties,
  hiddenPropertyIds,
  editable,
  onToggleVisibility,
  onShowAll,
  onHideAll,
  onMoveColumnOrder,
}: BaseColumnVisibilityMenuProps) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  const hiddenSet = new Set(hiddenPropertyIds);
  const hiddenCount = orderedProperties.filter(
    (p) => !p.isPrimary && hiddenSet.has(p.id),
  ).length;

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-start"
      width={280}
      withinPortal
      hideDetached={false}
      shadow="md"
    >
      <Popover.Target>
        <Button
          variant={hiddenCount > 0 ? "light" : "subtle"}
          color={hiddenCount > 0 ? "blue" : "gray"}
          size="xs"
          leftSection={<IconColumns size={14} aria-hidden="true" />}
          rightSection={
            hiddenCount > 0 ? (
              <Badge size="xs" variant="light" color="blue">
                {orderedProperties.length - hiddenCount}/
                {orderedProperties.length}
              </Badge>
            ) : null
          }
          onClick={() => setOpened((v) => !v)}
        >
          {t("Properties")}
        </Button>
      </Popover.Target>

      <Popover.Dropdown>
        <Stack gap="xs">
          <Group justify="space-between" align="center">
            <Text size="xs" fw={600}>
              {t("Properties")}
            </Text>
            {editable && (
              <Group gap={4}>
                <Button variant="subtle" size="compact-xs" onClick={onShowAll}>
                  {t("Show all")}
                </Button>
                <Button
                  variant="subtle"
                  color="gray"
                  size="compact-xs"
                  onClick={onHideAll}
                >
                  {t("Hide all")}
                </Button>
              </Group>
            )}
          </Group>

          <Stack gap={4} style={{ maxHeight: 280, overflowY: "auto" }}>
            {orderedProperties.map((prop, index) => {
              const IconComp = PROPERTY_TYPE_META[prop.type]?.icon;
              const isVisible = prop.isPrimary || !hiddenSet.has(prop.id);
              return (
                <Group
                  key={prop.id}
                  justify="space-between"
                  wrap="nowrap"
                  gap={6}
                >
                  <Group gap={8} wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
                    <Checkbox
                      size="xs"
                      aria-label={t("Toggle {{name}} column visibility", {
                        name: prop.name,
                      })}
                      checked={isVisible}
                      disabled={!editable || prop.isPrimary}
                      onChange={(e) =>
                        onToggleVisibility(prop.id, e.currentTarget.checked)
                      }
                    />
                    {IconComp && <IconComp size={14} aria-hidden="true" />}
                    <Text size="xs" truncate style={{ flex: 1 }}>
                      {prop.name}
                    </Text>
                  </Group>

                  {editable && (
                    <Group gap={2} wrap="nowrap">
                      <ActionIcon
                        variant="subtle"
                        color="gray"
                        size="xs"
                        aria-label={t("Move {{name}} up", { name: prop.name })}
                        disabled={index === 0}
                        onClick={() => onMoveColumnOrder(prop.id, "up")}
                      >
                        <IconArrowUp size={12} aria-hidden="true" />
                      </ActionIcon>
                      <ActionIcon
                        variant="subtle"
                        color="gray"
                        size="xs"
                        aria-label={t("Move {{name}} down", {
                          name: prop.name,
                        })}
                        disabled={index === orderedProperties.length - 1}
                        onClick={() => onMoveColumnOrder(prop.id, "down")}
                      >
                        <IconArrowDown size={12} aria-hidden="true" />
                      </ActionIcon>
                    </Group>
                  )}
                </Group>
              );
            })}
          </Stack>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
