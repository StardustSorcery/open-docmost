import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  IBaseCreateResponse,
  IBaseInfoResponse,
  IBasePropertyMutationResponse,
  IBaseRowByBodyPageResponse,
  IBaseRowEnsurePageResponse,
  IBaseRowMutationResponse,
  IBaseRowPageContentResponse,
  IBaseRowsDeleteResponse,
  IBaseRowsQueryResponse,
  IBaseViewMutationResponse,
} from "../types/open-base.types";
import {
  convertPageToBase,
  createBase,
  createBaseProperty,
  createBaseRow,
  createBaseView,
  deleteBaseProperty,
  deleteBaseRows,
  deleteBaseView,
  downloadBaseCsv,
  ensureBaseRowPage,
  exportBaseCsv,
  extractCsvFileName,
  getBaseInfo,
  getBaseRowByBodyPage,
  getBaseRowPageContent,
  moveBaseProperty,
  moveBaseRow,
  queryBaseRows,
  updateBaseProperty,
  updateBaseRowCells,
  updateBaseView,
} from "./base-api.service";

const apiMocks = vi.hoisted(() => ({
  post: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  default: {
    post: apiMocks.post,
  },
}));

describe("base-api.service", () => {
  beforeEach(() => {
    apiMocks.post.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("unwraps standard TransformHttpResponseInterceptor { data, status } envelopes once across JSON endpoints", async () => {
    const createdPayload: IBaseCreateResponse = {
      id: "page-1",
      slugId: "abc1234567",
      spaceId: "space-1",
      parentPageId: null,
      title: "Roadmap",
      icon: null,
      isBase: true,
      baseSchemaVersion: 1,
      defaultViewId: "view-1",
      properties: [],
      views: [],
    };
    apiMocks.post.mockResolvedValueOnce({
      data: createdPayload,
      success: true,
      status: 200,
    });

    const created = await createBase({
      spaceId: "space-1",
      title: "Roadmap",
      template: "table",
    });

    expect(apiMocks.post).toHaveBeenCalledWith("/bases/create", {
      spaceId: "space-1",
      title: "Roadmap",
      template: "table",
    });
    expect(created).toEqual(createdPayload);

    apiMocks.post.mockResolvedValueOnce({
      data: createdPayload,
      success: true,
      status: 200,
    });
    const converted = await convertPageToBase({
      pageId: "page-1",
      template: "kanban",
    });
    expect(apiMocks.post).toHaveBeenCalledWith("/bases/convert", {
      pageId: "page-1",
      template: "kanban",
    });
    expect(converted).toEqual(createdPayload);
  });

  it("calls /bases/info and omits blank publicContext strings", async () => {
    const infoPayload: IBaseInfoResponse = {
      page: {
        id: "page-1",
        slugId: "abc1234567",
        title: "Tasks",
        icon: null,
        spaceId: "space-1",
        parentPageId: null,
        isBase: true,
        baseSchemaVersion: 2,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      permissions: { canView: true, canEdit: false },
      properties: [],
      views: [],
      members: [],
      pages: [],
    };

    apiMocks.post.mockResolvedValueOnce({
      data: infoPayload,
      status: 200,
    });

    const res = await getBaseInfo({
      pageId: "page-1",
      shareId: "  shr_key_1  ",
      spaceSlug: "",
    });

    expect(apiMocks.post).toHaveBeenCalledWith("/bases/info", {
      pageId: "page-1",
      shareId: "shr_key_1",
    });
    expect(res).toEqual(infoPayload);
  });

  it("calls property, row, and view CRUD endpoints with exact paths and payloads", async () => {
    const propRes: IBasePropertyMutationResponse = {
      property: {
        id: "prp123456789",
        pageId: "page-1",
        name: "Priority",
        type: "select",
        position: "a0",
        typeOptions: { options: [] },
        isPrimary: false,
        schemaVersion: 1,
        workspaceId: "ws-1",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      baseSchemaVersion: 2,
    };

    apiMocks.post.mockResolvedValueOnce({ data: propRes, status: 200 });
    expect(
      await createBaseProperty({
        pageId: "page-1",
        name: "Priority",
        type: "select",
      }),
    ).toEqual(propRes);
    expect(apiMocks.post).toHaveBeenLastCalledWith("/bases/properties/create", {
      pageId: "page-1",
      name: "Priority",
      type: "select",
    });

    apiMocks.post.mockResolvedValueOnce({
      data: { ...propRes, coercedRowCount: 4 },
      status: 200,
    });
    const updatedProp = await updateBaseProperty({
      pageId: "page-1",
      propertyId: "prp123456789",
      name: "Urgency",
    });
    expect(updatedProp.coercedRowCount).toBe(4);
    expect(apiMocks.post).toHaveBeenLastCalledWith("/bases/properties/update", {
      pageId: "page-1",
      propertyId: "prp123456789",
      name: "Urgency",
    });

    apiMocks.post.mockResolvedValueOnce({
      data: { property: propRes.property, position: "a1" },
      status: 200,
    });
    expect(
      await moveBaseProperty({
        pageId: "page-1",
        propertyId: "prp123456789",
        afterPropertyId: "prp000000001",
      }),
    ).toEqual({ property: propRes.property, position: "a1" });
    expect(apiMocks.post).toHaveBeenLastCalledWith("/bases/properties/move", {
      pageId: "page-1",
      propertyId: "prp123456789",
      afterPropertyId: "prp000000001",
    });

    apiMocks.post.mockResolvedValueOnce({
      data: { deletedPropertyId: "prp123456789", baseSchemaVersion: 3 },
      status: 200,
    });
    expect(
      await deleteBaseProperty({
        pageId: "page-1",
        propertyId: "prp123456789",
      }),
    ).toEqual({ deletedPropertyId: "prp123456789", baseSchemaVersion: 3 });
    expect(apiMocks.post).toHaveBeenLastCalledWith("/bases/properties/delete", {
      pageId: "page-1",
      propertyId: "prp123456789",
    });

    const rowsQueryPayload: IBaseRowsQueryResponse = {
      rows: [],
      totalCount: 0,
      limit: 100,
      offset: 0,
      hasMore: false,
      nextOffset: null,
    };
    apiMocks.post.mockResolvedValueOnce({
      data: rowsQueryPayload,
      status: 200,
    });
    expect(
      await queryBaseRows({
        pageId: "page-1",
        viewId: "view-1",
        spaceSlug: "docs-space",
      }),
    ).toEqual(rowsQueryPayload);
    expect(apiMocks.post).toHaveBeenLastCalledWith("/bases/rows/query", {
      pageId: "page-1",
      viewId: "view-1",
      spaceSlug: "docs-space",
    });

    const rowRes: IBaseRowMutationResponse = {
      row: {
        id: "row-1",
        pageId: "page-1",
        cells: { prpTitle: "Ship v1" },
        computedCells: {},
        position: "a0",
        creatorId: "user-1",
        lastUpdatedById: "user-1",
        workspaceId: "ws-1",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    };
    apiMocks.post.mockResolvedValueOnce({ data: rowRes, status: 200 });
    expect(
      await createBaseRow({
        pageId: "page-1",
        cells: { prpTitle: "Ship v1" },
      }),
    ).toEqual(rowRes);
    expect(apiMocks.post).toHaveBeenLastCalledWith("/bases/rows/create", {
      pageId: "page-1",
      cells: { prpTitle: "Ship v1" },
    });

    apiMocks.post.mockResolvedValueOnce({ data: rowRes, status: 200 });
    expect(
      await updateBaseRowCells({
        pageId: "page-1",
        rowId: "row-1",
        cells: { prpTitle: "Ship v2" },
      }),
    ).toEqual(rowRes);
    expect(apiMocks.post).toHaveBeenLastCalledWith("/bases/rows/update-cells", {
      pageId: "page-1",
      rowId: "row-1",
      cells: { prpTitle: "Ship v2" },
    });

    apiMocks.post.mockResolvedValueOnce({ data: rowRes, status: 200 });
    expect(
      await moveBaseRow({
        pageId: "page-1",
        rowId: "row-1",
        afterRowId: "row-0",
      }),
    ).toEqual(rowRes);
    expect(apiMocks.post).toHaveBeenLastCalledWith("/bases/rows/move", {
      pageId: "page-1",
      rowId: "row-1",
      afterRowId: "row-0",
    });

    const deleteRowsRes: IBaseRowsDeleteResponse = {
      deletedRowIds: ["row-1", "row-2"],
      deletedCount: 2,
    };
    apiMocks.post.mockResolvedValueOnce({ data: deleteRowsRes, status: 200 });
    expect(
      await deleteBaseRows({
        pageId: "page-1",
        rowIds: ["row-1", "row-2"],
      }),
    ).toEqual(deleteRowsRes);
    expect(apiMocks.post).toHaveBeenLastCalledWith("/bases/rows/delete", {
      pageId: "page-1",
      rowIds: ["row-1", "row-2"],
    });

    const viewRes: IBaseViewMutationResponse = {
      view: {
        id: "view-1",
        pageId: "page-1",
        name: "Board",
        type: "board",
        position: "a0",
        config: {},
        workspaceId: "ws-1",
        creatorId: "user-1",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    };
    apiMocks.post.mockResolvedValueOnce({ data: viewRes, status: 200 });
    expect(
      await createBaseView({
        pageId: "page-1",
        name: "Board",
        type: "board",
      }),
    ).toEqual(viewRes);
    expect(apiMocks.post).toHaveBeenLastCalledWith("/bases/views/create", {
      pageId: "page-1",
      name: "Board",
      type: "board",
    });

    apiMocks.post.mockResolvedValueOnce({ data: viewRes, status: 200 });
    expect(
      await updateBaseView({
        pageId: "page-1",
        viewId: "view-1",
        config: { wrapCells: true },
      }),
    ).toEqual(viewRes);
    expect(apiMocks.post).toHaveBeenLastCalledWith("/bases/views/update", {
      pageId: "page-1",
      viewId: "view-1",
      config: { wrapCells: true },
    });

    apiMocks.post.mockResolvedValueOnce({
      data: { deletedViewId: "view-1" },
      status: 200,
    });
    expect(
      await deleteBaseView({
        pageId: "page-1",
        viewId: "view-1",
      }),
    ).toEqual({ deletedViewId: "view-1" });
    expect(apiMocks.post).toHaveBeenLastCalledWith("/bases/views/delete", {
      pageId: "page-1",
      viewId: "view-1",
    });
  });

  it("handles raw AxiosResponse<Blob> for /bases/export-csv (exempt from api-client unwrap) and triggers clean browser download", async () => {
    const csvBlob = new Blob(["Title,Status\r\nTask 1,Done\r\n"], {
      type: "text/csv;charset=utf-8",
    });
    apiMocks.post.mockResolvedValueOnce({
      data: csvBlob,
      status: 200,
      headers: {
        "content-disposition":
          'attachment; filename="Sprint%20Backlog%202026.csv"',
      },
    });

    const createObjectUrlSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:http://localhost/csv-123");
    const revokeObjectUrlSpy = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => undefined);
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    const exported = await downloadBaseCsv(
      {
        pageId: "page-1",
        viewId: "view-1",
        visiblePropertyIds: ["prp1", "prp2"],
      },
      "fallback.csv",
    );

    expect(apiMocks.post).toHaveBeenCalledWith(
      "/bases/export-csv",
      {
        pageId: "page-1",
        viewId: "view-1",
        visiblePropertyIds: ["prp1", "prp2"],
      },
      { responseType: "blob" },
    );
    expect(exported.blob).toBe(csvBlob);
    expect(exported.fileName).toBe("Sprint Backlog 2026.csv");
    expect(createObjectUrlSpy).toHaveBeenCalledWith(csvBlob);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    // Wait a tick for deferred revokeObjectURL cleanup
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith(
      "blob:http://localhost/csv-123",
    );
  });

  it("extracts RFC 5987 filename* and falls back gracefully when Content-Disposition is missing", async () => {
    expect(
      extractCsvFileName(
        "attachment; filename*=UTF-8''%E3%82%BF%E3%82%B9%E3%82%AF.csv",
        "fallback.csv",
      ),
    ).toBe("タスク.csv");
    expect(extractCsvFileName(undefined, "my-base.csv")).toBe("my-base.csv");

    const csvBlob = new Blob(["A,B\r\n"], { type: "text/csv" });
    apiMocks.post.mockResolvedValueOnce({
      data: csvBlob,
      status: 200,
      headers: {},
    });

    const result = await exportBaseCsv({ pageId: "page-1" }, "custom-name.csv");
    expect(result.fileName).toBe("custom-name.csv");
    expect(result.blob).toBe(csvBlob);
  });

  it("calls row body page endpoints (/bases/rows/ensure-page, /bases/rows/page-content, /bases/rows/by-body-page) and normalizes publicContext", async () => {
    const ensureRes: IBaseRowEnsurePageResponse = {
      created: true,
      page: {
        id: "body-page-1",
        slugId: "body123456",
        title: "Ship v1",
        icon: null,
        spaceId: "space-1",
        spaceSlug: "eng",
        hasContent: false,
        content: null,
        canOpenFullPage: true,
      },
      row: {
        id: "row-1",
        pageId: "page-1",
        cells: { prpTitle: "Ship v1", __pageId: "body-page-1" },
        computedCells: {},
        position: "a0",
        creatorId: "user-1",
        lastUpdatedById: "user-1",
        bodyPage: {
          id: "body-page-1",
          slugId: "body123456",
          hasContent: false,
        },
        workspaceId: "ws-1",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    };
    apiMocks.post.mockResolvedValueOnce({ data: ensureRes, status: 200 });
    expect(
      await ensureBaseRowPage({ pageId: "page-1", rowId: "row-1" }),
    ).toEqual(ensureRes);
    expect(apiMocks.post).toHaveBeenLastCalledWith("/bases/rows/ensure-page", {
      pageId: "page-1",
      rowId: "row-1",
    });

    const contentRes: IBaseRowPageContentResponse = {
      page: {
        ...ensureRes.page,
        hasContent: true,
        content: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Hello row body" }],
            },
          ],
        },
      },
    };
    apiMocks.post.mockResolvedValueOnce({ data: contentRes, status: 200 });
    expect(
      await getBaseRowPageContent({
        pageId: "page-1",
        rowId: "row-1",
        shareId: "  shr_sub_1 ",
        spaceSlug: "   ",
      }),
    ).toEqual(contentRes);
    expect(apiMocks.post).toHaveBeenLastCalledWith("/bases/rows/page-content", {
      pageId: "page-1",
      rowId: "row-1",
      shareId: "shr_sub_1",
    });

    const byBodyRes: IBaseRowByBodyPageResponse = {
      found: true,
      basePage: {
        id: "page-1",
        slugId: "base123456",
        title: "Tasks",
        icon: null,
        spaceId: "space-1",
        spaceSlug: "eng",
        parentPageId: null,
        isBase: true,
        baseSchemaVersion: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      row: ensureRes.row,
      properties: [],
      permissions: { canView: true, canEdit: true },
    };
    apiMocks.post.mockResolvedValueOnce({ data: byBodyRes, status: 200 });
    expect(
      await getBaseRowByBodyPage({
        bodyPageId: "body-page-1",
        spaceSlug: "  eng-docs  ",
        shareId: "",
      }),
    ).toEqual(byBodyRes);
    expect(apiMocks.post).toHaveBeenLastCalledWith("/bases/rows/by-body-page", {
      bodyPageId: "body-page-1",
      spaceSlug: "eng-docs",
    });
  });
});
