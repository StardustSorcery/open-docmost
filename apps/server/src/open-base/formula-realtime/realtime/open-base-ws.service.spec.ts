import { ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PagePermissionRepo } from '@docmost/db/repos/page/page-permission.repo';
import {
  IOpenBaseAccessService,
  IOpenBaseCellCoercer,
  IOpenBaseFormulaEngine,
  IOpenBaseRealtimePublisher,
  IOpenBaseWsService,
  OPEN_BASE_ACCESS_SERVICE,
  OPEN_BASE_CELL_COERCER,
  OPEN_BASE_FORMULA_ENGINE,
  OPEN_BASE_REALTIME_PUBLISHER,
  OPEN_BASE_WS_SERVICE,
} from '../../open-base.interfaces';
import { OpenBaseFormulaRealtimeModule } from '../open-base-formula-realtime.module';
import { OpenBaseWsService } from './open-base-ws.service';

interface MockSocket {
  id: string;
  data: { userId?: string; workspaceId?: string };
  rooms: Set<string>;
  join: jest.Mock;
  leave: jest.Mock;
  emit: jest.Mock;
  to: jest.Mock;
  roomEmitMocks: Map<string, jest.Mock>;
}

function createMockSocket(
  id: string,
  userId?: string,
  workspaceId = 'ws-1',
): MockSocket {
  const rooms = new Set<string>([id]);
  const roomEmitMocks = new Map<string, jest.Mock>();

  const socket: MockSocket = {
    id,
    data: { userId, workspaceId },
    rooms,
    roomEmitMocks,
    join: jest.fn(async (room: string) => {
      rooms.add(room);
    }),
    leave: jest.fn(async (room: string) => {
      rooms.delete(room);
    }),
    emit: jest.fn(),
    to: jest.fn((room: string) => {
      let emitMock = roomEmitMocks.get(room);
      if (!emitMock) {
        emitMock = jest.fn();
        roomEmitMocks.set(room, emitMock);
      }
      return { emit: emitMock };
    }),
  };

  return socket;
}

describe('OpenBaseWsService & OpenBaseFormulaRealtimeModule', () => {
  describe('OpenBaseFormulaRealtimeModule DI container', () => {
    it('provides and exports all 4 tokens without requiring OPEN_BASE_ACCESS_SERVICE at init', async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [OpenBaseFormulaRealtimeModule],
      }).compile();

      const formula = moduleRef.get<IOpenBaseFormulaEngine>(
        OPEN_BASE_FORMULA_ENGINE,
      );
      const coercer = moduleRef.get<IOpenBaseCellCoercer>(
        OPEN_BASE_CELL_COERCER,
      );
      const ws = moduleRef.get<IOpenBaseWsService>(OPEN_BASE_WS_SERVICE);
      const publisher = moduleRef.get<IOpenBaseRealtimePublisher>(
        OPEN_BASE_REALTIME_PUBLISHER,
      );

      expect(formula).toBeDefined();
      expect(coercer).toBeDefined();
      expect(ws).toBeDefined();
      expect(publisher).toBe(ws);
    });
  });

  describe('OpenBaseWsService realtime protocol', () => {
    let wsService: OpenBaseWsService;
    let mockAccessService: jest.Mocked<IOpenBaseAccessService>;
    let mockPagePermissionRepo: jest.Mocked<
      Pick<PagePermissionRepo, 'getUserIdsWithPageAccess'>
    >;
    let serverRoomEmits: Map<string, jest.Mock>;
    let socketsInServer: Map<string, MockSocket>;
    let mockServer: any;

    beforeEach(async () => {
      mockAccessService = {
        resolveBasePageOrThrow: jest.fn(),
        resolveReadAccess: jest.fn(),
        requireEditAccess: jest.fn(),
      };
      mockPagePermissionRepo = {
        getUserIdsWithPageAccess: jest.fn(),
      };

      serverRoomEmits = new Map<string, jest.Mock>();
      socketsInServer = new Map<string, MockSocket>();

      mockServer = {
        to: jest.fn((room: string) => {
          let emitMock = serverRoomEmits.get(room);
          if (!emitMock) {
            emitMock = jest.fn();
            serverRoomEmits.set(room, emitMock);
          }
          return { emit: emitMock };
        }),
        in: jest.fn((room: string) => ({
          fetchSockets: jest.fn(async () =>
            Array.from(socketsInServer.values()).filter((s) =>
              s.rooms.has(room),
            ),
          ),
        })),
      };

      const moduleRef = await Test.createTestingModule({
        providers: [
          OpenBaseWsService,
          { provide: OPEN_BASE_ACCESS_SERVICE, useValue: mockAccessService },
          { provide: PagePermissionRepo, useValue: mockPagePermissionRepo },
        ],
      }).compile();

      wsService = moduleRef.get(OpenBaseWsService);
      wsService.setServer(mockServer);
    });

    it('detects valid inbound base events via event or operation keys', () => {
      expect(
        wsService.isBaseEvent({ event: 'base:subscribe', pageId: 'p1' }),
      ).toBe(true);
      expect(
        wsService.isBaseEvent({ operation: 'base:presence', pageId: 'p1' }),
      ).toBe(true);
      expect(
        wsService.isBaseEvent({
          event: 'base:presence:leave',
          operation: 'base:presence:leave',
          pageId: 'p1',
        }),
      ).toBe(true);
      expect(
        wsService.isBaseEvent({ operation: 'addTreeNode', spaceId: 's1' }),
      ).toBe(false);
      expect(wsService.isBaseEvent(null)).toBe(false);
    });

    it('rejects unauthenticated or unauthorized base:subscribe with base:error FORBIDDEN without joining room', async () => {
      const unauthSocket = createMockSocket('sock-unauth', undefined);
      await wsService.handleInbound(unauthSocket as any, {
        event: 'base:subscribe',
        pageId: 'page-1',
      });
      expect(unauthSocket.join).not.toHaveBeenCalled();
      expect(unauthSocket.emit).toHaveBeenCalledWith(
        'message',
        expect.objectContaining({
          event: 'base:error',
          operation: 'base:error',
          pageId: 'page-1',
          payload: expect.objectContaining({ code: 'FORBIDDEN' }),
        }),
      );

      const deniedSocket = createMockSocket('sock-denied', 'user-denied');
      mockAccessService.resolveReadAccess.mockRejectedValueOnce(
        new ForbiddenException(),
      );

      await wsService.handleInbound(deniedSocket as any, {
        event: 'base:subscribe',
        pageId: 'page-1',
      });
      expect(deniedSocket.join).not.toHaveBeenCalled();
      expect(deniedSocket.emit).toHaveBeenCalledWith(
        'message',
        expect.objectContaining({
          event: 'base:error',
          payload: expect.objectContaining({ code: 'FORBIDDEN' }),
        }),
      );
    });

    it('subscribes authorized client, sends presence snapshot, broadcasts cell presence, and handles unsubscribe', async () => {
      const sockA = createMockSocket('sock-a', 'user-a');
      const sockB = createMockSocket('sock-b', 'user-b');
      socketsInServer.set(sockA.id, sockA);
      socketsInServer.set(sockB.id, sockB);

      mockAccessService.resolveReadAccess.mockResolvedValue({
        page: {
          id: 'page-1',
          spaceId: 'space-1',
          workspaceId: 'ws-1',
          isBase: true,
        } as any,
        canView: true,
        canEdit: true,
        hasRestriction: false,
        isPublicAccess: false,
      });

      await wsService.handleInbound(sockA as any, {
        event: 'base:subscribe',
        pageId: 'page-1',
      });
      expect(sockA.join).toHaveBeenCalledWith('base-page-1');
      expect(sockA.emit).toHaveBeenCalledWith(
        'message',
        expect.objectContaining({
          event: 'base:presence:snapshot',
          pageId: 'page-1',
        }),
      );

      // Update active cell presence for sockA
      await wsService.handleInbound(sockA as any, {
        event: 'base:presence',
        pageId: 'page-1',
        rowId: 'row-10',
        propertyId: 'prpTitle',
      });
      expect(sockA.roomEmitMocks.get('base-page-1')).toHaveBeenCalledWith(
        'message',
        expect.objectContaining({
          event: 'base:presence',
          pageId: 'page-1',
          payload: expect.objectContaining({
            userId: 'user-a',
            rowId: 'row-10',
            propertyId: 'prpTitle',
          }),
        }),
      );

      // sockB subscribes and receives sockA in snapshot
      await wsService.handleInbound(sockB as any, {
        event: 'base:subscribe',
        pageId: 'page-1',
      });
      expect(sockB.emit).toHaveBeenCalledWith(
        'message',
        expect.objectContaining({
          event: 'base:presence:snapshot',
          payload: {
            peers: expect.arrayContaining([
              expect.objectContaining({
                userId: 'user-a',
                socketId: 'sock-a',
                rowId: 'row-10',
                propertyId: 'prpTitle',
              }),
            ]),
          },
        }),
      );

      // Unsubscribe sockA
      await wsService.handleInbound(sockA as any, {
        event: 'base:unsubscribe',
        pageId: 'page-1',
      });
      expect(sockA.leave).toHaveBeenCalledWith('base-page-1');
      expect(sockA.roomEmitMocks.get('base-page-1')).toHaveBeenCalledWith(
        'message',
        expect.objectContaining({
          event: 'base:presence:leave',
          pageId: 'page-1',
        }),
      );
    });

    it('cleans up presence and broadcasts base:presence:leave on handleDisconnect', async () => {
      const sockA = createMockSocket('sock-a', 'user-a');
      socketsInServer.set(sockA.id, sockA);

      mockAccessService.resolveReadAccess.mockResolvedValue({
        page: {
          id: 'page-1',
          spaceId: 'space-1',
          workspaceId: 'ws-1',
          isBase: true,
        } as any,
        canView: true,
        canEdit: true,
        hasRestriction: false,
        isPublicAccess: false,
      });

      await wsService.handleInbound(sockA as any, {
        event: 'base:subscribe',
        pageId: 'page-1',
      });
      await wsService.handleDisconnect(sockA as any);

      expect(sockA.roomEmitMocks.get('base-page-1')).toHaveBeenCalledWith(
        'message',
        expect.objectContaining({
          event: 'base:presence:leave',
          pageId: 'page-1',
          payload: expect.objectContaining({
            userId: 'user-a',
            socketId: 'sock-a',
          }),
        }),
      );
    });

    it('evicts revoked space members in removeUsersFromSpaceBases and emits base:access_revoked', async () => {
      const sockRevoked = createMockSocket('sock-revoked', 'user-revoked');
      const sockKept = createMockSocket('sock-kept', 'user-kept');
      socketsInServer.set(sockRevoked.id, sockRevoked);
      socketsInServer.set(sockKept.id, sockKept);

      mockAccessService.resolveReadAccess.mockResolvedValue({
        page: {
          id: 'page-1',
          spaceId: 'space-1',
          workspaceId: 'ws-1',
          isBase: true,
        } as any,
        canView: true,
        canEdit: true,
        hasRestriction: false,
        isPublicAccess: false,
      });

      await wsService.handleInbound(sockRevoked as any, {
        event: 'base:subscribe',
        pageId: 'page-1',
      });
      await wsService.handleInbound(sockKept as any, {
        event: 'base:subscribe',
        pageId: 'page-1',
      });

      await wsService.removeUsersFromSpaceBases(['user-revoked'], 'space-1');

      expect(sockRevoked.leave).toHaveBeenCalledWith('base-page-1');
      expect(sockRevoked.emit).toHaveBeenCalledWith(
        'message',
        expect.objectContaining({
          event: 'base:access_revoked',
          pageId: 'page-1',
        }),
      );
      expect(sockKept.leave).not.toHaveBeenCalled();
    });

    it('evicts subscribers that lost page permission in removeSubscribersWithoutAccess', async () => {
      const sockAllowed = createMockSocket('sock-allowed', 'user-allowed');
      const sockLost = createMockSocket('sock-lost', 'user-lost');
      socketsInServer.set(sockAllowed.id, sockAllowed);
      socketsInServer.set(sockLost.id, sockLost);

      mockAccessService.resolveReadAccess.mockResolvedValue({
        page: {
          id: 'page-2',
          spaceId: 'space-1',
          workspaceId: 'ws-1',
          isBase: true,
        } as any,
        canView: true,
        canEdit: true,
        hasRestriction: true,
        isPublicAccess: false,
      });

      await wsService.handleInbound(sockAllowed as any, {
        event: 'base:subscribe',
        pageId: 'page-2',
      });
      await wsService.handleInbound(sockLost as any, {
        event: 'base:subscribe',
        pageId: 'page-2',
      });

      mockPagePermissionRepo.getUserIdsWithPageAccess.mockResolvedValueOnce([
        'user-allowed',
      ]);

      await wsService.removeSubscribersWithoutAccess(['page-2']);

      expect(
        mockPagePermissionRepo.getUserIdsWithPageAccess,
      ).toHaveBeenCalledWith(
        'page-2',
        expect.arrayContaining(['user-allowed', 'user-lost']),
      );
      expect(sockLost.leave).toHaveBeenCalledWith('base-page-2');
      expect(sockLost.emit).toHaveBeenCalledWith(
        'message',
        expect.objectContaining({
          event: 'base:access_revoked',
          pageId: 'page-2',
        }),
      );
      expect(sockAllowed.leave).not.toHaveBeenCalled();
    });

    it('publishes outbound domain events to base-${pageId} via publishBaseEvent', () => {
      wsService.publishBaseEvent({
        event: 'base:row:updated',
        pageId: 'page-99',
        actorId: 'user-a',
        baseSchemaVersion: 3,
        payload: { rowId: 'row-1' },
      });

      const roomEmit = serverRoomEmits.get('base-page-99');
      expect(roomEmit).toBeDefined();
      expect(roomEmit).toHaveBeenCalledWith(
        'message',
        expect.objectContaining({
          event: 'base:row:updated',
          operation: 'base:row:updated',
          pageId: 'page-99',
          actorId: 'user-a',
          baseSchemaVersion: 3,
          payload: { rowId: 'row-1' },
          timestamp: expect.any(String),
        }),
      );
    });

    it('ignores base:presence from unsubscribed sockets and handles base:presence:leave and missing pageId', async () => {
      const sock = createMockSocket('sock-1', 'user-1');

      // Missing pageId on subscribe -> BAD_REQUEST
      await wsService.handleInbound(sock as any, {
        event: 'base:subscribe',
        pageId: '   ',
      });
      expect(sock.emit).toHaveBeenCalledWith(
        'message',
        expect.objectContaining({
          event: 'base:error',
          payload: expect.objectContaining({ code: 'BAD_REQUEST' }),
        }),
      );

      // Unsubscribed socket sending presence is ignored
      await wsService.handleInbound(sock as any, {
        event: 'base:presence',
        pageId: 'page-1',
        rowId: 'r1',
        propertyId: 'p1',
      });
      expect(sock.to).not.toHaveBeenCalled();

      // Subscribe, set presence, then leave cell presence
      mockAccessService.resolveReadAccess.mockResolvedValueOnce({
        page: {
          id: 'page-1',
          spaceId: 'space-1',
          workspaceId: 'ws-1',
          isBase: true,
        } as any,
        canView: true,
        canEdit: true,
        hasRestriction: false,
        isPublicAccess: false,
      });

      await wsService.handleInbound(sock as any, {
        operation: 'base:subscribe',
        pageId: 'page-1',
      });
      await wsService.handleInbound(sock as any, {
        operation: 'base:presence:leave',
        pageId: 'page-1',
      });
      expect(sock.roomEmitMocks.get('base-page-1')).toHaveBeenCalledWith(
        'message',
        expect.objectContaining({
          event: 'base:presence:leave',
          pageId: 'page-1',
        }),
      );

      // publishBaseEvent before setServer safely no-ops
      const unattached = new OpenBaseWsService();
      expect(() =>
        unattached.publishBaseEvent({
          event: 'base:updated',
          pageId: 'page-1',
          payload: {},
        }),
      ).not.toThrow();
    });

    it('evicts unauthorized subscribers across all bases in a space via removeSpaceSubscribersWithoutAccess', async () => {
      const sockAllowed = createMockSocket('sock-keep', 'user-keep');
      const sockRevoked = createMockSocket('sock-evict', 'user-evict');
      socketsInServer.set(sockAllowed.id, sockAllowed);
      socketsInServer.set(sockRevoked.id, sockRevoked);

      mockAccessService.resolveReadAccess.mockResolvedValue({
        page: {
          id: 'page-space-base',
          spaceId: 'space-evict',
          workspaceId: 'ws-1',
          isBase: true,
        } as any,
        canView: true,
        canEdit: true,
        hasRestriction: false,
        isPublicAccess: false,
      });

      await wsService.handleInbound(sockAllowed as any, {
        event: 'base:subscribe',
        pageId: 'page-space-base',
      });
      await wsService.handleInbound(sockRevoked as any, {
        event: 'base:subscribe',
        pageId: 'page-space-base',
      });

      mockPagePermissionRepo.getUserIdsWithPageAccess.mockResolvedValueOnce([
        'user-keep',
      ]);

      await wsService.removeSpaceSubscribersWithoutAccess('space-evict');
      await wsService.removeSpaceSubscribersWithoutAccess('');

      expect(
        mockPagePermissionRepo.getUserIdsWithPageAccess,
      ).toHaveBeenCalledWith('page-space-base', ['user-keep', 'user-evict']);
      expect(sockRevoked.leave).toHaveBeenCalledWith('base-page-space-base');
      expect(sockAllowed.leave).not.toHaveBeenCalled();
    });
  });
});
