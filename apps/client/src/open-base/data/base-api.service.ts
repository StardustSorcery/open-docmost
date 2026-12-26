import type { AxiosResponse } from "axios";
import api from "@/lib/api-client";
import type {
  BasePublicAccessContext,
  ConvertPageToBaseInput,
  CreateBaseInput,
  CreateBasePropertyInput,
  CreateBaseRowInput,
  CreateBaseViewInput,
  DeleteBasePropertyInput,
  DeleteBaseRowsInput,
  DeleteBaseViewInput,
  EnsureBaseRowPageInput,
  ExportBaseCsvInput,
  GetBaseInfoInput,
  GetBaseRowByBodyPageInput,
  GetBaseRowPageContentInput,
  IBaseConvertResponse,
  IBaseCreateResponse,
  IBaseInfoResponse,
  IBasePropertyDeleteResponse,
  IBasePropertyMoveResponse,
  IBasePropertyMutationResponse,
  IBaseRowByBodyPageResponse,
  IBaseRowEnsurePageResponse,
  IBaseRowMutationResponse,
  IBaseRowPageContentResponse,
  IBaseRowsDeleteResponse,
  IBaseRowsQueryResponse,
  IBaseViewDeleteResponse,
  IBaseViewMutationResponse,
  MoveBasePropertyInput,
  MoveBaseRowInput,
  QueryBaseRowsInput,
  UpdateBasePropertyInput,
  UpdateBaseRowCellsInput,
  UpdateBaseViewInput,
} from "../types/open-base.types";
import { normalizePublicAccessContext } from "./public-context";

function withNormalizedPublicContext<T extends BasePublicAccessContext>(
  input: T,
): Omit<T, "shareId" | "spaceSlug"> & BasePublicAccessContext {
  const { shareId, spaceSlug, ...rest } = input;
  const normalized = normalizePublicAccessContext({ shareId, spaceSlug });
  return {
    ...rest,
    ...(normalized ?? {}),
  };
}

/**
 * NOTE ON `api-client.ts` RESPONSE UNWRAPPING:
 * - For all standard JSON endpoints, `api-client.ts` already returns `response.data`
 *   (the NestJS `TransformHttpResponseInterceptor` envelope `{ data: T, status: 200 }`),
 *   so `const res = await api.post<T>(...)` resolves to `{ data: T, ... }`, and `res.data` is `T`.
 * - Exception: `"/api/bases/export-csv"` is listed in `exemptEndpoints` in `api-client.ts:17`
 *   and decorated with `@SkipTransform()` on the server, so `api.post` returns the raw
 *   `AxiosResponse<Blob>` including `headers['content-disposition']`.
 */

export async function createBase(
  input: CreateBaseInput,
): Promise<IBaseCreateResponse> {
  const res = await api.post<IBaseCreateResponse>("/bases/create", input);
  return res.data;
}

export async function convertPageToBase(
  input: ConvertPageToBaseInput,
): Promise<IBaseConvertResponse> {
  const res = await api.post<IBaseConvertResponse>("/bases/convert", input);
  return res.data;
}

export async function getBaseInfo(
  input: GetBaseInfoInput,
): Promise<IBaseInfoResponse> {
  const payload = withNormalizedPublicContext(input);
  const res = await api.post<IBaseInfoResponse>("/bases/info", payload);
  return res.data;
}

export async function createBaseProperty(
  input: CreateBasePropertyInput,
): Promise<IBasePropertyMutationResponse> {
  const res = await api.post<IBasePropertyMutationResponse>(
    "/bases/properties/create",
    input,
  );
  return res.data;
}

export async function updateBaseProperty(
  input: UpdateBasePropertyInput,
): Promise<IBasePropertyMutationResponse> {
  const res = await api.post<IBasePropertyMutationResponse>(
    "/bases/properties/update",
    input,
  );
  return res.data;
}

export async function moveBaseProperty(
  input: MoveBasePropertyInput,
): Promise<IBasePropertyMoveResponse> {
  const res = await api.post<IBasePropertyMoveResponse>(
    "/bases/properties/move",
    input,
  );
  return res.data;
}

export async function deleteBaseProperty(
  input: DeleteBasePropertyInput,
): Promise<IBasePropertyDeleteResponse> {
  const res = await api.post<IBasePropertyDeleteResponse>(
    "/bases/properties/delete",
    input,
  );
  return res.data;
}

export async function queryBaseRows(
  input: QueryBaseRowsInput,
): Promise<IBaseRowsQueryResponse> {
  const payload = withNormalizedPublicContext(input);
  const res = await api.post<IBaseRowsQueryResponse>(
    "/bases/rows/query",
    payload,
  );
  return res.data;
}

export async function createBaseRow(
  input: CreateBaseRowInput,
): Promise<IBaseRowMutationResponse> {
  const res = await api.post<IBaseRowMutationResponse>(
    "/bases/rows/create",
    input,
  );
  return res.data;
}

export async function updateBaseRowCells(
  input: UpdateBaseRowCellsInput,
): Promise<IBaseRowMutationResponse> {
  const res = await api.post<IBaseRowMutationResponse>(
    "/bases/rows/update-cells",
    input,
  );
  return res.data;
}

export async function moveBaseRow(
  input: MoveBaseRowInput,
): Promise<IBaseRowMutationResponse> {
  const res = await api.post<IBaseRowMutationResponse>(
    "/bases/rows/move",
    input,
  );
  return res.data;
}

export async function deleteBaseRows(
  input: DeleteBaseRowsInput,
): Promise<IBaseRowsDeleteResponse> {
  const res = await api.post<IBaseRowsDeleteResponse>(
    "/bases/rows/delete",
    input,
  );
  return res.data;
}

export async function ensureBaseRowPage(
  input: EnsureBaseRowPageInput,
): Promise<IBaseRowEnsurePageResponse> {
  const res = await api.post<IBaseRowEnsurePageResponse>(
    "/bases/rows/ensure-page",
    input,
  );
  return res.data;
}

export async function getBaseRowPageContent(
  input: GetBaseRowPageContentInput,
): Promise<IBaseRowPageContentResponse> {
  const payload = withNormalizedPublicContext(input);
  const res = await api.post<IBaseRowPageContentResponse>(
    "/bases/rows/page-content",
    payload,
  );
  return res.data;
}

export async function getBaseRowByBodyPage(
  input: GetBaseRowByBodyPageInput,
): Promise<IBaseRowByBodyPageResponse> {
  const payload = withNormalizedPublicContext(input);
  const res = await api.post<IBaseRowByBodyPageResponse>(
    "/bases/rows/by-body-page",
    payload,
  );
  return res.data;
}

export async function createBaseView(
  input: CreateBaseViewInput,
): Promise<IBaseViewMutationResponse> {
  const res = await api.post<IBaseViewMutationResponse>(
    "/bases/views/create",
    input,
  );
  return res.data;
}

export async function updateBaseView(
  input: UpdateBaseViewInput,
): Promise<IBaseViewMutationResponse> {
  const res = await api.post<IBaseViewMutationResponse>(
    "/bases/views/update",
    input,
  );
  return res.data;
}

export async function deleteBaseView(
  input: DeleteBaseViewInput,
): Promise<IBaseViewDeleteResponse> {
  const res = await api.post<IBaseViewDeleteResponse>(
    "/bases/views/delete",
    input,
  );
  return res.data;
}

export function extractCsvFileName(
  contentDisposition?: string | null,
  fallbackFileName = "untitled-base.csv",
): string {
  if (!contentDisposition) {
    return fallbackFileName;
  }

  const utf8Match = contentDisposition.match(
    /filename\*\s*=\s*UTF-8''([^;\r\n]+)/i,
  );
  if (utf8Match?.[1]) {
    const raw = utf8Match[1].trim().replace(/^"|"$/g, "");
    if (raw) {
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }

  const fileNameMatch = contentDisposition.match(
    /filename\s*=\s*("([^"]+)"|([^;\r\n]+))/i,
  );
  const raw = (fileNameMatch?.[2] ?? fileNameMatch?.[3] ?? "")
    .trim()
    .replace(/^"|"$/g, "");

  if (!raw) {
    return fallbackFileName;
  }

  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return;
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = fileName;
    anchor.rel = "noopener";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 0);
  }
}

export async function exportBaseCsv(
  input: ExportBaseCsvInput,
  fallbackFileName = "untitled-base.csv",
): Promise<{ blob: Blob; fileName: string }> {
  const payload = withNormalizedPublicContext(input);
  const rawResponse = (await api.post<Blob>("/bases/export-csv", payload, {
    responseType: "blob",
  })) as AxiosResponse<Blob> | Blob;

  if (rawResponse instanceof Blob) {
    return {
      blob: rawResponse,
      fileName: fallbackFileName,
    };
  }

  const contentDisposition =
    rawResponse?.headers?.["content-disposition"] ??
    rawResponse?.headers?.["Content-Disposition"] ??
    null;

  const data = rawResponse?.data;
  const blob =
    data instanceof Blob
      ? data
      : new Blob([data ?? ""], { type: "text/csv;charset=utf-8" });

  const fileName = extractCsvFileName(contentDisposition, fallbackFileName);
  return { blob, fileName };
}

export async function downloadBaseCsv(
  input: ExportBaseCsvInput,
  fallbackFileName = "untitled-base.csv",
): Promise<{ blob: Blob; fileName: string }> {
  const result = await exportBaseCsv(input, fallbackFileName);
  triggerBlobDownload(result.blob, result.fileName);
  return result;
}
