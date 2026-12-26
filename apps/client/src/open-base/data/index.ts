import { registerOpenBaseControllerHook } from "../types/open-base.types";
import {
  registerOpenBaseRowBodyHasContentSyncHook,
  registerOpenBaseRowPageControllerHook,
} from "../types/open-base-row-bridge";
import { useSyncRowBodyHasContent } from "./base-queries";
import {
  useOpenBaseDataController,
  useOpenBaseRowPageDataController,
} from "./use-open-base-data-controller";

// Bind the production TanStack Query + Socket.IO data controller hooks into the decoupled bridges.
registerOpenBaseControllerHook(useOpenBaseDataController);
registerOpenBaseRowPageControllerHook(useOpenBaseRowPageDataController);
registerOpenBaseRowBodyHasContentSyncHook(useSyncRowBodyHasContent);

export * from "./base-api.service";
export * from "./base-query-keys";
export * from "./base-queries";
export * from "./public-context";
export * from "./use-base-realtime-sync";
export * from "./use-open-base-data-controller";
export * from "./formula/client-formula-validator";
