import React from "react";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BasePageDefault, { BasePage } from "./base-page";
import {
  createMockController,
  createSampleBaseInfo,
  installDomMocks,
  renderWithBaseProviders,
} from "../components/test-utils";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      if (!opts) return key;
      return Object.entries(opts).reduce(
        (acc, [k, v]) =>
          acc.replace(new RegExp(`{{\\s*${k}\\s*}}`, "g"), String(v)),
        key,
      );
    },
  }),
}));

describe("BasePage", () => {
  beforeEach(installDomMocks);
  afterEach(cleanup);

  it("exports both named BasePage and default export", () => {
    expect(BasePage).toBeDefined();
    expect(BasePageDefault).toBe(BasePage);
  });

  it("renders loading skeleton while loading base", () => {
    const controller = createMockController({
      base: null,
      isLoadingBase: true,
    });

    renderWithBaseProviders(<BasePage />, {
      initialEntries: ["/base/page-base-1"],
      routePath: "/base/:pageId",
      controller,
    });

    expect(screen.getByRole("status", { name: "Loading base" })).toBeTruthy();
  });

  it("renders error state when base fails to load and retries via refetchAll", () => {
    const controller = createMockController({
      base: null,
      isLoadingBase: false,
      isBaseError: true,
      baseError: new Error("Base not found"),
    });

    renderWithBaseProviders(<BasePage />, {
      initialEntries: ["/base/missing-id"],
      routePath: "/base/:pageId",
      controller,
    });

    expect(screen.getByText("Failed to load base")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(controller.refetchAll).toHaveBeenCalledTimes(1);
  });

  it("renders full-page BaseView with base title and honors permissions.canEdit", () => {
    const base = createSampleBaseInfo({
      permissions: { canView: true, canEdit: false },
    });
    const controller = createMockController({ base });

    renderWithBaseProviders(<BasePage />, {
      initialEntries: ["/base/page-base-1"],
      routePath: "/base/:pageId",
      controller,
    });

    expect(
      screen.getByRole("heading", { name: "Product Roadmap" }),
    ).toBeTruthy();
    expect(screen.getByRole("table")).toBeTruthy();
    // Read-only permissions hide mutation controls
    expect(screen.queryByRole("button", { name: "Add property" })).toBeNull();
  });

  it("redirects non-base page to its canonical space document route and handles empty pageId gracefully", () => {
    const nonBaseInfo = createSampleBaseInfo();
    (nonBaseInfo.page as unknown as { isBase: boolean }).isBase = false;
    const redirectCtrl = createMockController({ base: nonBaseInfo });

    const { unmount } = renderWithBaseProviders(
      <BasePage pageId="page-doc-1" />,
      {
        initialEntries: ["/base/page-doc-1"],
        controller: redirectCtrl,
      },
    );

    expect(screen.getByTestId("router-location").textContent).toBe(
      "/s/engineering/p/product-roadmap-base123456",
    );
    unmount();

    const emptyCtrl = createMockController({ base: null });
    renderWithBaseProviders(<BasePage pageId="" />, {
      initialEntries: ["/base"],
      controller: emptyCtrl,
    });
    expect(screen.getByText("Failed to load base")).toBeTruthy();
  });
});
