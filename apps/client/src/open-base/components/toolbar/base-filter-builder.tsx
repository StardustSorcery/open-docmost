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
import { IconFilter, IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type {
  BaseFilterCondition,
  BaseFilterConjunction,
  BaseFilterOperator,
  IBasePageSummary,
  IBaseProperty,
  IBaseUserSummary,
} from "../../types/open-base.types";
import {
  generateClientFilterId,
  getOperatorsForPropertyType,
  getPropertyChoiceOptions,
} from "../base-utils";
import tableClasses from "../table/base-table.module.css";

export interface BaseFilterBuilderProps {
  properties: IBaseProperty[];
  members: IBaseUserSummary[];
  pages: IBasePageSummary[];
  filters: BaseFilterCondition[];
  filterConjunction: BaseFilterConjunction;
  editable: boolean;
  onChange: (
    nextFilters: BaseFilterCondition[],
    nextConjunction: BaseFilterConjunction,
  ) => void;
}

export function BaseFilterBuilder({
  properties,
  members,
  pages,
  filters,
  filterConjunction,
  editable,
  onChange,
}: BaseFilterBuilderProps) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);

  const propMap = new Map(properties.map((p) => [p.id, p]));

  const handleAddRule = () => {
    if (!editable || properties.length === 0) return;
    const firstProp = properties[0];
    const ops = getOperatorsForPropertyType(firstProp.type);
    const firstOp = ops[0]?.value ?? "contains";
    const defaultValue =
      firstProp.type === "checkbox"
        ? true
        : ops[0]?.valueKind === "none"
          ? null
          : "";

    const nextRule: BaseFilterCondition = {
      id: generateClientFilterId(),
      propertyId: firstProp.id,
      operator: firstOp,
      value: defaultValue,
    };
    onChange([...filters, nextRule], filterConjunction);
  };

  const handleUpdateRule = (
    ruleId: string,
    patch: Partial<BaseFilterCondition>,
  ) => {
    if (!editable) return;
    const next = filters.map((r) => (r.id === ruleId ? { ...r, ...patch } : r));
    onChange(next, filterConjunction);
  };

  const handlePropertyChange = (
    rule: BaseFilterCondition,
    nextPropId: string,
  ) => {
    if (!editable) return;
    const nextProp = propMap.get(nextPropId);
    if (!nextProp) return;
    const ops = getOperatorsForPropertyType(nextProp.type);
    const nextOp = ops[0];
    let defaultVal: BaseFilterCondition["value"] = "";
    if (nextOp?.valueKind === "none") {
      defaultVal = null;
    } else if (nextOp?.valueKind === "boolean") {
      defaultVal = true;
    } else if (nextOp?.valueKind === "multi_choice") {
      defaultVal = [];
    } else if (nextOp?.valueKind === "choice") {
      defaultVal = getPropertyChoiceOptions(nextProp)[0]?.id ?? "";
    }
    handleUpdateRule(rule.id, {
      propertyId: nextProp.id,
      operator: nextOp?.value ?? "contains",
      value: defaultVal,
    });
  };

  const handleOperatorChange = (
    rule: BaseFilterCondition,
    prop: IBaseProperty,
    nextOperator: BaseFilterOperator,
  ) => {
    if (!editable) return;
    const ops = getOperatorsForPropertyType(prop.type);
    const desc = ops.find((o) => o.value === nextOperator);
    let nextValue = rule.value;
    if (desc?.valueKind === "none") {
      nextValue = null;
    } else if (
      desc?.valueKind === "multi_choice" &&
      !Array.isArray(nextValue)
    ) {
      nextValue = typeof nextValue === "string" && nextValue ? [nextValue] : [];
    } else if (
      desc?.valueKind === "boolean" &&
      typeof nextValue !== "boolean"
    ) {
      nextValue = true;
    } else if (Array.isArray(nextValue) && desc?.valueKind !== "multi_choice") {
      nextValue = nextValue[0] ?? "";
    }
    handleUpdateRule(rule.id, {
      operator: nextOperator,
      value: nextValue,
    });
  };

  const handleRemoveRule = (ruleId: string) => {
    if (!editable) return;
    onChange(
      filters.filter((r) => r.id !== ruleId),
      filterConjunction,
    );
  };

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-start"
      width={440}
      withinPortal
      hideDetached={false}
      shadow="md"
    >
      <Popover.Target>
        <Button
          variant={filters.length > 0 ? "light" : "subtle"}
          color={filters.length > 0 ? "blue" : "gray"}
          size="xs"
          leftSection={<IconFilter size={14} aria-hidden="true" />}
          rightSection={
            filters.length > 0 ? (
              <Badge size="xs" variant="filled" color="blue" circle>
                {filters.length}
              </Badge>
            ) : null
          }
          onClick={() => setOpened((v) => !v)}
        >
          {t("Filter")}
        </Button>
      </Popover.Target>

      <Popover.Dropdown>
        <Stack gap="xs">
          <Group justify="space-between" align="center">
            <Text size="xs" fw={600}>
              {t("Filter by")}
            </Text>
            {filters.length > 1 && (
              <select
                aria-label={t("Filter conjunction")}
                className={tableClasses.inlineInput}
                style={{ width: 90 }}
                disabled={!editable}
                value={filterConjunction}
                onChange={(e) =>
                  onChange(filters, e.target.value === "or" ? "or" : "and")
                }
              >
                <option value="and">{t("AND")}</option>
                <option value="or">{t("OR")}</option>
              </select>
            )}
          </Group>

          {filters.length === 0 ? (
            <Text size="xs" c="dimmed">
              {t("No filters applied")}
            </Text>
          ) : (
            <Stack gap="xs">
              {filters.map((rule) => {
                const prop = propMap.get(rule.propertyId) ?? properties[0];
                if (!prop) return null;
                const ops = getOperatorsForPropertyType(prop.type);
                const activeOp =
                  ops.find((o) => o.value === rule.operator) ?? ops[0];
                const choiceOpts = getPropertyChoiceOptions(prop);

                return (
                  <Stack
                    key={rule.id}
                    gap={4}
                    p={6}
                    style={{
                      border:
                        "1px solid light-dark(var(--mantine-color-gray-2), var(--mantine-color-dark-5))",
                      borderRadius: 6,
                    }}
                  >
                    <Group gap={6} wrap="nowrap">
                      <select
                        aria-label={t("Filter property")}
                        className={tableClasses.inlineInput}
                        disabled={!editable}
                        value={prop.id}
                        onChange={(e) =>
                          handlePropertyChange(rule, e.target.value)
                        }
                      >
                        {properties.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label={t("Filter operator")}
                        className={tableClasses.inlineInput}
                        disabled={!editable}
                        value={activeOp?.value ?? rule.operator}
                        onChange={(e) =>
                          handleOperatorChange(
                            rule,
                            prop,
                            e.target.value as BaseFilterOperator,
                          )
                        }
                      >
                        {ops.map((op) => (
                          <option key={op.value} value={op.value}>
                            {t(op.label)}
                          </option>
                        ))}
                      </select>

                      {editable && (
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          size="sm"
                          aria-label={t("Remove filter")}
                          onClick={() => handleRemoveRule(rule.id)}
                        >
                          <IconTrash size={14} aria-hidden="true" />
                        </ActionIcon>
                      )}
                    </Group>

                    {activeOp && activeOp.valueKind !== "none" && (
                      <div>
                        {activeOp.valueKind === "boolean" && (
                          <select
                            aria-label={t("Filter value")}
                            className={tableClasses.inlineInput}
                            disabled={!editable}
                            value={rule.value === false ? "false" : "true"}
                            onChange={(e) =>
                              handleUpdateRule(rule.id, {
                                value: e.target.value === "true",
                              })
                            }
                          >
                            <option value="true">{t("True")}</option>
                            <option value="false">{t("False")}</option>
                          </select>
                        )}

                        {activeOp.valueKind === "choice" && (
                          <select
                            aria-label={t("Filter value")}
                            className={tableClasses.inlineInput}
                            disabled={!editable}
                            value={
                              typeof rule.value === "string" ? rule.value : ""
                            }
                            onChange={(e) =>
                              handleUpdateRule(rule.id, {
                                value: e.target.value,
                              })
                            }
                          >
                            <option value="">{t("No value")}</option>
                            {choiceOpts.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.name}
                              </option>
                            ))}
                          </select>
                        )}

                        {activeOp.valueKind === "multi_choice" && (
                          <Group gap={6} wrap="wrap">
                            {choiceOpts.map((opt) => {
                              const arr = Array.isArray(rule.value)
                                ? rule.value
                                : [];
                              const checked = arr.includes(opt.id);
                              return (
                                <Checkbox
                                  key={opt.id}
                                  size="xs"
                                  label={opt.name}
                                  disabled={!editable}
                                  checked={checked}
                                  onChange={() => {
                                    const nextArr = checked
                                      ? arr.filter((v) => v !== opt.id)
                                      : [...arr, opt.id];
                                    handleUpdateRule(rule.id, {
                                      value: nextArr,
                                    });
                                  }}
                                />
                              );
                            })}
                          </Group>
                        )}

                        {(activeOp.valueKind === "number" ||
                          activeOp.valueKind === "days") && (
                          <input
                            type="number"
                            aria-label={t("Filter value")}
                            className={tableClasses.inlineInput}
                            disabled={!editable}
                            placeholder={
                              activeOp.valueKind === "days" ? "7" : t("Value")
                            }
                            value={
                              typeof rule.value === "number" ||
                              typeof rule.value === "string"
                                ? String(rule.value)
                                : ""
                            }
                            onChange={(e) => {
                              const raw = e.target.value;
                              handleUpdateRule(rule.id, {
                                value: raw === "" ? null : Number(raw),
                              });
                            }}
                          />
                        )}

                        {activeOp.valueKind === "date" && (
                          <input
                            type="date"
                            aria-label={t("Filter value")}
                            className={tableClasses.inlineInput}
                            disabled={!editable}
                            value={
                              typeof rule.value === "string" ? rule.value : ""
                            }
                            onChange={(e) =>
                              handleUpdateRule(rule.id, {
                                value: e.target.value,
                              })
                            }
                          />
                        )}

                        {activeOp.valueKind === "person" && (
                          <select
                            aria-label={t("Filter value")}
                            className={tableClasses.inlineInput}
                            disabled={!editable}
                            value={
                              typeof rule.value === "string" ? rule.value : ""
                            }
                            onChange={(e) =>
                              handleUpdateRule(rule.id, {
                                value: e.target.value,
                              })
                            }
                          >
                            <option value="">{t("Choose a person")}</option>
                            {members.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                        )}

                        {activeOp.valueKind === "page" && (
                          <select
                            aria-label={t("Filter value")}
                            className={tableClasses.inlineInput}
                            disabled={!editable}
                            value={
                              typeof rule.value === "string" ? rule.value : ""
                            }
                            onChange={(e) =>
                              handleUpdateRule(rule.id, {
                                value: e.target.value,
                              })
                            }
                          >
                            <option value="">{t("Choose a page")}</option>
                            {pages.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.title || t("Untitled")}
                              </option>
                            ))}
                          </select>
                        )}

                        {activeOp.valueKind === "text" && (
                          <input
                            type="text"
                            aria-label={t("Filter value")}
                            className={tableClasses.inlineInput}
                            disabled={!editable}
                            placeholder={t("Value")}
                            value={
                              typeof rule.value === "string" ? rule.value : ""
                            }
                            onChange={(e) =>
                              handleUpdateRule(rule.id, {
                                value: e.target.value,
                              })
                            }
                          />
                        )}
                      </div>
                    )}
                  </Stack>
                );
              })}
            </Stack>
          )}

          {editable && (
            <Group justify="space-between">
              <Button
                variant="subtle"
                size="xs"
                leftSection={<IconPlus size={13} aria-hidden="true" />}
                disabled={properties.length === 0}
                onClick={handleAddRule}
              >
                {t("Add filter")}
              </Button>
              {filters.length > 0 && (
                <Button
                  variant="subtle"
                  color="gray"
                  size="xs"
                  onClick={() => onChange([], "and")}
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
