import { registerOpenBaseControllerHook } from "../types/open-base.types";
import { useOpenBaseDataController } from "./use-open-base-data-controller";

// Bind the production TanStack Query + Socket.IO data controller hook into the frozen bridge.
registerOpenBaseControllerHook(useOpenBaseDataController);

export * from "./base-api.service";
export * from "./base-query-keys";
export * from "./base-queries";
export * from "./public-context";
export * from "./use-base-realtime-sync";
export * from "./use-open-base-data-controller";
export * from "./formula/client-formula-validator";
