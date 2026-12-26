import React, { useMemo, useState } from "react";
import {
  ActionIcon,
  Badge,
  Button,
  Group,
  Popover,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { IconCheck, IconPlus, IconX } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type {
  BaseCellPatchValue,
  BaseSelectOption,
  IBaseProperty,
  IBaseRow,
  StatusPropertyOptions,
} from "../../types/open-base.types";
import {
  getOptionBadgeProps,
  getPropertyChoiceOptions,
  isImeComposing,
} from "../base-utils";
import classes from "../table/base-table.module.css";

export interface ChoiceCellProps {
  row: IBaseRow;
  property: IBaseProperty;
  editable: boolean;
  inDrawer?: boolean;
  onUpdateCell: (
    rowId: string,
    propertyId: string,
    value: BaseCellPatchValue,
  ) => Promise<unknown> | void;
  onCreateOption?: (
    property: IBaseProperty,
    optionName: string,
  ) => Promise<BaseSelectOption | null>;
  onFocusCell?: (rowId: string, propertyId: string) => void;
  onBlurCell?: () => void;
}

export function ChoiceCell({
  row,
  property,
  editable,
  inDrawer = false,
  onUpdateCell,
  onCreateOption,
  onFocusCell,
  onBlurCell,
}: ChoiceCellProps) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  const [query, setQuery] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  const isMulti = property.type === "multi_select";
  const options = getPropertyChoiceOptions(property);
  const optionMap = useMemo(
    () => new Map(options.map((o) => [o.id, o])),
    [options],
  );

  const rawVal = row.cells?.[property.id];
  const selectedIds: string[] = useMemo(() => {
    if (isMulti) {
      return Array.isArray(rawVal)
        ? rawVal.filter((v): v is string => typeof v === "string")
        : [];
    }
    return typeof rawVal === "string" && rawVal ? [rawVal] : [];
  }, [isMulti, rawVal]);

  const selectedOptions = selectedIds
    .map((id) => optionMap.get(id))
    .filter((v): v is BaseSelectOption => Boolean(v));

  const trimmedQuery = query.trim();
  const filteredOptions = useMemo(() => {
    if (!trimmedQuery) return options;
    const lower = trimmedQuery.toLowerCase();
    return options.filter((o) => o.name.toLowerCase().includes(lower));
  }, [options, trimmedQuery]);

  const exactMatchExists = useMemo(() => {
    if (!trimmedQuery) return true;
    const lower = trimmedQuery.toLowerCase();
    return options.some((o) => o.name.trim().toLowerCase() === lower);
  }, [options, trimmedQuery]);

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

  const handleToggleOption = (optionId: string) => {
    if (!editable) return;
    if (isMulti) {
      const exists = selectedIds.includes(optionId);
      const next = exists
        ? selectedIds.filter((id) => id !== optionId)
        : [...selectedIds, optionId];
      void onUpdateCell(row.id, property.id, next.length > 0 ? next : null);
    } else {
      const next = selectedIds[0] === optionId ? null : optionId;
      void onUpdateCell(row.id, property.id, next);
      setOpened(false);
      onBlurCell?.();
    }
  };

  const handleCreateOption = async () => {
    if (!editable || !trimmedQuery || !onCreateOption || isCreating) return;
    setIsCreating(true);
    try {
      const created = await onCreateOption(property, trimmedQuery);
      if (created) {
        if (isMulti) {
          const next = Array.from(new Set([...selectedIds, created.id]));
          await onUpdateCell(row.id, property.id, next);
        } else {
          await onUpdateCell(row.id, property.id, created.id);
          setOpened(false);
          onBlurCell?.();
        }
        setQuery("");
      }
    } finally {
      setIsCreating(false);
    }
  };

  const badgesContent = (
    <Group gap={4} wrap="wrap" style={{ minHeight: 24, flex: 1 }}>
      {selectedOptions.length > 0 ? (
        selectedOptions.map((opt) => {
          const badgeProps = getOptionBadgeProps(opt.color);
          return (
            <Badge
              key={opt.id}
              variant="light"
              size="sm"
              color={badgeProps.color}
              style={badgeProps.style}
            >
              {opt.name}
            </Badge>
          );
        })
      ) : inDrawer && editable ? (
        <Text size="xs" c="dimmed">
          {t("Empty")}
        </Text>
      ) : null}
    </Group>
  );

  if (!editable) {
    return <div className={classes.cellContainer}>{badgesContent}</div>;
  }

  const statusGroups =
    property.type === "status"
      ? ((property.typeOptions as StatusPropertyOptions | null)?.groups ?? [])
      : [];

  return (
    <Popover
      opened={opened}
      onChange={handleOpenChange}
      position="bottom-start"
      width={250}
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
          aria-label={`${property.name}: ${selectedOptions.map((o) => o.name).join(", ") || t("Empty")}`}
          className={`${classes.cellContainer} ${classes.cellInteractive}`}
          onClick={() => handleOpenChange(!opened)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              handleOpenChange(!opened);
            }
          }}
        >
          {badgesContent}
        </div>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="xs">
          <TextInput
            size="xs"
            placeholder={t("Search or create option...")}
            aria-label={t("Search options")}
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && trimmedQuery && !exactMatchExists) {
                e.preventDefault();
                if (isImeComposing(e)) return;
                void handleCreateOption();
              }
            }}
          />

          {selectedOptions.length > 0 && (
            <Group gap={4} justify="space-between">
              <Group gap={4} wrap="wrap" style={{ flex: 1 }}>
                {selectedOptions.map((opt) => {
                  const badgeProps = getOptionBadgeProps(opt.color);
                  return (
                    <Badge
                      key={opt.id}
                      variant="light"
                      size="xs"
                      color={badgeProps.color}
                      style={badgeProps.style}
                      rightSection={
                        <ActionIcon
                          size={12}
                          variant="transparent"
                          color="gray"
                          aria-label={t("Remove {{name}}", { name: opt.name })}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleOption(opt.id);
                          }}
                        >
                          <IconX size={10} aria-hidden="true" />
                        </ActionIcon>
                      }
                    >
                      {opt.name}
                    </Badge>
                  );
                })}
              </Group>
              <Button
                variant="subtle"
                color="gray"
                size="compact-xs"
                onClick={() => {
                  void onUpdateCell(row.id, property.id, null);
                  if (!isMulti) {
                    setOpened(false);
                    onBlurCell?.();
                  }
                }}
              >
                {t("Clear")}
              </Button>
            </Group>
          )}

          {property.type === "status" && statusGroups.length > 0 ? (
            <Stack gap={6}>
              {statusGroups.map((group) => {
                const groupOpts = filteredOptions.filter((o) =>
                  group.optionIds.includes(o.id),
                );
                if (groupOpts.length === 0) return null;
                return (
                  <div key={group.key}>
                    <Text size="xs" fw={600} c="dimmed" mb={2}>
                      {t(group.name)}
                    </Text>
                    <Stack gap={2}>
                      {groupOpts.map((opt) => {
                        const isSelected = selectedIds.includes(opt.id);
                        const badgeProps = getOptionBadgeProps(opt.color);
                        return (
                          <Button
                            key={opt.id}
                            variant={isSelected ? "light" : "subtle"}
                            color="gray"
                            size="compact-sm"
                            justify="space-between"
                            fullWidth
                            rightSection={
                              isSelected ? (
                                <IconCheck size={13} aria-hidden="true" />
                              ) : null
                            }
                            onClick={() => handleToggleOption(opt.id)}
                          >
                            <Badge
                              variant="light"
                              size="sm"
                              color={badgeProps.color}
                              style={badgeProps.style}
                            >
                              {opt.name}
                            </Badge>
                          </Button>
                        );
                      })}
                    </Stack>
                  </div>
                );
              })}
            </Stack>
          ) : (
            <Stack gap={2}>
              {filteredOptions.map((opt) => {
                const isSelected = selectedIds.includes(opt.id);
                const badgeProps = getOptionBadgeProps(opt.color);
                return (
                  <Button
                    key={opt.id}
                    variant={isSelected ? "light" : "subtle"}
                    color="gray"
                    size="compact-sm"
                    justify="space-between"
                    fullWidth
                    rightSection={
                      isSelected ? (
                        <IconCheck size={13} aria-hidden="true" />
                      ) : null
                    }
                    onClick={() => handleToggleOption(opt.id)}
                  >
                    <Badge
                      variant="light"
                      size="sm"
                      color={badgeProps.color}
                      style={badgeProps.style}
                    >
                      {opt.name}
                    </Badge>
                  </Button>
                );
              })}
              {filteredOptions.length === 0 && !trimmedQuery && (
                <Text size="xs" c="dimmed">
                  {t("No options yet")}
                </Text>
              )}
            </Stack>
          )}

          {trimmedQuery && !exactMatchExists && onCreateOption && (
            <Button
              variant="light"
              size="xs"
              leftSection={<IconPlus size={13} aria-hidden="true" />}
              loading={isCreating}
              onClick={() => void handleCreateOption()}
            >
              {t('Create "{{name}}"', { name: trimmedQuery })}
            </Button>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
