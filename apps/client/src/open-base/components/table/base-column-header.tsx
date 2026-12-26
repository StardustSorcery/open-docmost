import React, { useState } from "react";
import {
  ActionIcon,
  Badge,
  Button,
  Divider,
  Group,
  Popover,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import {
  IconArrowDown,
  IconArrowLeft,
  IconArrowRight,
  IconArrowUp,
  IconEyeOff,
  IconLock,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import {
  BASE_OPTION_COLORS,
  type BaseDateFormat,
  type BaseFormulaResultFormat,
  type BaseNumberFormat,
  type BaseOptionColor,
  type BasePropertyType,
  type BaseSelectOption,
  type BaseSortDirection,
  type BaseStatusGroupKey,
  type BaseTimeFormat,
  type DatePropertyOptions,
  type FormulaPropertyOptions,
  type IBasePageSummary,
  type IBaseProperty,
  type NumberPropertyOptions,
  type PagePropertyOptions,
  type PersonPropertyOptions,
  type RelationPropertyOptions,
  type StatusPropertyOptions,
  type TextPropertyOptions,
  type UpdateBasePropertyInput,
} from "../../types/open-base.types";
import {
  generateClientChoiceId,
  getDefaultTypeOptionsForType,
  getOptionStatusGroupKey,
  getPropertyChoiceOptions,
  isImeComposing,
  OPTION_COLOR_LABELS,
  pickNextOptionColor,
  PROPERTY_TYPE_META,
  SYSTEM_PROPERTY_TYPES,
  USER_CREATABLE_PROPERTY_TYPES,
} from "../base-utils";
import { validateFormulaSyntax } from "../formula-syntax-helper";
import classes from "./base-table.module.css";

export interface BaseColumnHeaderProps {
  property: IBaseProperty;
  allProperties: IBaseProperty[];
  basePages: IBasePageSummary[];
  currentBaseId: string;
  width: number;
  sortDirection?: BaseSortDirection;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  editable: boolean;
  onUpdateProperty: (
    input: Omit<UpdateBasePropertyInput, "pageId">,
  ) => Promise<unknown> | void;
  onDeleteProperty: (propertyId: string) => Promise<unknown> | void;
  onMoveColumn: (propertyId: string, direction: "left" | "right") => void;
  onHideColumn: (propertyId: string) => void;
  onSortColumn: (propertyId: string, direction: BaseSortDirection) => void;
  onResizeColumn: (propertyId: string, width: number, commit: boolean) => void;
}

export function BaseColumnHeader({
  property,
  allProperties,
  basePages,
  currentBaseId,
  width,
  sortDirection,
  canMoveLeft,
  canMoveRight,
  editable,
  onUpdateProperty,
  onDeleteProperty,
  onMoveColumn,
  onHideColumn,
  onSortColumn,
  onResizeColumn,
}: BaseColumnHeaderProps) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  const [draftName, setDraftName] = useState(property.name);
  const [newOptionName, setNewOptionName] = useState("");
  const [isResizing, setIsResizing] = useState(false);

  const formulaOptions = property.typeOptions as FormulaPropertyOptions | null;
  const [draftFormula, setDraftFormula] = useState(
    formulaOptions?.expression ?? "",
  );
  const [draftFormulaFormat, setDraftFormulaFormat] =
    useState<BaseFormulaResultFormat>(formulaOptions?.resultFormat ?? "auto");

  const handleOpenPopover = (nextOpened: boolean) => {
    setOpened(nextOpened);
    if (nextOpened) {
      setDraftName(property.name);
      if (property.type === "formula") {
        const fOpts = property.typeOptions as FormulaPropertyOptions | null;
        setDraftFormula(fOpts?.expression ?? "");
        setDraftFormulaFormat(fOpts?.resultFormat ?? "auto");
      }
    }
  };

  const meta = PROPERTY_TYPE_META[property.type] ?? PROPERTY_TYPE_META.text;
  const IconComp = meta.icon;

  const ariaSort: "ascending" | "descending" | undefined =
    sortDirection === "asc"
      ? "ascending"
      : sortDirection === "desc"
        ? "descending"
        : undefined;

  const commitName = () => {
    if (!editable) return;
    const trimmed = draftName.trim();
    if (!trimmed) {
      setDraftName(property.name);
      return;
    }
    if (trimmed !== property.name) {
      void onUpdateProperty({
        propertyId: property.id,
        name: trimmed,
      });
    }
  };

  const handleTypeChange = (nextType: BasePropertyType) => {
    if (!editable || property.isPrimary || nextType === property.type) return;
    const defaultTypeOptions = getDefaultTypeOptionsForType(
      nextType,
      property.typeOptions,
      currentBaseId,
    );
    void onUpdateProperty({
      propertyId: property.id,
      type: nextType,
      typeOptions: defaultTypeOptions,
    });
  };

  const choiceOptions = getPropertyChoiceOptions(property);

  const updateChoices = (
    nextOptions: BaseSelectOption[],
    statusGroupAssignments?: Record<string, BaseStatusGroupKey>,
  ) => {
    if (!editable) return;
    if (property.type === "status") {
      const prevStatus = property.typeOptions as StatusPropertyOptions | null;
      const existingGroups = prevStatus?.groups ?? [
        { key: "todo" as const, name: "To-do", optionIds: [] },
        { key: "in_progress" as const, name: "In progress", optionIds: [] },
        { key: "complete" as const, name: "Complete", optionIds: [] },
      ];
      const validIds = new Set(nextOptions.map((o) => o.id));
      const nextGroups = existingGroups.map((g) => ({
        ...g,
        optionIds: g.optionIds.filter((id) => validIds.has(id)),
      }));

      for (const opt of nextOptions) {
        const desiredGroup = statusGroupAssignments?.[opt.id];
        if (desiredGroup) {
          for (const g of nextGroups) {
            g.optionIds = g.optionIds.filter((id) => id !== opt.id);
            if (g.key === desiredGroup) {
              g.optionIds.push(opt.id);
            }
          }
        } else if (!nextGroups.some((g) => g.optionIds.includes(opt.id))) {
          nextGroups[0]?.optionIds.push(opt.id);
        }
      }

      void onUpdateProperty({
        propertyId: property.id,
        typeOptions: {
          options: nextOptions,
          groups: nextGroups,
          defaultOptionId:
            prevStatus?.defaultOptionId &&
            validIds.has(prevStatus.defaultOptionId)
              ? prevStatus.defaultOptionId
              : (nextOptions[0]?.id ?? undefined),
        },
      });
    } else {
      void onUpdateProperty({
        propertyId: property.id,
        typeOptions: {
          options: nextOptions,
        },
      });
    }
  };

  const handleAddOption = () => {
    if (!editable) return;
    const trimmed = newOptionName.trim();
    if (!trimmed) return;
    const created: BaseSelectOption = {
      id: generateClientChoiceId(),
      name: trimmed,
      color: pickNextOptionColor(choiceOptions.length),
    };
    updateChoices([...choiceOptions, created]);
    setNewOptionName("");
  };

  const formulaValidation =
    property.type === "formula"
      ? validateFormulaSyntax(draftFormula, allProperties, property.id, t)
      : { valid: true as const, referencedPropertyIds: [] };

  const handleSaveFormula = () => {
    if (!editable || !formulaValidation.valid) return;
    void onUpdateProperty({
      propertyId: property.id,
      typeOptions: {
        ...(formulaOptions ?? {}),
        expression: draftFormula,
        resultFormat: draftFormulaFormat,
      },
    });
  };

  const handleResizeMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = width;
    let latestWidth = startWidth;
    setIsResizing(true);

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startX;
      latestWidth = Math.min(800, Math.max(80, Math.round(startWidth + delta)));
      onResizeColumn(property.id, latestWidth, false);
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      onResizeColumn(property.id, latestWidth, true);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  const numberOpts = property.typeOptions as NumberPropertyOptions | null;
  const dateOpts = property.typeOptions as DatePropertyOptions | null;
  const textOpts = property.typeOptions as TextPropertyOptions | null;
  const entityOpts = property.typeOptions as
    | PersonPropertyOptions
    | PagePropertyOptions
    | null;
  const relationOpts = property.typeOptions as RelationPropertyOptions | null;

  const availableBaseTargets = [
    { id: currentBaseId, label: t("This base (self-relation)") },
    ...basePages
      .filter((p) => p.isBase && p.id !== currentBaseId)
      .map((p) => ({
        id: p.id,
        label: p.title || p.slugId,
      })),
  ];

  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      style={{ width, minWidth: width, maxWidth: width }}
    >
      <div className={classes.headerInner}>
        <Popover
          opened={opened}
          onChange={handleOpenPopover}
          position="bottom-start"
          width={310}
          withinPortal
          hideDetached={false}
          shadow="md"
        >
          <Popover.Target>
            <button
              type="button"
              className={classes.headerButton}
              onClick={() => handleOpenPopover(!opened)}
            >
              <IconComp size={14} aria-hidden="true" />
              <span className={classes.headerName}>{property.name}</span>
              {property.isPrimary && <IconLock size={12} aria-hidden="true" />}
              {sortDirection === "asc" && (
                <IconArrowUp size={13} aria-hidden="true" />
              )}
              {sortDirection === "desc" && (
                <IconArrowDown size={13} aria-hidden="true" />
              )}
            </button>
          </Popover.Target>

          <Popover.Dropdown>
            {!editable ? (
              <Stack gap="xs">
                <Text size="sm" fw={600}>
                  {property.name}
                </Text>
                <Badge variant="light" color="gray" size="xs">
                  {t(meta.label)}
                </Badge>
                {property.type === "formula" && formulaOptions?.expression && (
                  <Text
                    size="xs"
                    c="dimmed"
                    style={{
                      fontFamily: "var(--mantine-font-family-monospace)",
                    }}
                  >
                    {formulaOptions.expression}
                  </Text>
                )}
              </Stack>
            ) : (
              <Stack gap="xs" style={{ maxHeight: 440, overflowY: "auto" }}>
                <TextInput
                  size="xs"
                  label={t("Property name")}
                  aria-label={t("Property name")}
                  value={draftName}
                  onChange={(e) => setDraftName(e.currentTarget.value)}
                  onBlur={commitName}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (isImeComposing(e)) return;
                      commitName();
                    }
                  }}
                />

                <div>
                  <Text size="xs" fw={500} mb={4}>
                    {t("Property type")}
                  </Text>
                  <select
                    aria-label={t("Property type")}
                    className={classes.inlineInput}
                    disabled={property.isPrimary}
                    value={property.type}
                    onChange={(e) =>
                      handleTypeChange(e.target.value as BasePropertyType)
                    }
                  >
                    <optgroup label={t("Properties")}>
                      {USER_CREATABLE_PROPERTY_TYPES.map((typeKey) => (
                        <option key={typeKey} value={typeKey}>
                          {t(PROPERTY_TYPE_META[typeKey].label)}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label={t("System")}>
                      {SYSTEM_PROPERTY_TYPES.map((typeKey) => (
                        <option key={typeKey} value={typeKey}>
                          {t(PROPERTY_TYPE_META[typeKey].label)}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>

                {/* Type-specific settings */}
                {property.type === "text" && !property.isPrimary && (
                  <Switch
                    size="xs"
                    label={t("Long text")}
                    checked={Boolean(textOpts?.multiline)}
                    onChange={(e) =>
                      void onUpdateProperty({
                        propertyId: property.id,
                        typeOptions: {
                          ...textOpts,
                          multiline: e.currentTarget.checked,
                        },
                      })
                    }
                  />
                )}

                {property.type === "number" && (
                  <Stack gap={6}>
                    <div>
                      <Text size="xs" fw={500} mb={2}>
                        {t("Number format")}
                      </Text>
                      <select
                        aria-label={t("Number format")}
                        className={classes.inlineInput}
                        value={numberOpts?.format ?? "plain"}
                        onChange={(e) =>
                          void onUpdateProperty({
                            propertyId: property.id,
                            typeOptions: {
                              ...numberOpts,
                              format: e.target.value as BaseNumberFormat,
                            },
                          })
                        }
                      >
                        <option value="plain">{t("Plain")}</option>
                        <option value="commas">
                          {t("Number with commas")}
                        </option>
                        <option value="percent">{t("Percent")}</option>
                        <option value="currency">{t("Currency")}</option>
                      </select>
                    </div>

                    {numberOpts?.format === "currency" && (
                      <div>
                        <Text size="xs" fw={500} mb={2}>
                          {t("Currency")}
                        </Text>
                        <select
                          aria-label={t("Currency")}
                          className={classes.inlineInput}
                          value={numberOpts?.currencyCode ?? "USD"}
                          onChange={(e) =>
                            void onUpdateProperty({
                              propertyId: property.id,
                              typeOptions: {
                                ...numberOpts,
                                currencyCode: e.target.value,
                              },
                            })
                          }
                        >
                          {["USD", "EUR", "GBP", "JPY", "CAD", "AUD"].map(
                            (code) => (
                              <option key={code} value={code}>
                                {code}
                              </option>
                            ),
                          )}
                        </select>
                      </div>
                    )}

                    <div>
                      <Text size="xs" fw={500} mb={2}>
                        {t("Decimal places")}
                      </Text>
                      <select
                        aria-label={t("Decimal places")}
                        className={classes.inlineInput}
                        value={
                          numberOpts?.precision !== undefined
                            ? String(numberOpts.precision)
                            : "auto"
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          void onUpdateProperty({
                            propertyId: property.id,
                            typeOptions: {
                              ...numberOpts,
                              precision:
                                val === "auto" ? undefined : Number(val),
                            },
                          });
                        }}
                      >
                        <option value="auto">{t("Auto")}</option>
                        <option value="0">0</option>
                        <option value="1">1</option>
                        <option value="2">2</option>
                        <option value="3">3</option>
                        <option value="4">4</option>
                      </select>
                    </div>
                  </Stack>
                )}

                {(property.type === "select" ||
                  property.type === "multi_select" ||
                  property.type === "status") && (
                  <Stack gap={6}>
                    <Text size="xs" fw={600}>
                      {t("Options")}
                    </Text>
                    <Stack gap={4}>
                      {choiceOptions.map((opt) => {
                        const groupKey = getOptionStatusGroupKey(
                          property,
                          opt.id,
                        );
                        return (
                          <Group key={opt.id} gap={4} wrap="nowrap">
                            <input
                              type="text"
                              aria-label={t("Option {{name}} label", {
                                name: opt.name,
                              })}
                              className={classes.inlineInput}
                              defaultValue={opt.name}
                              onBlur={(e) => {
                                const trimmed = e.target.value.trim();
                                if (trimmed && trimmed !== opt.name) {
                                  updateChoices(
                                    choiceOptions.map((o) =>
                                      o.id === opt.id
                                        ? { ...o, name: trimmed }
                                        : o,
                                    ),
                                  );
                                }
                              }}
                            />
                            <select
                              aria-label={t("Option {{name}} color", {
                                name: opt.name,
                              })}
                              className={classes.inlineInput}
                              style={{ width: 82 }}
                              value={opt.color}
                              onChange={(e) =>
                                updateChoices(
                                  choiceOptions.map((o) =>
                                    o.id === opt.id
                                      ? {
                                          ...o,
                                          color: e.target
                                            .value as BaseOptionColor,
                                        }
                                      : o,
                                  ),
                                )
                              }
                            >
                              {BASE_OPTION_COLORS.map((c) => (
                                <option key={c} value={c}>
                                  {t(OPTION_COLOR_LABELS[c])}
                                </option>
                              ))}
                            </select>
                            {property.type === "status" && (
                              <select
                                aria-label={t("Option {{name}} status group", {
                                  name: opt.name,
                                })}
                                className={classes.inlineInput}
                                style={{ width: 92 }}
                                value={groupKey ?? "todo"}
                                onChange={(e) =>
                                  updateChoices(choiceOptions, {
                                    [opt.id]: e.target
                                      .value as BaseStatusGroupKey,
                                  })
                                }
                              >
                                <option value="todo">{t("To-do")}</option>
                                <option value="in_progress">
                                  {t("In progress")}
                                </option>
                                <option value="complete">
                                  {t("Complete")}
                                </option>
                              </select>
                            )}
                            <ActionIcon
                              variant="subtle"
                              color="red"
                              size="xs"
                              aria-label={t("Delete option {{name}}", {
                                name: opt.name,
                              })}
                              disabled={
                                property.type === "status" &&
                                choiceOptions.length <= 1
                              }
                              onClick={() =>
                                updateChoices(
                                  choiceOptions.filter((o) => o.id !== opt.id),
                                )
                              }
                            >
                              <IconTrash size={12} aria-hidden="true" />
                            </ActionIcon>
                          </Group>
                        );
                      })}
                    </Stack>

                    <Group gap={4} wrap="nowrap">
                      <TextInput
                        size="xs"
                        style={{ flex: 1 }}
                        placeholder={t("Add option")}
                        aria-label={t("New option name")}
                        value={newOptionName}
                        onChange={(e) =>
                          setNewOptionName(e.currentTarget.value)
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            if (isImeComposing(e)) return;
                            handleAddOption();
                          }
                        }}
                      />
                      <Button
                        variant="light"
                        size="xs"
                        onClick={handleAddOption}
                      >
                        {t("Add")}
                      </Button>
                    </Group>
                  </Stack>
                )}

                {property.type === "date" && (
                  <Stack gap={6}>
                    <Switch
                      size="xs"
                      label={t("Include time")}
                      checked={Boolean(dateOpts?.includeTime)}
                      onChange={(e) =>
                        void onUpdateProperty({
                          propertyId: property.id,
                          typeOptions: {
                            ...dateOpts,
                            includeTime: e.currentTarget.checked,
                          },
                        })
                      }
                    />
                    <div>
                      <Text size="xs" fw={500} mb={2}>
                        {t("Date format")}
                      </Text>
                      <select
                        aria-label={t("Date format")}
                        className={classes.inlineInput}
                        value={dateOpts?.dateFormat ?? "iso"}
                        onChange={(e) =>
                          void onUpdateProperty({
                            propertyId: property.id,
                            typeOptions: {
                              ...dateOpts,
                              dateFormat: e.target.value as BaseDateFormat,
                            },
                          })
                        }
                      >
                        <option value="iso">YYYY-MM-DD</option>
                        <option value="us">MM/DD/YYYY</option>
                        <option value="eu">DD/MM/YYYY</option>
                        <option value="friendly">{t("Friendly")}</option>
                      </select>
                    </div>
                    {dateOpts?.includeTime && (
                      <div>
                        <Text size="xs" fw={500} mb={2}>
                          {t("Time format")}
                        </Text>
                        <select
                          aria-label={t("Time format")}
                          className={classes.inlineInput}
                          value={dateOpts?.timeFormat ?? "24h"}
                          onChange={(e) =>
                            void onUpdateProperty({
                              propertyId: property.id,
                              typeOptions: {
                                ...dateOpts,
                                timeFormat: e.target.value as BaseTimeFormat,
                              },
                            })
                          }
                        >
                          <option value="24h">{t("24-hour")}</option>
                          <option value="12h">{t("12-hour")}</option>
                        </select>
                      </div>
                    )}
                  </Stack>
                )}

                {(property.type === "person" || property.type === "page") && (
                  <Switch
                    size="xs"
                    label={
                      property.type === "person"
                        ? t("Allow multiple people")
                        : t("Allow multiple pages")
                    }
                    checked={entityOpts?.allowMultiple !== false}
                    onChange={(e) =>
                      void onUpdateProperty({
                        propertyId: property.id,
                        typeOptions: {
                          ...entityOpts,
                          allowMultiple: e.currentTarget.checked,
                        },
                      })
                    }
                  />
                )}

                {property.type === "relation" && (
                  <Stack gap={6}>
                    <div>
                      <Text size="xs" fw={500} mb={2}>
                        {t("Target base")}
                      </Text>
                      <select
                        aria-label={t("Target base")}
                        className={classes.inlineInput}
                        value={relationOpts?.targetPageId ?? currentBaseId}
                        onChange={(e) =>
                          void onUpdateProperty({
                            propertyId: property.id,
                            typeOptions: {
                              ...(relationOpts ?? {}),
                              targetPageId: e.target.value,
                            },
                          })
                        }
                      >
                        {availableBaseTargets.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <Switch
                      size="xs"
                      label={t("Allow multiple")}
                      checked={relationOpts?.allowMultiple !== false}
                      onChange={(e) =>
                        void onUpdateProperty({
                          propertyId: property.id,
                          typeOptions: {
                            ...(relationOpts ?? {
                              targetPageId: currentBaseId,
                            }),
                            allowMultiple: e.currentTarget.checked,
                          },
                        })
                      }
                    />
                    <Switch
                      size="xs"
                      label={t("Two-way relation")}
                      checked={Boolean(
                        (
                          relationOpts as
                            | (RelationPropertyOptions & { twoWay?: boolean })
                            | null
                        )?.twoWay || relationOpts?.syncedPropertyId,
                      )}
                      onChange={(e) =>
                        void onUpdateProperty({
                          propertyId: property.id,
                          typeOptions: {
                            ...(relationOpts ?? {
                              targetPageId: currentBaseId,
                            }),
                            twoWay: e.currentTarget.checked,
                          },
                        })
                      }
                    />
                  </Stack>
                )}

                {property.type === "formula" && (
                  <Stack gap={6}>
                    <Textarea
                      size="xs"
                      rows={3}
                      label={t("Edit formula")}
                      aria-label={t("Formula expression")}
                      placeholder='if(prop("Status") == "Done", 100, 0)'
                      value={draftFormula}
                      onChange={(e) => setDraftFormula(e.currentTarget.value)}
                      styles={{
                        input: {
                          fontFamily: "var(--mantine-font-family-monospace)",
                        },
                      }}
                    />

                    {!formulaValidation.valid ? (
                      <Text size="xs" c="red" role="alert">
                        {formulaValidation.code}: {formulaValidation.message}
                      </Text>
                    ) : (
                      <Text size="xs" c="green">
                        {t("Valid formula")}
                      </Text>
                    )}

                    <div>
                      <Text size="xs" c="dimmed" mb={4}>
                        {t("Insert property reference")}:
                      </Text>
                      <Group gap={4} wrap="wrap">
                        {allProperties
                          .filter((p) => p.id !== property.id)
                          .map((p) => {
                            const snippet = `prop("${p.name.replace(/"/g, '\\"')}")`;
                            return (
                              <Button
                                key={p.id}
                                variant="default"
                                size="compact-xs"
                                aria-label={t("Insert {{snippet}}", {
                                  snippet,
                                })}
                                onClick={() =>
                                  setDraftFormula((prev) =>
                                    prev ? `${prev} ${snippet}` : snippet,
                                  )
                                }
                              >
                                {p.name}
                              </Button>
                            );
                          })}
                      </Group>
                    </div>

                    <div>
                      <Text size="xs" fw={500} mb={2}>
                        {t("Result format")}
                      </Text>
                      <select
                        aria-label={t("Result format")}
                        className={classes.inlineInput}
                        value={draftFormulaFormat}
                        onChange={(e) =>
                          setDraftFormulaFormat(
                            e.target.value as BaseFormulaResultFormat,
                          )
                        }
                      >
                        <option value="auto">{t("Auto")}</option>
                        <option value="text">{t("Text")}</option>
                        <option value="number">{t("Number")}</option>
                        <option value="percent">{t("Percent")}</option>
                        <option value="currency">{t("Currency")}</option>
                        <option value="boolean">{t("Boolean")}</option>
                        <option value="date">{t("Date")}</option>
                      </select>
                    </div>

                    <Button
                      size="xs"
                      disabled={!formulaValidation.valid}
                      onClick={handleSaveFormula}
                    >
                      {t("Save formula")}
                    </Button>
                  </Stack>
                )}

                <Divider />

                <Group gap={4} wrap="wrap">
                  <Button
                    variant="subtle"
                    color="gray"
                    size="compact-xs"
                    leftSection={<IconArrowUp size={12} aria-hidden="true" />}
                    onClick={() => {
                      onSortColumn(property.id, "asc");
                      setOpened(false);
                    }}
                  >
                    {t("Ascending")}
                  </Button>
                  <Button
                    variant="subtle"
                    color="gray"
                    size="compact-xs"
                    leftSection={<IconArrowDown size={12} aria-hidden="true" />}
                    onClick={() => {
                      onSortColumn(property.id, "desc");
                      setOpened(false);
                    }}
                  >
                    {t("Descending")}
                  </Button>
                  <Button
                    variant="subtle"
                    color="gray"
                    size="compact-xs"
                    leftSection={<IconArrowLeft size={12} aria-hidden="true" />}
                    disabled={!canMoveLeft}
                    onClick={() => onMoveColumn(property.id, "left")}
                  >
                    {t("Move left")}
                  </Button>
                  <Button
                    variant="subtle"
                    color="gray"
                    size="compact-xs"
                    leftSection={
                      <IconArrowRight size={12} aria-hidden="true" />
                    }
                    disabled={!canMoveRight}
                    onClick={() => onMoveColumn(property.id, "right")}
                  >
                    {t("Move right")}
                  </Button>
                </Group>

                <Group justify="space-between">
                  <Button
                    variant="subtle"
                    color="gray"
                    size="xs"
                    leftSection={<IconEyeOff size={13} aria-hidden="true" />}
                    disabled={property.isPrimary}
                    onClick={() => {
                      onHideColumn(property.id);
                      setOpened(false);
                    }}
                  >
                    {t("Hide column")}
                  </Button>

                  <Button
                    variant="subtle"
                    color="red"
                    size="xs"
                    leftSection={<IconTrash size={13} aria-hidden="true" />}
                    disabled={property.isPrimary}
                    onClick={() => {
                      setOpened(false);
                      void onDeleteProperty(property.id);
                    }}
                  >
                    {t("Delete property")}
                  </Button>
                </Group>
              </Stack>
            )}
          </Popover.Dropdown>
        </Popover>

        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("Resize {{name}} column", { name: property.name })}
          data-resizing={isResizing ? "true" : "false"}
          className={classes.resizeHandle}
          onMouseDown={handleResizeMouseDown}
        />
      </div>
    </th>
  );
}

export interface BaseAddPropertyHeaderProps {
  currentBaseId: string;
  onCreateProperty: (
    type: BasePropertyType,
    name?: string,
  ) => Promise<unknown> | void;
}

export function BaseAddPropertyHeader({
  onCreateProperty,
}: BaseAddPropertyHeaderProps) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  const [draftName, setDraftName] = useState("");

  const handleSelectType = (type: BasePropertyType) => {
    const trimmed = draftName.trim();
    void onCreateProperty(type, trimmed || undefined);
    setDraftName("");
    setOpened(false);
  };

  return (
    <th scope="col" className={classes.addPropertyHeader}>
      <div className={classes.headerInner} style={{ justifyContent: "center" }}>
        <Popover
          opened={opened}
          onChange={setOpened}
          position="bottom-end"
          width={250}
          withinPortal
          hideDetached={false}
          shadow="md"
        >
          <Popover.Target>
            <ActionIcon
              variant="subtle"
              color="gray"
              size="sm"
              aria-label={t("Add property")}
              onClick={() => setOpened((v) => !v)}
            >
              <IconPlus size={15} aria-hidden="true" />
            </ActionIcon>
          </Popover.Target>
          <Popover.Dropdown>
            <Stack gap="xs" style={{ maxHeight: 380, overflowY: "auto" }}>
              <TextInput
                size="xs"
                placeholder={t("Property name (optional)")}
                aria-label={t("New property name")}
                value={draftName}
                onChange={(e) => setDraftName(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (isImeComposing(e)) return;
                    handleSelectType("text");
                  }
                }}
              />
              <Text size="xs" fw={600} c="dimmed">
                {t("Properties")}
              </Text>
              <Stack gap={2}>
                {USER_CREATABLE_PROPERTY_TYPES.map((typeKey) => {
                  const meta = PROPERTY_TYPE_META[typeKey];
                  const TypeIcon = meta.icon;
                  return (
                    <Button
                      key={typeKey}
                      variant="subtle"
                      color="gray"
                      size="compact-sm"
                      justify="flex-start"
                      fullWidth
                      aria-label={t("Create {{type}} property", {
                        type: t(meta.label),
                      })}
                      leftSection={<TypeIcon size={14} aria-hidden="true" />}
                      onClick={() => handleSelectType(typeKey)}
                    >
                      {t(meta.label)}
                    </Button>
                  );
                })}
              </Stack>

              <Divider />
              <Text size="xs" fw={600} c="dimmed">
                {t("System")}
              </Text>
              <Stack gap={2}>
                {SYSTEM_PROPERTY_TYPES.map((typeKey) => {
                  const meta = PROPERTY_TYPE_META[typeKey];
                  const TypeIcon = meta.icon;
                  return (
                    <Button
                      key={typeKey}
                      variant="subtle"
                      color="gray"
                      size="compact-sm"
                      justify="flex-start"
                      fullWidth
                      aria-label={t("Create {{type}} property", {
                        type: t(meta.label),
                      })}
                      leftSection={<TypeIcon size={14} aria-hidden="true" />}
                      onClick={() => handleSelectType(typeKey)}
                    >
                      {t(meta.label)}
                    </Button>
                  );
                })}
              </Stack>
            </Stack>
          </Popover.Dropdown>
        </Popover>
      </div>
    </th>
  );
}
