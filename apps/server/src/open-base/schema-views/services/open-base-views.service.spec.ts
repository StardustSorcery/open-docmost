import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Page, User, Workspace } from '@docmost/db/types/entity.types';
import type { IBaseProperty, IBaseView } from '../../open-base.interfaces';
import { OpenBaseViewsService } from './open-base-views.service';

const WORKSPACE_ID = '01950000-0000-7000-8000-000000000001';
const SPACE_ID = '01950000-0000-7000-8000-000000000002';
const BASE_PAGE_ID = '01950000-0000-7000-8000-000000000010';
const USER_ID = '01950000-0000-7000-8000-000000000099';
const VIEW_1_ID = '01950000-0000-7000-8000-000000000071';
const VIEW_2_ID = '01950000-0000-7000-8000-000000000072';

const NOW_ISO = '2026-06-01T12:00:00.000Z';

function makeWorkspace(): Workspace {
  return { id: WORKSPACE_ID } as unknown as Workspace;
}

function makeUser(): User {
  return { id: USER_ID, workspaceId: WORKSPACE_ID } as unknown as User;
}

function makeBasePage(): Page {
  return {
    id: BASE_PAGE_ID,
    spaceId: SPACE_ID,
    workspaceId: WORKSPACE_ID,
    isBase: true,
    isLocked: false,
  } as unknown as Page;
}

function makeView(overrides: Partial<IBaseView> = {}): IBaseView {
  return {
    id: VIEW_1_ID,
    pageId: BASE_PAGE_ID,
    name: 'Table',
    type: 'table',
    position: 'a0',
    config: { columnOrder: ['prp1', 'prp2'], wrapCells: false },
    workspaceId: WORKSPACE_ID,
    creatorId: USER_ID,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides,
  };
}

function createSubject() {
  const trxSentinel = { __trx: true };
  const repo = {
    withTransaction: jest.fn(async (fn: (trx: any) => Promise<any>) =>
      fn(trxSentinel),
    ),
    findViewsByPageId: jest.fn().mockResolvedValue([]),
    findViewById: jest.fn(),
    countViewsByPageId: jest.fn().mockResolvedValue(1),
    findAlivePropertiesByPageId: jest.fn().mockResolvedValue([
      { id: 'prp1', type: 'text' },
      { id: 'prp2', type: 'status' },
    ] as Partial<IBaseProperty>[]),
    insertView: jest.fn(async (row: any) => ({
      id: VIEW_2_ID,
      ...row,
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    })),
    updateView: jest.fn(
      async (_pageId: string, _viewId: string, patch: any) => ({
        ...makeView(),
        ...patch,
        updatedAt: NOW_ISO,
      }),
    ),
    deleteView: jest.fn(),
  };

  const accessService = {
    requireEditAccess: jest.fn().mockResolvedValue({
      page: makeBasePage(),
      hasRestriction: false,
    }),
  };

  const realtimePublisher = {
    publishBaseEvent: jest.fn(),
  };

  const eventEmitter = {
    emit: jest.fn(),
  };

  const service = new OpenBaseViewsService(
    repo as any,
    accessService as any,
    realtimePublisher as any,
    eventEmitter as any,
  );

  return { service, repo, accessService, realtimePublisher, eventEmitter };
}

describe('OpenBaseViewsService', () => {
  describe('createView', () => {
    it('defaults type to table, appends numeric suffix on duplicate default name, and seeds columnOrder', async () => {
      const { service, repo, realtimePublisher } = createSubject();
      repo.findViewsByPageId.mockResolvedValue([
        makeView({ id: VIEW_1_ID, name: 'Table', position: 'a0' }),
      ]);

      const res = await service.createView(makeUser(), makeWorkspace(), {
        pageId: BASE_PAGE_ID,
      });

      expect(res.view.name).toBe('Table 2');
      expect(res.view.type).toBe('table');
      expect(res.view.config.columnOrder).toEqual(['prp1', 'prp2']);
      expect(res.view.position > 'a0').toBe(true);
      expect(realtimePublisher.publishBaseEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'base:view:created',
          pageId: BASE_PAGE_ID,
        }),
      );
    });

    it('creates a board view with default name Board and auto-picks status column for groupByPropertyId when omitted', async () => {
      const { service, repo } = createSubject();
      repo.findViewsByPageId.mockResolvedValue([
        makeView({ id: VIEW_1_ID, name: 'Table', position: 'a0' }),
      ]);

      const res = await service.createView(makeUser(), makeWorkspace(), {
        pageId: BASE_PAGE_ID,
        type: 'board',
      });

      expect(res.view.name).toBe('Board');
      expect(res.view.type).toBe('board');
      expect(res.view.config.groupByPropertyId).toBe('prp2');
    });
  });

  describe('updateView', () => {
    it('shallow-merges config, updates name/type/position, and broadcasts base:view:updated', async () => {
      const { service, repo, realtimePublisher } = createSubject();
      const v1 = makeView({
        id: VIEW_1_ID,
        position: 'a0',
        config: { columnOrder: ['prp1', 'prp2'], wrapCells: true },
      });
      const v2 = makeView({
        id: VIEW_2_ID,
        name: 'Board',
        type: 'board',
        position: 'a1',
      });

      repo.findViewById.mockResolvedValue(v1);
      repo.findViewsByPageId.mockResolvedValue([v1, v2]);

      const res = await service.updateView(makeUser(), makeWorkspace(), {
        pageId: BASE_PAGE_ID,
        viewId: VIEW_1_ID,
        name: 'Active Tasks',
        config: {
          columnWidths: { prp1: 260 },
          sorts: [{ propertyId: 'prp1', direction: 'asc' }],
        },
        afterViewId: VIEW_2_ID,
      });

      expect(res.view.name).toBe('Active Tasks');
      expect(res.view.config).toEqual({
        columnOrder: ['prp1', 'prp2'],
        wrapCells: true,
        columnWidths: { prp1: 260 },
        sorts: [{ propertyId: 'prp1', direction: 'asc' }],
      });
      expect(res.view.position > 'a1').toBe(true);
      expect(realtimePublisher.publishBaseEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'base:view:updated',
          pageId: BASE_PAGE_ID,
        }),
      );
    });

    it('rejects columnWidths outside 80..800 with BadRequestException', async () => {
      const { service, repo } = createSubject();
      repo.findViewById.mockResolvedValue(makeView());

      await expect(
        service.updateView(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
          viewId: VIEW_1_ID,
          config: { columnWidths: { prp1: 40 } },
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.updateView(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
          viewId: VIEW_1_ID,
          config: { columnWidths: { prp1: 950 } },
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects invalid filter operators and invalid sort directions with BadRequestException', async () => {
      const { service, repo } = createSubject();
      repo.findViewById.mockResolvedValue(makeView());

      await expect(
        service.updateView(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
          viewId: VIEW_1_ID,
          config: {
            filters: [
              {
                id: 'f1',
                propertyId: 'prp1',
                operator: 'invalid_op' as any,
              },
            ],
          },
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.updateView(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
          viewId: VIEW_1_ID,
          config: {
            sorts: [{ propertyId: 'prp1', direction: 'sideways' as any }],
          },
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException when updating a non-existent view', async () => {
      const { service, repo } = createSubject();
      repo.findViewById.mockResolvedValue(null);

      await expect(
        service.updateView(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
          viewId: 'missing-view',
          name: 'Renamed',
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('deleteView', () => {
    it('blocks deleting the last remaining view of a base', async () => {
      const { service, repo } = createSubject();
      repo.findViewById.mockResolvedValue(makeView());
      repo.countViewsByPageId.mockResolvedValue(1);

      await expect(
        service.deleteView(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
          viewId: VIEW_1_ID,
        }),
      ).rejects.toThrow(
        new BadRequestException('Cannot delete the last view of a base'),
      );
      expect(repo.deleteView).not.toHaveBeenCalled();
    });

    it('deletes a view when at least 2 views exist and broadcasts base:view:deleted', async () => {
      const { service, repo, realtimePublisher } = createSubject();
      repo.findViewById.mockResolvedValue(makeView({ id: VIEW_2_ID }));
      repo.countViewsByPageId.mockResolvedValue(2);

      const res = await service.deleteView(makeUser(), makeWorkspace(), {
        pageId: BASE_PAGE_ID,
        viewId: VIEW_2_ID,
      });

      expect(repo.deleteView).toHaveBeenCalledWith(
        BASE_PAGE_ID,
        VIEW_2_ID,
        expect.anything(),
      );
      expect(res).toEqual({ deletedViewId: VIEW_2_ID });
      expect(realtimePublisher.publishBaseEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'base:view:deleted',
          pageId: BASE_PAGE_ID,
          payload: { deletedViewId: VIEW_2_ID },
        }),
      );
    });
  });
});
