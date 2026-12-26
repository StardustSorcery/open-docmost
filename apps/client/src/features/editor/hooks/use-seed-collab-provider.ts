import { useEffect, useLayoutEffect, useRef } from "react";
import {
  WebSocketStatus,
  type HocuspocusProvider,
} from "@hocuspocus/provider";

export interface SeedCollabProviderCallbacks {
  onStatus: (status: WebSocketStatus) => void;
  onSynced: (state: boolean) => void;
}

/**
 * Seeds initial WebSocket connection status and remote Yjs sync state when a
 * `<HocuspocusRoom>` attaches to an already-connected shared `collab-socket`
 * (which never re-emits `"status"` once already `WebSocketStatus.Connected`).
 */
export function useSeedCollabProviderState(
  provider: HocuspocusProvider,
  callbacks: SeedCollabProviderCallbacks,
): void {
  const callbacksRef = useRef(callbacks);
  useLayoutEffect(() => {
    callbacksRef.current = callbacks;
  });

  useEffect(() => {
    const currentStatus = provider.configuration.websocketProvider?.status;
    if (
      currentStatus === WebSocketStatus.Connected ||
      currentStatus === WebSocketStatus.Connecting
    ) {
      callbacksRef.current.onStatus(currentStatus);
    }
    if (provider.isSynced) {
      callbacksRef.current.onSynced(true);
    }
  }, [provider]);
}
