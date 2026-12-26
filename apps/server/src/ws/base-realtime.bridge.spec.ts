import { ModuleRef } from '@nestjs/core';
import type { Server, Socket } from 'socket.io';
import {
  IOpenBaseWsService,
  OPEN_BASE_WS_SERVICE,
} from '../open-base/open-base.interfaces';
import { BaseRealtimeBridge } from './base-realtime.bridge';

class TestableBaseRealtimeBridge extends BaseRealtimeBridge {
  constructor(
    moduleRef: ModuleRef,
    private readonly serviceClassFactory: () => any,
  ) {
    super(moduleRef);
  }

  protected override loadServiceClass(): any {
    return this.serviceClassFactory();
  }
}

describe('BaseRealtimeBridge', () => {
  let mockOpenBaseWsService: jest.Mocked<IOpenBaseWsService>;
  let mockModuleRef: { get: jest.Mock };

  beforeEach(() => {
    mockOpenBaseWsService = {
      setServer: jest.fn(),
      isBaseEvent: jest.fn().mockReturnValue(true),
      handleInbound: jest.fn().mockResolvedValue(undefined),
      handleDisconnect: jest.fn().mockResolvedValue(undefined),
      removeUsersFromSpaceBases: jest.fn().mockResolvedValue(undefined),
      removeSubscribersWithoutAccess: jest.fn().mockResolvedValue(undefined),
      removeSpaceSubscribersWithoutAccess: jest
        .fn()
        .mockResolvedValue(undefined),
    };

    mockModuleRef = {
      get: jest.fn((token: unknown) => {
        if (token === OPEN_BASE_WS_SERVICE) {
          return mockOpenBaseWsService;
        }
        return undefined;
      }),
    };
  });

  it('falls back to OPEN_BASE_WS_SERVICE when loadServiceClass() returns null and delegates all 6 methods', async () => {
    const bridge = new TestableBaseRealtimeBridge(
      mockModuleRef as unknown as ModuleRef,
      () => null,
    );

    const fakeServer = { to: jest.fn() } as unknown as Server;
    const fakeClient = { id: 'sock-1' } as unknown as Socket;
    const inboundPayload = { event: 'base:subscribe', pageId: 'page-1' };

    bridge.setServer(fakeServer);
    const isBase = bridge.isBaseEvent(inboundPayload);
    await bridge.handleInbound(fakeClient, inboundPayload);
    await bridge.handleDisconnect(fakeClient);
    await bridge.removeUsersFromSpaceBases(['user-1', 'user-2'], 'space-1');
    await bridge.removeSubscribersWithoutAccess(['page-1', 'page-2']);
    await bridge.removeSpaceSubscribersWithoutAccess('space-1');

    expect(mockModuleRef.get).toHaveBeenCalledTimes(1);
    expect(mockModuleRef.get).toHaveBeenCalledWith(OPEN_BASE_WS_SERVICE, {
      strict: false,
    });

    expect(mockOpenBaseWsService.setServer).toHaveBeenCalledWith(fakeServer);
    expect(mockOpenBaseWsService.isBaseEvent).toHaveBeenCalledWith(
      inboundPayload,
    );
    expect(isBase).toBe(true);
    expect(mockOpenBaseWsService.handleInbound).toHaveBeenCalledWith(
      fakeClient,
      inboundPayload,
    );
    expect(mockOpenBaseWsService.handleDisconnect).toHaveBeenCalledWith(
      fakeClient,
    );
    expect(
      mockOpenBaseWsService.removeUsersFromSpaceBases,
    ).toHaveBeenCalledWith(['user-1', 'user-2'], 'space-1');
    expect(
      mockOpenBaseWsService.removeSubscribersWithoutAccess,
    ).toHaveBeenCalledWith(['page-1', 'page-2']);
    expect(
      mockOpenBaseWsService.removeSpaceSubscribersWithoutAccess,
    ).toHaveBeenCalledWith('space-1');
  });

  it('safely no-ops across all 6 methods when neither EE class nor OPEN_BASE_WS_SERVICE is available', async () => {
    mockModuleRef.get.mockImplementation(() => {
      throw new Error('UnknownElementException');
    });

    const bridge = new TestableBaseRealtimeBridge(
      mockModuleRef as unknown as ModuleRef,
      () => null,
    );

    const fakeServer = {} as Server;
    const fakeClient = { id: 'sock-2' } as Socket;

    expect(() => bridge.setServer(fakeServer)).not.toThrow();
    expect(bridge.isBaseEvent({ event: 'base:subscribe' })).toBe(false);
    await expect(
      bridge.handleInbound(fakeClient, { event: 'base:subscribe' }),
    ).resolves.toBeUndefined();
    await expect(bridge.handleDisconnect(fakeClient)).resolves.toBeUndefined();
    await expect(
      bridge.removeUsersFromSpaceBases(['u1'], 's1'),
    ).resolves.toBeUndefined();
    await expect(
      bridge.removeSubscribersWithoutAccess(['p1']),
    ).resolves.toBeUndefined();
    await expect(
      bridge.removeSpaceSubscribersWithoutAccess('s1'),
    ).resolves.toBeUndefined();
  });

  it('prefers the primary service class when loadServiceClass() returns one', () => {
    class PrimaryWsService {}
    const primaryInstance: jest.Mocked<IOpenBaseWsService> = {
      setServer: jest.fn(),
      isBaseEvent: jest.fn().mockReturnValue(true),
      handleInbound: jest.fn().mockResolvedValue(undefined),
      handleDisconnect: jest.fn().mockResolvedValue(undefined),
      removeUsersFromSpaceBases: jest.fn().mockResolvedValue(undefined),
      removeSubscribersWithoutAccess: jest.fn().mockResolvedValue(undefined),
      removeSpaceSubscribersWithoutAccess: jest
        .fn()
        .mockResolvedValue(undefined),
    };

    mockModuleRef.get.mockImplementation((token: unknown) => {
      if (token === PrimaryWsService) {
        return primaryInstance;
      }
      return mockOpenBaseWsService;
    });

    const bridge = new TestableBaseRealtimeBridge(
      mockModuleRef as unknown as ModuleRef,
      () => PrimaryWsService,
    );

    expect(bridge.isBaseEvent({ event: 'base:subscribe' })).toBe(true);
    expect(primaryInstance.isBaseEvent).toHaveBeenCalledTimes(1);
    expect(mockOpenBaseWsService.isBaseEvent).not.toHaveBeenCalled();
  });
});
