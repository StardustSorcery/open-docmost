import React from "react";
import { WebSocketStatus, type HocuspocusProvider } from "@hocuspocus/provider";
import { renderHook } from "@testing-library/react";
import { createStore, Provider as JotaiProvider, useAtom } from "jotai";
import { describe, expect, it, vi } from "vitest";
import { yjsConnectionStatusAtom } from "@/features/editor/atoms/editor-atoms";
import { useSeedCollabProviderState } from "./use-seed-collab-provider";

describe("useSeedCollabProviderState", () => {
  it("seeds yjsConnectionStatusAtom from '' to 'connected' and remote sync when shared collab-socket is already Connected (Base drawer -> Open as full page)", () => {
    const store = createStore();
    expect(store.get(yjsConnectionStatusAtom)).toBe("");

    const syncedSpy = vi.fn();
    const fakeProvider = {
      isSynced: true,
      configuration: {
        name: "page.row-body-1",
        websocketProvider: {
          status: WebSocketStatus.Connected,
        },
      },
    } as unknown as HocuspocusProvider;

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <JotaiProvider store={store}>{children}</JotaiProvider>
    );

    renderHook(
      () => {
        const [, setYjsConnectionStatus] = useAtom(yjsConnectionStatusAtom);
        useSeedCollabProviderState(fakeProvider, {
          onStatus: (status) => setYjsConnectionStatus(status),
          onSynced: syncedSpy,
        });
      },
      { wrapper },
    );

    expect(store.get(yjsConnectionStatusAtom)).toBe(WebSocketStatus.Connected);
    expect(syncedSpy).toHaveBeenCalledTimes(1);
    expect(syncedSpy).toHaveBeenCalledWith(true);
  });

  it("does not prematurely overwrite yjsConnectionStatusAtom with 'disconnected' on a cold socket before acquireCollabSocket runs", () => {
    const statusSpy = vi.fn();
    const syncedSpy = vi.fn();
    const coldProvider = {
      isSynced: false,
      configuration: {
        name: "page.cold-1",
        websocketProvider: {
          status: WebSocketStatus.Disconnected,
        },
      },
    } as unknown as HocuspocusProvider;

    renderHook(() => {
      useSeedCollabProviderState(coldProvider, {
        onStatus: statusSpy,
        onSynced: syncedSpy,
      });
    });

    expect(statusSpy).not.toHaveBeenCalled();
    expect(syncedSpy).not.toHaveBeenCalled();
  });
});
