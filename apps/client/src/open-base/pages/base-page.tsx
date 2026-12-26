import React from "react";
import { Anchor, Button, Group, Stack, Text, Title } from "@mantine/core";
import { IconAlertTriangle, IconExternalLink } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useParams } from "react-router-dom";
import { buildPageUrl } from "@/features/page/page.utils";
import {
  useOpenBaseController,
  type BasePageProps,
} from "../types/open-base.types";
import { BaseTableSkeleton } from "../components/base-table-skeleton";
import { BaseView } from "../components/base-view";
import viewClasses from "../components/base-view.module.css";

export function BasePage({ pageId: propPageId }: BasePageProps) {
  const { t } = useTranslation();
  const params = useParams<{ pageId?: string }>();
  const resolvedPageId = (propPageId ?? params.pageId ?? "").trim();

  const controller = useOpenBaseController({
    pageId: resolvedPageId,
    embedded: false,
  });

  if (!resolvedPageId) {
    return (
      <div className={`base-page-root ${viewClasses.basePageContainer}`}>
        <div className={viewClasses.errorBox} role="alert">
          <Stack gap="xs" align="flex-start">
            <Group gap="xs">
              <IconAlertTriangle
                size={18}
                color="var(--mantine-color-red-6)"
                aria-hidden="true"
              />
              <Text fw={600} size="sm">
                {t("Failed to load base")}
              </Text>
            </Group>
            <Button component={Link} to="/home" variant="default" size="xs">
              {t("Go to homepage")}
            </Button>
          </Stack>
        </div>
      </div>
    );
  }

  if (controller.isLoadingBase && !controller.base) {
    return (
      <div className={`base-page-root ${viewClasses.basePageContainer}`}>
        <BaseTableSkeleton rows={4} columns={4} />
      </div>
    );
  }

  if (controller.isBaseError || !controller.base) {
    return (
      <div className={`base-page-root ${viewClasses.basePageContainer}`}>
        <div className={viewClasses.errorBox} role="alert">
          <Stack gap="xs" align="flex-start">
            <Group gap="xs">
              <IconAlertTriangle
                size={18}
                color="var(--mantine-color-red-6)"
                aria-hidden="true"
              />
              <Text fw={600} size="sm">
                {t("Failed to load base")}
              </Text>
            </Group>
            {controller.baseError?.message && (
              <Text size="xs" c="dimmed">
                {controller.baseError.message}
              </Text>
            )}
            <Button
              variant="default"
              size="xs"
              onClick={() => void controller.refetchAll()}
            >
              {t("Try again")}
            </Button>
          </Stack>
        </div>
      </div>
    );
  }

  const { page, permissions } = controller.base;

  // If a non-base page is opened at /base/:pageId, redirect to its canonical document URL
  if ((page as { isBase?: boolean }).isBase === false && page.spaceSlug) {
    const targetUrl = buildPageUrl(
      page.spaceSlug,
      page.slugId,
      page.title ?? undefined,
    );
    return <Navigate to={targetUrl} replace />;
  }

  const displayTitle = page.title?.trim() || t("Untitled base");
  const spacePageUrl = page.spaceSlug
    ? buildPageUrl(page.spaceSlug, page.slugId, page.title ?? undefined)
    : null;

  return (
    <div className={`base-page-root ${viewClasses.basePageContainer}`}>
      <BaseView
        pageId={page.id}
        editable={permissions.canEdit}
        embedded={false}
        controller={controller}
        titleSlot={
          <Group justify="space-between" align="center" py={6}>
            <Group gap="xs" align="center">
              {page.icon && <span aria-hidden="true">{page.icon}</span>}
              <Title order={1} size="h2">
                {displayTitle}
              </Title>
            </Group>
            {spacePageUrl && (
              <Anchor
                component={Link}
                to={spacePageUrl}
                size="xs"
                c="dimmed"
                style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
              >
                <span>{t("Open as page")}</span>
                <IconExternalLink size={12} aria-hidden="true" />
              </Anchor>
            )}
          </Group>
        }
      />
    </div>
  );
}

export default BasePage;
