import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import type { Socket } from "socket.io-client";
import { socketAtom } from "@/features/websocket/atoms/socket-atom";
import type {
  BasePresencePeer,
  IBaseInfoResponse,
  IBaseProperty,
  IBaseRow,
  IBaseRowByBodyPageResponse,
  IBaseRowsQueryResponse,
  IBaseView,
} from "../types/open-base.types";
import {
  compareAsciiPosition,
  scrubDeletedPropertyFromViewConfig,
} from "./base-queries";
import { baseQueryKeys } from "./base-query-keys";

export interface UseBaseRealtimeSyncOptions {
  pageId: string;
  enabled?: boolean;
  isPublicView?: boolean;
  socket?: Socket | null;
}

export interface UseBaseRealtimeSyncResult {
  presencePeers: BasePresencePeer[];
  broadcastPresence: (rowId: string | null, propertyId: string | null) => void;
}

interface RawBaseSocketEvent {
  event?: string;
  operation?: string;
  pageId?: string;
  actorId?: string | null;
  timestamp?: string;
  baseSchemaVersion?: number;
  payload?: Record<string, any>;
  [key: string]: any;
}

function normalizePresencePeer(
  raw: any,
  fallbackPageId: string,
): BasePresencePeer | null {
  if (!raw || typeof raw !== "object") return null;
  const socketId = typeof raw.socketId === "string" ? raw.socketId : null;
  const userId = typeof raw.userId === "string" ? raw.userId : null;
  if (!socketId || !userId) return null;

  return {
    userId,
    socketId,
    pageId: typeof raw.pageId === "string" ? raw.pageId : fallbackPageId,
    rowId: typeof raw.rowId === "string" ? raw.rowId : null,
    propertyId: typeof raw.propertyId === "string" ? raw.propertyId : null,
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : Date.now(),
  };
}

/**
 * Joins/leaves Socket.IO `base:subscribe` / `base:unsubscribe` for `pageId`,
 * patches/invalidates TanStack Query caches on inbound deltas, and tracks cell presence.
 */
export function useBaseRealtimeSync({
  pageId,
  enabled = true,
  isPublicView = false,
  socket: socketOverride,
}: UseBaseRealtimeSyncOptions): UseBaseRealtimeSyncResult {
  const queryClient = useQueryClient();
  const atomSocket = useAtomValue(socketAtom);
  const socket = socketOverride !== undefined ? socketOverride : atomSocket;
  const normalizedPageId = pageId?.trim() ?? "";
  const isActive = Boolean(
    socket && normalizedPageId && enabled && !isPublicView,
  );

  const [presenceState, setPresenceState] = useState<{
    pageId: string;
    peers: BasePresencePeer[];
  }>({
    pageId: normalizedPageId,
    peers: [],
  });

  const broadcastPresence = useCallback(
    (rowId: string | null, propertyId: string | null) => {
      if (!socket || !normalizedPageId || !enabled || isPublicView) {
        return;
      }

      if (rowId === null && propertyId === null) {
        socket.emit("message", {
          event: "base:presence:leave",
          operation: "base:presence:leave",
          pageId: normalizedPageId,
        });
        return;
      }

      socket.emit("message", {
        event: "base:presence",
        operation: "base:presence",
        pageId: normalizedPageId,
        rowId,
        propertyId,
      });
    },
    [socket, normalizedPageId, enabled, isPublicView],
  );

  useEffect(() => {
    if (!isActive || !socket) {
      return;
    }

    const emitSubscribe = () => {
      socket.emit("message", {
        event: "base:subscribe",
        operation: "base:subscribe",
        pageId: normalizedPageId,
      });
    };

    const handleMessage = (rawMsg: RawBaseSocketEvent) => {
      if (!rawMsg || typeof rawMsg !== "object") return;
      const eventType = rawMsg.event ?? rawMsg.operation;
      if (typeof eventType !== "string" || !eventType.startsWith("base:")) {
        return;
      }
      if (rawMsg.pageId !== normalizedPageId) {
        return;
      }

      const payload =
        rawMsg.payload && typeof rawMsg.payload === "object"
          ? rawMsg.payload
          : rawMsg;

      switch (eventType) {
        case "base:row:created": {
          const row = payload.row as IBaseRow | undefined;
          if (!row?.id) break;
          let hasActiveFiltersOrGroups = false;
          queryClient.setQueriesData<IBaseRowsQueryResponse>(
            { queryKey: baseQueryKeys.rowsRoot(normalizedPageId) },
            (old) => {
              if (!old) return old;
              if (old.groups && old.groups.length > 0) {
                hasActiveFiltersOrGroups = true;
              }
              if (old.rows.some((existing) => existing.id === row.id)) {
                return old;
              }
              return {
                ...old,
                rows: [...old.rows, row].sort(compareAsciiPosition),
                totalCount: old.totalCount + 1,
              };
            },
          );
          if (hasActiveFiltersOrGroups) {
            queryClient.invalidateQueries({
              queryKey: baseQueryKeys.rowsRoot(normalizedPageId),
            });
          }
          break;
        }

        case "base:row:updated": {
          const row = payload.row as IBaseRow | undefined;
          if (!row?.id) break;
          let hasActiveGroups = false;
          queryClient.setQueriesData<IBaseRowsQueryResponse>(
            { queryKey: baseQueryKeys.rowsRoot(normalizedPageId) },
            (old) => {
              if (!old) return old;
              if (old.groups && old.groups.length > 0) {
                hasActiveGroups = true;
              }
              return {
                ...old,
                rows: old.rows.map((existing) =>
                  existing.id === row.id ? row : existing,
                ),
              };
            },
          );
          if (hasActiveGroups) {
            queryClient.invalidateQueries({
              queryKey: baseQueryKeys.rowsRoot(normalizedPageId),
            });
          }
          queryClient.setQueriesData<IBaseRowByBodyPageResponse>(
            { queryKey: baseQueryKeys.byBodyPageRoot() },
            (old) =>
              old?.found && old.row?.id === row.id ? { ...old, row } : old,
          );
          break;
        }

        case "base:row:reordered": {
          const row = payload.row as IBaseRow | undefined;
          if (row?.id) {
            queryClient.setQueriesData<IBaseRowsQueryResponse>(
              { queryKey: baseQueryKeys.rowsRoot(normalizedPageId) },
              (old) => {
                if (!old) return old;
                return {
                  ...old,
                  rows: old.rows
                    .map((existing) =>
                      existing.id === row.id ? row : existing,
                    )
                    .sort(compareAsciiPosition),
                };
              },
            );
          }
          queryClient.invalidateQueries({
            queryKey: baseQueryKeys.rowsRoot(normalizedPageId),
          });
          break;
        }

        case "base:rows:deleted": {
          const ids: string[] = Array.isArray(payload.deletedRowIds)
            ? payload.deletedRowIds
            : Array.isArray(payload.rowIds)
              ? payload.rowIds
              : [];
          if (ids.length === 0) break;
          const deletedSet = new Set(ids);
          let hasActiveGroups = false;
          queryClient.setQueriesData<IBaseRowsQueryResponse>(
            { queryKey: baseQueryKeys.rowsRoot(normalizedPageId) },
            (old) => {
              if (!old) return old;
              if (old.groups && old.groups.length > 0) {
                hasActiveGroups = true;
              }
              const nextRows = old.rows.filter((r) => !deletedSet.has(r.id));
              const removedCount = old.rows.length - nextRows.length;
              if (removedCount === 0) return old;
              return {
                ...old,
                rows: nextRows,
                totalCount: Math.max(0, old.totalCount - removedCount),
              };
            },
          );
          if (hasActiveGroups) {
            queryClient.invalidateQueries({
              queryKey: baseQueryKeys.rowsRoot(normalizedPageId),
            });
          }
          queryClient.invalidateQueries({
            queryKey: baseQueryKeys.byBodyPageRoot(),
          });
          break;
        }

        case "base:property:created": {
          const property = payload.property as IBaseProperty | undefined;
          if (!property?.id) break;
          const nextVersion =
            rawMsg.baseSchemaVersion ?? payload.baseSchemaVersion;
          queryClient.setQueriesData<IBaseInfoResponse>(
            { queryKey: baseQueryKeys.infoRoot(normalizedPageId) },
            (old) => {
              if (!old) return old;
              const filtered = old.properties.filter(
                (p) => p.id !== property.id,
              );
              return {
                ...old,
                page: {
                  ...old.page,
                  ...(typeof nextVersion === "number"
                    ? { baseSchemaVersion: nextVersion }
                    : {}),
                },
                properties: [...filtered, property].sort(compareAsciiPosition),
              };
            },
          );
          if (property.type === "formula") {
            queryClient.invalidateQueries({
              queryKey: baseQueryKeys.rowsRoot(normalizedPageId),
            });
          }
          queryClient.setQueriesData<IBaseRowByBodyPageResponse>(
            { queryKey: baseQueryKeys.byBodyPageRoot() },
            (old) => {
              if (!old?.found || old.basePage?.id !== normalizedPageId) {
                return old;
              }
              const filtered = (old.properties ?? []).filter(
                (p) => p.id !== property.id,
              );
              return {
                ...old,
                basePage: {
                  ...old.basePage,
                  ...(typeof nextVersion === "number"
                    ? { baseSchemaVersion: nextVersion }
                    : {}),
                },
                properties: [...filtered, property].sort(compareAsciiPosition),
              };
            },
          );
          break;
        }

        case "base:property:updated": {
          const property = payload.property as IBaseProperty | undefined;
          if (!property?.id) break;
          const nextVersion =
            rawMsg.baseSchemaVersion ?? payload.baseSchemaVersion;
          queryClient.setQueriesData<IBaseInfoResponse>(
            { queryKey: baseQueryKeys.infoRoot(normalizedPageId) },
            (old) => {
              if (!old) return old;
              return {
                ...old,
                page: {
                  ...old.page,
                  ...(typeof nextVersion === "number"
                    ? { baseSchemaVersion: nextVersion }
                    : {}),
                },
                properties: old.properties
                  .map((p) => (p.id === property.id ? property : p))
                  .sort(compareAsciiPosition),
              };
            },
          );
          queryClient.setQueriesData<IBaseRowByBodyPageResponse>(
            { queryKey: baseQueryKeys.byBodyPageRoot() },
            (old) => {
              if (!old?.found || old.basePage?.id !== normalizedPageId) {
                return old;
              }
              return {
                ...old,
                basePage: {
                  ...old.basePage,
                  ...(typeof nextVersion === "number"
                    ? { baseSchemaVersion: nextVersion }
                    : {}),
                },
                properties: (old.properties ?? [])
                  .map((p) => (p.id === property.id ? property : p))
                  .sort(compareAsciiPosition),
              };
            },
          );
          queryClient.invalidateQueries({
            queryKey: baseQueryKeys.rowsRoot(normalizedPageId),
          });
          break;
        }

        case "base:property:reordered": {
          const property = payload.property as IBaseProperty | undefined;
          if (property?.id) {
            const nextPos =
              typeof payload.position === "string"
                ? payload.position
                : property.position;
            queryClient.setQueriesData<IBaseInfoResponse>(
              { queryKey: baseQueryKeys.infoRoot(normalizedPageId) },
              (old) => {
                if (!old) return old;
                return {
                  ...old,
                  properties: old.properties
                    .map((p) =>
                      p.id === property.id
                        ? { ...property, position: nextPos }
                        : p,
                    )
                    .sort(compareAsciiPosition),
                };
              },
            );
          }
          queryClient.invalidateQueries({
            queryKey: baseQueryKeys.infoRoot(normalizedPageId),
          });
          break;
        }

        case "base:property:deleted": {
          const deletedId: string | undefined =
            payload.deletedPropertyId ?? payload.propertyId;
          if (!deletedId) break;
          const nextVersion =
            rawMsg.baseSchemaVersion ?? payload.baseSchemaVersion;

          queryClient.setQueriesData<IBaseInfoResponse>(
            { queryKey: baseQueryKeys.infoRoot(normalizedPageId) },
            (old) => {
              if (!old) return old;
              return {
                ...old,
                page: {
                  ...old.page,
                  ...(typeof nextVersion === "number"
                    ? { baseSchemaVersion: nextVersion }
                    : {}),
                },
                properties: old.properties.filter((p) => p.id !== deletedId),
                views: old.views.map((view) => ({
                  ...view,
                  config: scrubDeletedPropertyFromViewConfig(
                    view.config,
                    deletedId,
                  ),
                })),
              };
            },
          );

          queryClient.setQueriesData<IBaseRowsQueryResponse>(
            { queryKey: baseQueryKeys.rowsRoot(normalizedPageId) },
            (old) => {
              if (!old) return old;
              return {
                ...old,
                rows: old.rows.map((row) => {
                  const nextCells = { ...row.cells };
                  const nextComputed = { ...row.computedCells };
                  delete nextCells[deletedId];
                  delete nextComputed[deletedId];
                  return {
                    ...row,
                    cells: nextCells,
                    computedCells: nextComputed,
                  };
                }),
              };
            },
          );
          break;
        }

        case "base:view:created": {
          const view = payload.view as IBaseView | undefined;
          if (!view?.id) break;
          queryClient.setQueriesData<IBaseInfoResponse>(
            { queryKey: baseQueryKeys.infoRoot(normalizedPageId) },
            (old) => {
              if (!old) return old;
              const filtered = old.views.filter((v) => v.id !== view.id);
              return {
                ...old,
                views: [...filtered, view].sort(compareAsciiPosition),
              };
            },
          );
          break;
        }

        case "base:view:updated": {
          const view = payload.view as IBaseView | undefined;
          if (!view?.id) break;
          queryClient.setQueriesData<IBaseInfoResponse>(
            { queryKey: baseQueryKeys.infoRoot(normalizedPageId) },
            (old) => {
              if (!old) return old;
              return {
                ...old,
                views: old.views
                  .map((v) => (v.id === view.id ? view : v))
                  .sort(compareAsciiPosition),
              };
            },
          );
          break;
        }

        case "base:view:deleted": {
          const deletedViewId: string | undefined =
            payload.deletedViewId ?? payload.viewId;
          if (!deletedViewId) break;
          queryClient.setQueriesData<IBaseInfoResponse>(
            { queryKey: baseQueryKeys.infoRoot(normalizedPageId) },
            (old) => {
              if (!old) return old;
              return {
                ...old,
                views: old.views.filter((v) => v.id !== deletedViewId),
              };
            },
          );
          break;
        }

        case "base:updated":
        case "base:schema:bumped":
        case "base:access_revoked": {
          if (eventType === "base:access_revoked") {
            setPresenceState({ pageId: normalizedPageId, peers: [] });
          }
          queryClient.invalidateQueries({
            queryKey: baseQueryKeys.base(normalizedPageId),
          });
          break;
        }

        case "base:presence:snapshot": {
          const rawList = Array.isArray(payload)
            ? payload
            : Array.isArray(payload.peers)
              ? payload.peers
              : Array.isArray(payload.presence)
                ? payload.presence
                : [];
          const normalized = rawList
            .map((item: unknown) =>
              normalizePresencePeer(item, normalizedPageId),
            )
            .filter(
              (peer: BasePresencePeer | null): peer is BasePresencePeer =>
                peer !== null && peer.socketId !== socket.id,
            );
          setPresenceState({ pageId: normalizedPageId, peers: normalized });
          break;
        }

        case "base:presence": {
          const peer = normalizePresencePeer(
            payload.peer ?? payload,
            normalizedPageId,
          );
          if (!peer || peer.socketId === socket.id) break;
          setPresenceState((prev) => {
            const basePeers =
              prev.pageId === normalizedPageId ? prev.peers : [];
            const existingIdx = basePeers.findIndex(
              (item) => item.socketId === peer.socketId,
            );
            const nextPeers =
              existingIdx === -1
                ? [...basePeers, peer]
                : basePeers.map((item, idx) =>
                    idx === existingIdx ? peer : item,
                  );
            return { pageId: normalizedPageId, peers: nextPeers };
          });
          break;
        }

        case "base:presence:leave": {
          const leavingSocketId =
            typeof payload.socketId === "string" ? payload.socketId : null;
          const leavingUserId =
            typeof payload.userId === "string" ? payload.userId : null;
          if (!leavingSocketId && !leavingUserId) break;
          setPresenceState((prev) => {
            const basePeers =
              prev.pageId === normalizedPageId ? prev.peers : [];
            return {
              pageId: normalizedPageId,
              peers: basePeers.filter((peer) =>
                leavingSocketId
                  ? peer.socketId !== leavingSocketId
                  : peer.userId !== leavingUserId,
              ),
            };
          });
          break;
        }
      }
    };

    if (socket.connected !== false) {
      emitSubscribe();
    }
    socket.on("connect", emitSubscribe);
    socket.on("message", handleMessage);

    return () => {
      socket.off("connect", emitSubscribe);
      socket.off("message", handleMessage);
      if (socket.connected !== false) {
        socket.emit("message", {
          event: "base:unsubscribe",
          operation: "base:unsubscribe",
          pageId: normalizedPageId,
        });
      }
      setPresenceState({ pageId: normalizedPageId, peers: [] });
    };
  }, [isActive, socket, normalizedPageId, queryClient]);

  const presencePeers =
    isActive && presenceState.pageId === normalizedPageId
      ? presenceState.peers
      : [];

  return {
    presencePeers,
    broadcastPresence,
  };
}
