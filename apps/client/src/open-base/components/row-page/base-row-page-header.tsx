import React, { useCallback, useId, useMemo, useState } from "react";
import { Badge, Container, Text } from "@mantine/core";
import {
  IconArrowLeft,
  IconChevronDown,
  IconChevronRight,
  IconTable,
} from "@tabler/icons-react";
import { useAtomValue } from "jotai";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { currentPageEditModeAtom } from "@/features/editor/atoms/editor-atoms";
import {
  buildPageUrl,
  buildPublicSpaceUrl,
  buildSharedPageUrl,
} from "@/features/page/page.utils";
import { userAtom } from "@/features/user/atoms/current-user-atom";
import { PageEditMode } from "@/features/user/types/user.types";
import { useOpenBaseRowPageController } from "../../types/open-base-row-bridge";
import type {
  BaseCellPatchValue,
  BaseRowPageHeaderProps,
  BaseSelectOption,
  IBaseProperty,
  StatusPropertyOptions,
} from "../../types/open-base.types";
import {
  generateClientChoiceId,
  getOrderedProperties,
  getPropertyChoiceOptions,
  pickNextOptionColor,
  PROPERTY_TYPE_META,
} from "../base-utils";
import { BaseCellRenderer } from "../cells/base-cell-renderer";
import classes from "./base-row-page-header.module.css";

/**
 * Full-page Database Row Header & Collapsible Properties Panel mounted above
 * `<FullEditor />` (`page.tsx`) and `<ReadonlyPageEditor />` (`shared-page.tsx`,
 * `public-space-page.tsx`) whenever a page has a `parentPageId`.
 * Returns `null` with zero layout shift when `found !== true`.
 */
export function BaseRowPageHeader({
  bodyPageId,
  editable = false,
  publicContext,
  variant = "app",
}: BaseRowPageHeaderProps) {
  const { t } = useTranslation();
  const panelId = useId();
  const [expanded, setExpanded] = useState(true);

  const user = useAtomValue(userAtom);
  const currentPageEditMode = useAtomValue(currentPageEditModeAtom);

  const controller = useOpenBaseRowPageController({
    bodyPageId,
    editable,
    publicContext,
  });

  const data = controller.data;
  const basePage = data?.found ? data.basePage : undefined;
  const row = data?.found ? data.row : undefined;
  const properties = data?.found ? (data.properties ?? []) : [];

  const { orderedAll, primaryProperty } = useMemo(
    () => getOrderedProperties(properties),
    [properties],
  );
  const nonPrimaryProperties = useMemo(
    () => orderedAll.filter((p) => !p.isPrimary),
    [orderedAll],
  );

  const effectiveEditable =
    Boolean(editable) && Boolean(data?.permissions?.canEdit);

  const handleUpdateCell = useCallback(
    (rowId: string, propertyId: string, value: BaseCellPatchValue) => {
      if (!effectiveEditable || !basePage) return;
      return controller.updateRowCells(basePage.id, rowId, {
        [propertyId]: value,
      });
    },
    [effectiveEditable, basePage, controller],
  );

  const handleCreateChoiceOption = useCallback(
    async (
      property: IBaseProperty,
      optionName: string,
    ): Promise<BaseSelectOption | null> => {
      if (!effectiveEditable || !basePage) return null;
      const existing = getPropertyChoiceOptions(property);
      const newOpt: BaseSelectOption = {
        id: generateClientChoiceId(),
        name: optionName.trim(),
        color: pickNextOptionColor(existing.length),
      };
      const nextOptions = [...existing, newOpt];

      if (property.type === "status") {
        const prevStatus = property.typeOptions as StatusPropertyOptions | null;
        const groups = (prevStatus?.groups ?? []).map((g, idx) =>
          idx === 0 ? { ...g, optionIds: [...g.optionIds, newOpt.id] } : g,
        );
        await controller.updateProperty({
          pageId: basePage.id,
          propertyId: property.id,
          typeOptions: {
            options: nextOptions,
            groups,
            defaultOptionId: prevStatus?.defaultOptionId ?? newOpt.id,
          },
        });
      } else {
        await controller.updateProperty({
          pageId: basePage.id,
          propertyId: property.id,
          typeOptions: {
            options: nextOptions,
          },
        });
      }
      return newOpt;
    },
    [effectiveEditable, basePage, controller],
  );

  if (
    controller.isLoading ||
    controller.isError ||
    !data?.found ||
    !basePage ||
    !row
  ) {
    return null;
  }

  const baseTitle = basePage.title?.trim() || t("Untitled base");

  let parentBaseUrl: string;
  if (publicContext?.shareId) {
    parentBaseUrl = buildSharedPageUrl({
      shareId: publicContext.shareId,
      pageSlugId: basePage.slugId,
      pageTitle: basePage.title ?? undefined,
    });
  } else if (publicContext?.spaceSlug) {
    parentBaseUrl = buildPublicSpaceUrl({
      spaceSlug: publicContext.spaceSlug,
      pageSlugId: basePage.slugId,
      pageTitle: basePage.title ?? undefined,
    });
  } else {
    parentBaseUrl = buildPageUrl(
      basePage.spaceSlug as string,
      basePage.slugId,
      basePage.title ?? undefined,
    );
  }

  const fullPageWidth = Boolean(user?.settings?.preferences?.fullPageWidth);
  const editorToolbarEnabled = Boolean(
    user?.settings?.preferences?.editorToolbar,
  );
  const isFixedToolbarActive =
    variant === "app" &&
    editorToolbarEnabled &&
    Boolean(editable) &&
    currentPageEditMode === PageEditMode.Edit;

  const content = (
    <>
      <div className={classes.topBar}>
        <Link to={parentBaseUrl} className={classes.backPill}>
          <IconArrowLeft size={14} aria-hidden="true" />
          {basePage.icon ? (
            <span aria-hidden="true">{basePage.icon}</span>
          ) : (
            <IconTable size={14} aria-hidden="true" />
          )}
          <span>{t("Back to {{baseTitle}}", { baseTitle })}</span>
        </Link>

        {nonPrimaryProperties.length > 0 && (
          <button
            type="button"
            className={classes.toggleButton}
            aria-expanded={expanded}
            aria-controls={panelId}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? (
              <IconChevronDown size={14} aria-hidden="true" />
            ) : (
              <IconChevronRight size={14} aria-hidden="true" />
            )}
            <span>
              {expanded ? t("Hide properties") : t("Show properties")}
            </span>
            <Badge variant="light" color="gray" size="xs">
              {nonPrimaryProperties.length}
            </Badge>
          </button>
        )}
      </div>

      {expanded && nonPrimaryProperties.length > 0 && (
        <section
          id={panelId}
          aria-label={t("Row properties")}
          className={classes.propertiesCard}
        >
          {nonPrimaryProperties.map((prop) => {
            const meta =
              PROPERTY_TYPE_META[prop.type] ?? PROPERTY_TYPE_META.text;
            const IconComp = meta.icon;
            return (
              <div key={prop.id} className={classes.propertyRow}>
                <div className={classes.propertyLabel}>
                  <IconComp size={15} aria-hidden="true" />
                  <Text size="xs" fw={500} truncate>
                    {prop.name}
                  </Text>
                </div>
                <div>
                  <BaseCellRenderer
                    row={row}
                    property={prop}
                    primaryProperty={primaryProperty}
                    editable={effectiveEditable}
                    inDrawer
                    wrapCells
                    members={data.workspaceMembers ?? []}
                    pages={data.candidatePages ?? []}
                    relationTitles={data.relationTitles ?? {}}
                    presencePeers={controller.presencePeers}
                    onUpdateCell={handleUpdateCell}
                    onCreateOption={handleCreateChoiceOption}
                    onFocusCell={(rId, pId) =>
                      controller.broadcastPresence(rId, pId)
                    }
                    onBlurCell={() => controller.broadcastPresence(null, null)}
                  />
                </div>
              </div>
            );
          })}
        </section>
      )}
    </>
  );

  if (variant === "public") {
    return (
      <div className={classes.publicRoot} data-base-row-page-header="public">
        {content}
      </div>
    );
  }

  return (
    <div
      className={classes.appRoot}
      data-base-row-page-header="app"
      data-fixed-toolbar-active={isFixedToolbarActive ? "true" : "false"}
    >
      <Container fluid={fullPageWidth} size={!fullPageWidth && 900}>
        <div className={classes.appInner}>{content}</div>
      </Container>
    </div>
  );
}
