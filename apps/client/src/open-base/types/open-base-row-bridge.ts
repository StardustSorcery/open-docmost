import { createContext, useContext } from "react";
import type {
  BaseCellPatchMap,
  BasePresencePeer,
  BasePublicAccessContext,
  IBasePropertyMutationResponse,
  IBaseRowByBodyPageResponse,
  IBaseRowMutationResponse,
  UpdateBasePropertyInput,
} from "./open-base.types";

/**
 * Clean-room GNU AGPL-3.0 controller bridge for `<BaseRowPageHeader />` and
 * `<BaseRowBodyEditor />` cache synchronization, keeping `components/` and `data/`
 * 100% decoupled without modifying frozen `open-base.types.ts`.
 */

export interface OpenBaseRowPageControllerParams {
  bodyPageId: string;
  editable?: boolean;
  publicContext?: BasePublicAccessContext;
  /** Set internally to `false` when an explicit test `controller` override is supplied. */
  enabled?: boolean;
}

export interface IOpenBaseRowPageController {
  data: IBaseRowByBodyPageResponse | null;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  presencePeers: BasePresencePeer[];
  updateRowCells: (
    pageId: string,
    rowId: string,
    cells: BaseCellPatchMap,
  ) => Promise<IBaseRowMutationResponse>;
  updateProperty: (
    input: UpdateBasePropertyInput,
  ) => Promise<IBasePropertyMutationResponse>;
  broadcastPresence: (rowId: string | null, propertyId: string | null) => void;
}

export type UseOpenBaseRowPageControllerHook = (
  params: OpenBaseRowPageControllerParams,
) => IOpenBaseRowPageController;

const unconfiguredRowPageRejection = <T>(): Promise<T> =>
  Promise.reject(
    new Error(
      "OpenBaseRowPageController is not registered; import '@/open-base/data' or wrap with OpenBaseRowPageControllerContext.Provider.",
    ),
  );

const fallbackNoopRowPageControllerHook: UseOpenBaseRowPageControllerHook =
  () => ({
    data: null,
    isLoading: false,
    isError: false,
    error: null,
    presencePeers: [],
    updateRowCells: unconfiguredRowPageRejection,
    updateProperty: unconfiguredRowPageRejection,
    broadcastPresence: () => undefined,
  });

let registeredRowPageControllerHook: UseOpenBaseRowPageControllerHook =
  fallbackNoopRowPageControllerHook;

export const OpenBaseRowPageControllerContext =
  createContext<IOpenBaseRowPageController | null>(null);

export function registerOpenBaseRowPageControllerHook(
  hook: UseOpenBaseRowPageControllerHook,
): void {
  registeredRowPageControllerHook = hook;
}

export function useOpenBaseRowPageController(
  params: OpenBaseRowPageControllerParams,
  explicitOverride?: IOpenBaseRowPageController,
): IOpenBaseRowPageController {
  const contextOverride = useContext(OpenBaseRowPageControllerContext);
  const hasOverride = Boolean(explicitOverride || contextOverride);
  const hookResult = registeredRowPageControllerHook({
    ...params,
    enabled: (params.enabled ?? true) && !hasOverride,
  });
  return explicitOverride ?? contextOverride ?? hookResult;
}

export interface RowBodyHasContentSyncParams {
  basePageId?: string;
  rowId?: string;
  bodyPageId: string;
  hasContent: boolean;
}

export type RowBodyHasContentSyncFn = (
  params: RowBodyHasContentSyncParams,
) => void;

export type UseOpenBaseRowBodyHasContentSyncHook =
  () => RowBodyHasContentSyncFn;

const noopRowBodyHasContentSync: RowBodyHasContentSyncFn = () => undefined;

let registeredRowBodyHasContentSyncHook: UseOpenBaseRowBodyHasContentSyncHook =
  () => noopRowBodyHasContentSync;

export function registerOpenBaseRowBodyHasContentSyncHook(
  hook: UseOpenBaseRowBodyHasContentSyncHook,
): void {
  registeredRowBodyHasContentSyncHook = hook;
}

export function useOpenBaseRowBodyHasContentSync(): RowBodyHasContentSyncFn {
  return registeredRowBodyHasContentSyncHook();
}
