import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import {
  createStore,
  Provider as JotaiProvider,
  type WritableAtom,
} from "jotai";
import type { Socket } from "socket.io-client";
import { describe, expect, it, vi } from "vitest";
import { socketAtom } from "@/features/websocket/atoms/socket-atom";

const writableSocketAtom = socketAtom as unknown as WritableAtom<
  Socket | null,
  [Socket | null],
  void
>;
import type {
  IBaseInfoResponse,
  IBaseProperty,
  IBaseRow,
  IBaseRowsQueryResponse,
  IBaseView,
} from "../types/open-base.types";
import { baseQueryKeys } from "./base-query-keys";
import { useBaseRealtimeSync } from "./use-base-realtime-sync";

class FakeSocket {
  id = "sock-local";
  connected = true;
  emit = vi.fn();
  private listeners = new Map<string, Set<(...args: any[]) => void>>();

  on(event: string, fn: (...args: any[]) => void) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(fn);
    return this;
  }

  off(event: string, fn: (...args: any[]) => void) {
    this.listeners.get(event)?.delete(fn);
    return this;
  }

  triggerServerEvent(event: string, payload: unknown) {
    for (const listener of this.listeners.get(event) ?? []) {
      listener(payload);
    }
  }

  listenerCount(event: string): number {
    return this.listeners.get(event)?.size ?? 0;
  }
}

function makeBaseInfo(pageId: string): IBaseInfoResponse {
  return {
    page: {
      id: pageId,
      slugId: "slug123456",
      title: "Realtime Base",
      icon: null,
      spaceId: "space-1",
      parentPageId: null,
      isBase: true,
      baseSchemaVersion: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    permissions: { canView: true, canEdit: true },
    properties: [
      {
        id: "prpTitle",
        pageId,
        name: "Title",
        type: "text",
        position: "a0",
        typeOptions: null,
        isPrimary: true,
        schemaVersion: 1,
        workspaceId: "ws-1",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    views: [
      {
        id: "view-1",
        pageId,
        name: "Table",
        type: "table",
        position: "a0",
        config: { columnOrder: ["prpTitle"] },
        workspaceId: "ws-1",
        creatorId: "user-1",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    members: [],
    pages: [],
  };
}

describe("useBaseRealtimeSync", () => {
  it("subscribes on mount, unsubscribes on unmount, and skips subscription in public views", () => {
    const queryClient = new QueryClient();
    const store = createStore();
    const fakeSocket = new FakeSocket();
    store.set(writableSocketAtom, fakeSocket as unknown as Socket);

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <JotaiProvider store={store}>
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </JotaiProvider>
    );

    const { unmount: unmountPublic } = renderHook(
      () => useBaseRealtimeSync({ pageId: "page-1", isPublicView: true }),
      { wrapper },
    );
    expect(fakeSocket.emit).not.toHaveBeenCalled();
    unmountPublic();

    const { unmount } = renderHook(
      () => useBaseRealtimeSync({ pageId: "page-1" }),
      { wrapper },
    );

    expect(fakeSocket.emit).toHaveBeenCalledWith("message", {
      event: "base:subscribe",
      operation: "base:subscribe",
      pageId: "page-1",
    });

    unmount();

    expect(fakeSocket.emit).toHaveBeenCalledWith("message", {
      event: "base:unsubscribe",
      operation: "base:unsubscribe",
      pageId: "page-1",
    });
    expect(fakeSocket.listenerCount("message")).toBe(0);
  });

  it("patches row, property, and view caches on inbound deltas while ignoring other pageIds", () => {
    const queryClient = new QueryClient();
    const store = createStore();
    const fakeSocket = new FakeSocket();
    store.set(writableSocketAtom, fakeSocket as unknown as Socket);

    const infoKey = baseQueryKeys.info("page-1");
    const rowsKey = baseQueryKeys.rows("page-1", { viewId: "view-1" });

    queryClient.setQueryData(infoKey, makeBaseInfo("page-1"));
    const initialRow: IBaseRow = {
      id: "row-1",
      pageId: "page-1",
      cells: { prpTitle: "Initial" },
      computedCells: {},
      position: "a0",
      creatorId: null,
      lastUpdatedById: null,
      workspaceId: "ws-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    queryClient.setQueryData<IBaseRowsQueryResponse>(rowsKey, {
      rows: [initialRow],
      totalCount: 1,
      limit: 100,
      offset: 0,
      hasMore: false,
      nextOffset: null,
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <JotaiProvider store={store}>
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </JotaiProvider>
    );

    renderHook(() => useBaseRealtimeSync({ pageId: "page-1" }), { wrapper });

    // Event for a different pageId is ignored
    act(() => {
      fakeSocket.triggerServerEvent("message", {
        event: "base:rows:deleted",
        operation: "base:rows:deleted",
        pageId: "other-page",
        timestamp: "2026-01-01T00:01:00.000Z",
        payload: { deletedRowIds: ["row-1"] },
      });
    });
    expect(
      queryClient.getQueryData<IBaseRowsQueryResponse>(rowsKey)?.rows,
    ).toHaveLength(1);

    // Inbound row creation
    const createdRow: IBaseRow = {
      ...initialRow,
      id: "row-2",
      cells: { prpTitle: "From Peer" },
      position: "a1",
    };
    act(() => {
      fakeSocket.triggerServerEvent("message", {
        event: "base:row:created",
        operation: "base:row:created",
        pageId: "page-1",
        timestamp: "2026-01-01T00:01:01.000Z",
        payload: { row: createdRow },
      });
    });
    expect(
      queryClient
        .getQueryData<IBaseRowsQueryResponse>(rowsKey)
        ?.rows.map((r) => r.id),
    ).toEqual(["row-1", "row-2"]);

    // Inbound row update
    act(() => {
      fakeSocket.triggerServerEvent("message", {
        event: "base:row:updated",
        operation: "base:row:updated",
        pageId: "page-1",
        timestamp: "2026-01-01T00:01:02.000Z",
        payload: {
          row: { ...createdRow, cells: { prpTitle: "Peer Edited" } },
        },
      });
    });
    expect(
      queryClient.getQueryData<IBaseRowsQueryResponse>(rowsKey)?.rows[1].cells
        .prpTitle,
    ).toBe("Peer Edited");

    // Inbound rows deleted
    act(() => {
      fakeSocket.triggerServerEvent("message", {
        event: "base:rows:deleted",
        operation: "base:rows:deleted",
        pageId: "page-1",
        timestamp: "2026-01-01T00:01:03.000Z",
        payload: { deletedRowIds: ["row-1"] },
      });
    });
    expect(
      queryClient
        .getQueryData<IBaseRowsQueryResponse>(rowsKey)
        ?.rows.map((r) => r.id),
    ).toEqual(["row-2"]);

    // Inbound property created & deleted
    const newProperty: IBaseProperty = {
      id: "prpStatus",
      pageId: "page-1",
      name: "Status",
      type: "status",
      position: "a1",
      typeOptions: null,
      isPrimary: false,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    act(() => {
      fakeSocket.triggerServerEvent("message", {
        event: "base:property:created",
        operation: "base:property:created",
        pageId: "page-1",
        baseSchemaVersion: 2,
        timestamp: "2026-01-01T00:01:04.000Z",
        payload: { property: newProperty },
      });
    });
    expect(
      queryClient
        .getQueryData<IBaseInfoResponse>(infoKey)
        ?.properties.map((p) => p.id),
    ).toEqual(["prpTitle", "prpStatus"]);
    expect(
      queryClient.getQueryData<IBaseInfoResponse>(infoKey)?.page
        .baseSchemaVersion,
    ).toBe(2);

    act(() => {
      fakeSocket.triggerServerEvent("message", {
        event: "base:property:deleted",
        operation: "base:property:deleted",
        pageId: "page-1",
        baseSchemaVersion: 3,
        timestamp: "2026-01-01T00:01:05.000Z",
        payload: { deletedPropertyId: "prpStatus" },
      });
    });
    expect(
      queryClient
        .getQueryData<IBaseInfoResponse>(infoKey)
        ?.properties.map((p) => p.id),
    ).toEqual(["prpTitle"]);

    // Inbound view created & deleted
    const newView: IBaseView = {
      id: "view-2",
      pageId: "page-1",
      name: "Board",
      type: "board",
      position: "a1",
      config: {},
      workspaceId: "ws-1",
      creatorId: "user-2",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    act(() => {
      fakeSocket.triggerServerEvent("message", {
        event: "base:view:created",
        operation: "base:view:created",
        pageId: "page-1",
        timestamp: "2026-01-01T00:01:06.000Z",
        payload: { view: newView },
      });
    });
    expect(
      queryClient
        .getQueryData<IBaseInfoResponse>(infoKey)
        ?.views.map((v) => v.id),
    ).toEqual(["view-1", "view-2"]);

    act(() => {
      fakeSocket.triggerServerEvent("message", {
        event: "base:view:deleted",
        operation: "base:view:deleted",
        pageId: "page-1",
        timestamp: "2026-01-01T00:01:07.000Z",
        payload: { deletedViewId: "view-2" },
      });
    });
    expect(
      queryClient
        .getQueryData<IBaseInfoResponse>(infoKey)
        ?.views.map((v) => v.id),
    ).toEqual(["view-1"]);
  });

  it("manages collaborator cell presence snapshot, updates, leave, and outbound broadcastPresence", () => {
    const queryClient = new QueryClient();
    const store = createStore();
    const fakeSocket = new FakeSocket();
    store.set(writableSocketAtom, fakeSocket as unknown as Socket);

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <JotaiProvider store={store}>
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </JotaiProvider>
    );

    const { result } = renderHook(
      () => useBaseRealtimeSync({ pageId: "page-1" }),
      { wrapper },
    );

    act(() => {
      result.current.broadcastPresence("row-1", "prpTitle");
    });
    expect(fakeSocket.emit).toHaveBeenLastCalledWith("message", {
      event: "base:presence",
      operation: "base:presence",
      pageId: "page-1",
      rowId: "row-1",
      propertyId: "prpTitle",
    });

    act(() => {
      result.current.broadcastPresence(null, null);
    });
    expect(fakeSocket.emit).toHaveBeenLastCalledWith("message", {
      event: "base:presence:leave",
      operation: "base:presence:leave",
      pageId: "page-1",
    });

    // Snapshot filters out own socketId (sock-local)
    act(() => {
      fakeSocket.triggerServerEvent("message", {
        event: "base:presence:snapshot",
        operation: "base:presence:snapshot",
        pageId: "page-1",
        timestamp: "2026-01-01T00:00:00.000Z",
        payload: {
          peers: [
            {
              userId: "me",
              socketId: "sock-local",
              pageId: "page-1",
              rowId: "row-1",
              propertyId: "prpTitle",
              updatedAt: 100,
            },
            {
              userId: "peer-1",
              socketId: "sock-peer-1",
              pageId: "page-1",
              rowId: "row-2",
              propertyId: "prpTitle",
              updatedAt: 101,
            },
          ],
        },
      });
    });
    expect(result.current.presencePeers).toHaveLength(1);
    expect(result.current.presencePeers[0].socketId).toBe("sock-peer-1");

    // Peer moves to another cell
    act(() => {
      fakeSocket.triggerServerEvent("message", {
        event: "base:presence",
        operation: "base:presence",
        pageId: "page-1",
        timestamp: "2026-01-01T00:00:05.000Z",
        payload: {
          userId: "peer-1",
          socketId: "sock-peer-1",
          pageId: "page-1",
          rowId: "row-3",
          propertyId: "prpTitle",
          updatedAt: 200,
        },
      });
    });
    expect(result.current.presencePeers[0].rowId).toBe("row-3");

    // Peer leaves cell
    act(() => {
      fakeSocket.triggerServerEvent("message", {
        event: "base:presence:leave",
        operation: "base:presence:leave",
        pageId: "page-1",
        timestamp: "2026-01-01T00:00:06.000Z",
        payload: { socketId: "sock-peer-1" },
      });
    });
    expect(result.current.presencePeers).toEqual([]);
  });
});
