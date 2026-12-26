import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Server, Socket } from 'socket.io';
import { Page, User, Workspace } from '@docmost/db/types/entity.types';
import { PagePermissionRepo } from '@docmost/db/repos/page/page-permission.repo';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { UserRepo } from '@docmost/db/repos/user/user.repo';
import { WorkspaceRepo } from '@docmost/db/repos/workspace/workspace.repo';
import { isUserDisabled } from '../../../common/helpers';
import { PageAccessService } from '../../../core/page/page-access/page-access.service';
import { BASE_INBOUND_EVENTS, getBaseRoomName } from '../../../ws/ws.utils';
import {
  BaseInboundEventType,
  BaseOutboundEventType,
  BaseRealtimeOutboundEvent,
  IOpenBaseAccessService,
  IOpenBaseRealtimePublisher,
  IOpenBaseWsService,
  OPEN_BASE_ACCESS_SERVICE,
} from '../../open-base.interfaces';

export interface BasePresenceSnapshotPeer {
  userId: string;
  socketId: string;
  pageId: string;
  rowId: string | null;
  propertyId: string | null;
  updatedAt: number;
}

interface SocketLike {
  id: string;
  data?: { userId?: string; workspaceId?: string };
  rooms?: Set<string>;
  join?: (room: string) => Promise<void> | void;
  leave?: (room: string) => Promise<void> | void;
  emit: (event: string, payload: unknown) => unknown;
  to?: (room: string) => { emit: (event: string, payload: unknown) => unknown };
}

@Injectable()
export class OpenBaseWsService
  implements IOpenBaseWsService, IOpenBaseRealtimePublisher
{
  private readonly logger = new Logger(OpenBaseWsService.name);
  private server: Server | null = null;

  /** `pageId -> (socketId -> BasePresenceSnapshotPeer)` */
  private readonly presenceByPageId = new Map<
    string,
    Map<string, BasePresenceSnapshotPeer>
  >();
  /** `socketId -> Set<pageId>` */
  private readonly pagesBySocketId = new Map<string, Set<string>>();
  /** `socketId -> Socket` (in-memory fallback reference) */
  private readonly socketsById = new Map<string, Socket>();
  /** `pageId -> spaceId` */
  private readonly spaceIdByPageId = new Map<string, string>();
  /** `spaceId -> Set<pageId>` */
  private readonly pageIdsBySpaceId = new Map<string, Set<string>>();

  constructor(
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly userRepo?: UserRepo,
    @Optional() private readonly workspaceRepo?: WorkspaceRepo,
    @Optional() private readonly pageRepo?: PageRepo,
    @Optional() private readonly pageAccessService?: PageAccessService,
    @Optional() private readonly pagePermissionRepo?: PagePermissionRepo,
  ) {}

  setServer(server: Server): void {
    this.server = server;
  }

  isBaseEvent(data: any): boolean {
    const eventName = this.extractInboundEventType(data);
    return eventName !== null;
  }

  async handleInbound(client: Socket, data: any): Promise<void> {
    const eventType = this.extractInboundEventType(data);
    if (!eventType) return;

    switch (eventType) {
      case 'base:subscribe':
        await this.handleSubscribe(client, data);
        return;
      case 'base:unsubscribe':
        await this.handleUnsubscribe(client, data);
        return;
      case 'base:presence':
        this.handlePresenceUpdate(client, data);
        return;
      case 'base:presence:leave':
        this.handlePresenceLeave(client, data);
        return;
    }
  }

  async handleDisconnect(client: Socket): Promise<void> {
    const trackedPages = new Set<string>(
      this.pagesBySocketId.get(client.id) ?? [],
    );
    for (const [pageId, pageMap] of this.presenceByPageId.entries()) {
      if (pageMap.has(client.id)) {
        trackedPages.add(pageId);
      }
    }

    this.pagesBySocketId.delete(client.id);
    this.socketsById.delete(client.id);

    const userId = (client.data?.userId as string | undefined) ?? null;
    for (const pageId of trackedPages) {
      this.removePresenceEntry(pageId, client.id);
      const leaveEvent = this.buildOutboundEvent(
        'base:presence:leave',
        pageId,
        {
          userId,
          socketId: client.id,
          pageId,
        },
        { actorId: userId },
      );
      this.broadcastFromClientOrServer(
        client,
        getBaseRoomName(pageId),
        leaveEvent,
      );
    }
  }

  async removeUsersFromSpaceBases(
    userIds: string[],
    spaceId: string,
  ): Promise<void> {
    if (!userIds || userIds.length === 0 || !spaceId) return;
    const revokedUsers = new Set(userIds);
    const pageIds = Array.from(this.pageIdsBySpaceId.get(spaceId) ?? []);

    for (const pageId of pageIds) {
      const room = getBaseRoomName(pageId);
      const sockets = await this.fetchRoomSockets(room, pageId);

      for (const sock of sockets) {
        const sockUserId = sock.data?.userId;
        if (!sockUserId || !revokedUsers.has(sockUserId)) continue;
        await this.evictSocketFromBase(sock, pageId, sockUserId);
      }
    }
  }

  async removeSubscribersWithoutAccess(pageIds: string[]): Promise<void> {
    if (!pageIds || pageIds.length === 0) return;

    for (const pageId of pageIds) {
      if (!pageId) continue;
      const room = getBaseRoomName(pageId);
      const sockets = await this.fetchRoomSockets(room, pageId);
      if (sockets.length === 0) continue;

      const candidateUserIds = Array.from(
        new Set(
          sockets
            .map((s) => s.data?.userId)
            .filter((uid): uid is string => Boolean(uid)),
        ),
      );

      const authorizedUsers = await this.resolveAuthorizedUserIdsForPage(
        pageId,
        candidateUserIds,
        sockets,
      );

      for (const sock of sockets) {
        const sockUserId = sock.data?.userId;
        if (!sockUserId || !authorizedUsers.has(sockUserId)) {
          await this.evictSocketFromBase(sock, pageId, sockUserId ?? null);
        }
      }
    }
  }

  async removeSpaceSubscribersWithoutAccess(spaceId: string): Promise<void> {
    if (!spaceId) return;
    const pageIds = Array.from(this.pageIdsBySpaceId.get(spaceId) ?? []);
    if (pageIds.length === 0) return;
    await this.removeSubscribersWithoutAccess(pageIds);
  }

  publishBaseEvent<TPayload = Record<string, unknown>>(
    event: Omit<
      BaseRealtimeOutboundEvent<TPayload>,
      'operation' | 'timestamp'
    > & {
      timestamp?: string;
    },
  ): void {
    if (!this.server || !event.pageId) return;

    const outbound = this.buildOutboundEvent(
      event.event,
      event.pageId,
      event.payload,
      {
        actorId: event.actorId ?? null,
        timestamp: event.timestamp,
        baseSchemaVersion: event.baseSchemaVersion,
      },
    );

    this.server.to(getBaseRoomName(event.pageId)).emit('message', outbound);
  }

  private async handleSubscribe(client: Socket, data: any): Promise<void> {
    const requestedPageId =
      typeof data?.pageId === 'string' ? data.pageId.trim() : '';
    if (!requestedPageId) {
      client.emit(
        'message',
        this.buildOutboundEvent('base:error', '', {
          code: 'BAD_REQUEST',
          message: 'pageId is required',
        }),
      );
      return;
    }

    const userId = client.data?.userId as string | undefined;
    const workspaceId = client.data?.workspaceId as string | undefined;
    if (!userId || !workspaceId) {
      client.emit(
        'message',
        this.buildOutboundEvent('base:error', requestedPageId, {
          code: 'FORBIDDEN',
          message: 'Authentication required to subscribe to base updates',
        }),
      );
      return;
    }

    const authorizedPage = await this.verifyUserCanViewBase(
      requestedPageId,
      userId,
      workspaceId,
    );
    if (!authorizedPage) {
      client.emit(
        'message',
        this.buildOutboundEvent(
          'base:error',
          requestedPageId,
          {
            code: 'FORBIDDEN',
            message: 'You do not have permission to view this base',
          },
          { actorId: userId },
        ),
      );
      return;
    }

    const pageId = authorizedPage.id || requestedPageId;
    const room = getBaseRoomName(pageId);
    await client.join(room);

    this.socketsById.set(client.id, client);
    let socketPages = this.pagesBySocketId.get(client.id);
    if (!socketPages) {
      socketPages = new Set<string>();
      this.pagesBySocketId.set(client.id, socketPages);
    }
    socketPages.add(pageId);

    if (authorizedPage.spaceId) {
      this.recordPageSpaceMapping(pageId, authorizedPage.spaceId);
    }

    let pagePresence = this.presenceByPageId.get(pageId);
    if (!pagePresence) {
      pagePresence = new Map<string, BasePresenceSnapshotPeer>();
      this.presenceByPageId.set(pageId, pagePresence);
    }

    if (!pagePresence.has(client.id)) {
      pagePresence.set(client.id, {
        userId,
        socketId: client.id,
        pageId,
        rowId: null,
        propertyId: null,
        updatedAt: Date.now(),
      });
    }

    const peers = Array.from(pagePresence.values());
    client.emit(
      'message',
      this.buildOutboundEvent(
        'base:presence:snapshot',
        pageId,
        { peers },
        { actorId: userId },
      ),
    );
  }

  private async handleUnsubscribe(client: Socket, data: any): Promise<void> {
    const pageId = typeof data?.pageId === 'string' ? data.pageId.trim() : '';
    if (!pageId) return;

    const room = getBaseRoomName(pageId);
    await client.leave(room);

    this.removeSocketPageSubscription(client.id, pageId);
    this.removePresenceEntry(pageId, client.id);

    const userId = (client.data?.userId as string | undefined) ?? null;
    const leaveEvent = this.buildOutboundEvent(
      'base:presence:leave',
      pageId,
      {
        userId,
        socketId: client.id,
        pageId,
      },
      { actorId: userId },
    );
    this.broadcastFromClientOrServer(client, room, leaveEvent);
  }

  private handlePresenceUpdate(client: Socket, data: any): void {
    const pageId = typeof data?.pageId === 'string' ? data.pageId.trim() : '';
    if (!pageId) return;

    const room = getBaseRoomName(pageId);
    if (!client.rooms?.has(room)) {
      return;
    }

    const userId = (client.data?.userId as string | undefined) ?? '';
    const peer: BasePresenceSnapshotPeer = {
      userId,
      socketId: client.id,
      pageId,
      rowId: typeof data?.rowId === 'string' ? data.rowId : null,
      propertyId: typeof data?.propertyId === 'string' ? data.propertyId : null,
      updatedAt: Date.now(),
    };

    let pagePresence = this.presenceByPageId.get(pageId);
    if (!pagePresence) {
      pagePresence = new Map<string, BasePresenceSnapshotPeer>();
      this.presenceByPageId.set(pageId, pagePresence);
    }
    pagePresence.set(client.id, peer);

    const presenceEvent = this.buildOutboundEvent(
      'base:presence',
      pageId,
      {
        peer,
        ...peer,
      },
      { actorId: userId || null },
    );
    this.broadcastFromClientOrServer(client, room, presenceEvent);
  }

  private handlePresenceLeave(client: Socket, data: any): void {
    const pageId = typeof data?.pageId === 'string' ? data.pageId.trim() : '';
    if (!pageId) return;

    const room = getBaseRoomName(pageId);
    if (!client.rooms?.has(room)) {
      return;
    }

    this.removePresenceEntry(pageId, client.id);

    const userId = (client.data?.userId as string | undefined) ?? null;
    const leaveEvent = this.buildOutboundEvent(
      'base:presence:leave',
      pageId,
      {
        userId,
        socketId: client.id,
        pageId,
      },
      { actorId: userId },
    );
    this.broadcastFromClientOrServer(client, room, leaveEvent);
  }

  private async verifyUserCanViewBase(
    pageId: string,
    userId: string,
    workspaceId: string,
  ): Promise<Page | null> {
    try {
      let user: User;
      if (this.userRepo) {
        const foundUser = await this.userRepo.findById(userId, workspaceId);
        if (!foundUser || isUserDisabled(foundUser)) {
          return null;
        }
        user = foundUser;
      } else {
        user = { id: userId, workspaceId } as User;
      }

      let workspace: Workspace;
      if (this.workspaceRepo) {
        const foundWorkspace = await this.workspaceRepo.findById(workspaceId);
        if (!foundWorkspace) {
          return null;
        }
        workspace = foundWorkspace;
      } else {
        workspace = { id: workspaceId } as Workspace;
      }

      const accessService = this.resolveAccessService();
      if (accessService) {
        const access = await accessService.resolveReadAccess(
          pageId,
          workspace,
          user,
        );
        if (!access || !access.canView || !access.page) {
          return null;
        }
        return access.page;
      }

      if (this.pageRepo && this.pageAccessService) {
        const page = await this.pageRepo.findById(pageId);
        if (
          !page ||
          page.deletedAt ||
          !page.isBase ||
          page.workspaceId !== workspaceId
        ) {
          return null;
        }
        await this.pageAccessService.validateCanView(page, user);
        return page;
      }

      return null;
    } catch (err) {
      this.logger.debug(
        { err, pageId, userId },
        'Denied base realtime subscription',
      );
      return null;
    }
  }

  private resolveAccessService(): IOpenBaseAccessService | null {
    if (!this.moduleRef) return null;
    try {
      return (
        this.moduleRef.get<IOpenBaseAccessService>(OPEN_BASE_ACCESS_SERVICE, {
          strict: false,
        }) ?? null
      );
    } catch {
      return null;
    }
  }

  private async resolveAuthorizedUserIdsForPage(
    pageId: string,
    candidateUserIds: string[],
    sockets: SocketLike[],
  ): Promise<Set<string>> {
    if (candidateUserIds.length === 0) return new Set<string>();

    if (this.pagePermissionRepo) {
      const allowed = await this.pagePermissionRepo.getUserIdsWithPageAccess(
        pageId,
        candidateUserIds,
      );
      return new Set(allowed);
    }

    const accessService = this.resolveAccessService();
    if (!accessService) {
      return new Set<string>();
    }

    const workspaceByUserId = new Map<string, string>();
    for (const s of sockets) {
      if (s.data?.userId && s.data?.workspaceId) {
        workspaceByUserId.set(s.data.userId, s.data.workspaceId);
      }
    }

    const allowed = new Set<string>();
    for (const uid of candidateUserIds) {
      const wsId = workspaceByUserId.get(uid);
      if (!wsId) continue;
      const page = await this.verifyUserCanViewBase(pageId, uid, wsId);
      if (page) {
        allowed.add(uid);
      }
    }
    return allowed;
  }

  private async evictSocketFromBase(
    sock: SocketLike,
    pageId: string,
    userId: string | null,
  ): Promise<void> {
    const room = getBaseRoomName(pageId);
    if (typeof sock.leave === 'function') {
      await sock.leave(room);
    }
    this.removeSocketPageSubscription(sock.id, pageId);
    this.removePresenceEntry(pageId, sock.id);

    sock.emit(
      'message',
      this.buildOutboundEvent(
        'base:access_revoked',
        pageId,
        {
          pageId,
          reason: 'ACCESS_REVOKED',
        },
        { actorId: userId },
      ),
    );

    if (this.server) {
      this.server.to(room).emit(
        'message',
        this.buildOutboundEvent(
          'base:presence:leave',
          pageId,
          {
            userId,
            socketId: sock.id,
            pageId,
          },
          { actorId: userId },
        ),
      );
    }
  }

  private async fetchRoomSockets(
    room: string,
    pageId: string,
  ): Promise<SocketLike[]> {
    if (this.server && typeof this.server.in === 'function') {
      const roomOp = this.server.in(room);
      if (roomOp && typeof roomOp.fetchSockets === 'function') {
        return (await roomOp.fetchSockets()) as unknown as SocketLike[];
      }
    }

    const fallback: SocketLike[] = [];
    for (const [socketId, pages] of this.pagesBySocketId.entries()) {
      if (pages.has(pageId)) {
        const sock = this.socketsById.get(socketId);
        if (sock) fallback.push(sock);
      }
    }
    return fallback;
  }

  private recordPageSpaceMapping(pageId: string, spaceId: string): void {
    const prevSpaceId = this.spaceIdByPageId.get(pageId);
    if (prevSpaceId && prevSpaceId !== spaceId) {
      this.pageIdsBySpaceId.get(prevSpaceId)?.delete(pageId);
    }
    this.spaceIdByPageId.set(pageId, spaceId);
    let set = this.pageIdsBySpaceId.get(spaceId);
    if (!set) {
      set = new Set<string>();
      this.pageIdsBySpaceId.set(spaceId, set);
    }
    set.add(pageId);
  }

  private removeSocketPageSubscription(socketId: string, pageId: string): void {
    const set = this.pagesBySocketId.get(socketId);
    if (!set) return;
    set.delete(pageId);
    if (set.size === 0) {
      this.pagesBySocketId.delete(socketId);
      this.socketsById.delete(socketId);
    }
  }

  private removePresenceEntry(pageId: string, socketId: string): void {
    const pageMap = this.presenceByPageId.get(pageId);
    if (!pageMap) return;
    pageMap.delete(socketId);
    if (pageMap.size === 0) {
      this.presenceByPageId.delete(pageId);
    }
  }

  private broadcastFromClientOrServer(
    client: Socket,
    room: string,
    event: BaseRealtimeOutboundEvent<any>,
  ): void {
    if (typeof client.to === 'function') {
      client.to(room).emit('message', event);
      return;
    }
    if (this.server) {
      this.server.to(room).emit('message', event);
    }
  }

  private extractInboundEventType(data: any): BaseInboundEventType | null {
    if (!data || typeof data !== 'object') return null;
    const candidate =
      typeof data.event === 'string'
        ? data.event
        : typeof data.operation === 'string'
          ? data.operation
          : null;
    if (!candidate || !BASE_INBOUND_EVENTS.has(candidate)) {
      return null;
    }
    return candidate as BaseInboundEventType;
  }

  private buildOutboundEvent<TPayload>(
    eventType: BaseOutboundEventType,
    pageId: string,
    payload: TPayload,
    opts?: {
      actorId?: string | null;
      timestamp?: string;
      baseSchemaVersion?: number;
    },
  ): BaseRealtimeOutboundEvent<TPayload> {
    return {
      event: eventType,
      operation: eventType,
      pageId,
      actorId: opts?.actorId ?? null,
      timestamp: opts?.timestamp ?? new Date().toISOString(),
      ...(opts?.baseSchemaVersion !== undefined
        ? { baseSchemaVersion: opts.baseSchemaVersion }
        : {}),
      payload,
    };
  }
}
