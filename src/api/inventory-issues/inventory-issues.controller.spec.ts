import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { SUPER_PERMISSION } from '../../constants/permission.constant.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PermissionsService } from '../auth/permissions.service.js';
import { InventoryIssuesController } from './inventory-issues.controller.js';
import { InventoryIssuesService } from './inventory-issues.service.js';

// `InventoryIssuesService` kéo theo `PdfRendererService` và puppeteer (chỉ có bản ESM).
vi.mock('./inventory-issues.service.js', () => ({
  InventoryIssuesService: class {},
}));

describe('InventoryIssuesController', () => {
  let controller: InventoryIssuesController;
  let inventoryIssuesService: Record<string, Mock>;
  let permissionsService: { getPermissionCodes: Mock };
  const caller = { sub: 'credential-id', userId: 'caller-user-id' } as never;
  const issueId = 'issue-id';

  beforeEach(async () => {
    inventoryIssuesService = {
      getInventoryIssues: vi.fn(),
      exportInventoryIssues: vi.fn(),
      getInventoryIssue: vi.fn(),
      exportInventoryIssuePdf: vi.fn(),
      createInventoryIssue: vi.fn(),
      updateInventoryIssue: vi.fn(),
      deleteInventoryIssue: vi.fn(),
      postInventoryIssue: vi.fn(),
      cancelInventoryIssue: vi.fn(),
    };
    permissionsService = { getPermissionCodes: vi.fn() };

    const moduleRef = await Test.createTestingModule({
      controllers: [InventoryIssuesController],
      providers: [
        { provide: InventoryIssuesService, useValue: inventoryIssuesService },
        { provide: PermissionsService, useValue: permissionsService },
      ],
    }).compile();
    controller = moduleRef.get(InventoryIssuesController);
  });

  describe('forwarding to the service', () => {
    it('passes the query of the list and export routes unchanged', async () => {
      const query = { q: 'PXK' } as never;

      await controller.getInventoryIssues(query);
      await controller.exportInventoryIssues(query);

      expect(inventoryIssuesService.getInventoryIssues).toHaveBeenCalledWith(
        query,
      );
      expect(inventoryIssuesService.exportInventoryIssues).toHaveBeenCalledWith(
        query,
      );
    });

    it('passes the issue id of the detail and PDF routes', async () => {
      await controller.getInventoryIssue(issueId);
      await controller.exportInventoryIssuePdf(issueId);

      expect(inventoryIssuesService.getInventoryIssue).toHaveBeenCalledWith(
        issueId,
      );
      expect(
        inventoryIssuesService.exportInventoryIssuePdf,
      ).toHaveBeenCalledWith(issueId);
    });

    it('creates an issue as the caller user id, not the credential id', async () => {
      const body = { items: [] } as never;

      await controller.createInventoryIssue(body, caller);

      expect(inventoryIssuesService.createInventoryIssue).toHaveBeenCalledWith(
        body,
        'caller-user-id',
      );
    });

    it('passes the issue id and body to update', async () => {
      const body = { items: [] } as never;

      await controller.updateInventoryIssue(issueId, body);

      expect(inventoryIssuesService.updateInventoryIssue).toHaveBeenCalledWith(
        issueId,
        body,
      );
    });

    it('passes the issue id to delete', async () => {
      await controller.deleteInventoryIssue(issueId);

      expect(inventoryIssuesService.deleteInventoryIssue).toHaveBeenCalledWith(
        issueId,
      );
    });

    it('posts an issue as the caller user id', async () => {
      const body = { note: 'Đã giao' } as never;

      await controller.postInventoryIssue(issueId, body, caller);

      expect(inventoryIssuesService.postInventoryIssue).toHaveBeenCalledWith(
        issueId,
        body,
        'caller-user-id',
      );
    });
  });

  describe('cancel', () => {
    it('looks up the permissions by credential id', async () => {
      permissionsService.getPermissionCodes.mockResolvedValue([]);

      await controller.cancelInventoryIssue(issueId, caller);

      expect(permissionsService.getPermissionCodes).toHaveBeenCalledWith(
        'credential-id',
      );
    });

    it.each([
      ['outbound:update', ['inventory:update', 'outbound:update'], true],
      ['system:manage', [SUPER_PERMISSION], true],
      ['neither of them', ['inventory:update', 'outbound:read'], false],
    ] as const)(
      'grants the delivery order cancel right when the caller has %s: %j -> %s',
      async (_label, granted, expected) => {
        permissionsService.getPermissionCodes.mockResolvedValue([...granted]);

        await controller.cancelInventoryIssue(issueId, caller);

        expect(
          inventoryIssuesService.cancelInventoryIssue,
        ).toHaveBeenCalledWith(issueId, expected);
      },
    );
  });

  describe('guards', () => {
    it.each([
      ['getInventoryIssues', ['inventory:read']],
      ['exportInventoryIssues', ['inventory:read']],
      ['getInventoryIssue', ['inventory:read']],
      ['exportInventoryIssuePdf', ['inventory:read']],
      ['createInventoryIssue', ['inventory:create']],
      ['updateInventoryIssue', ['inventory:update']],
      ['deleteInventoryIssue', ['inventory:delete']],
      ['postInventoryIssue', ['inventory:update']],
      ['cancelInventoryIssue', ['inventory:update']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          InventoryIssuesController.prototype[handler],
        ),
      ).toEqual(permissions);
    });

    it.each([
      'getInventoryIssues',
      'exportInventoryIssues',
      'getInventoryIssue',
      'exportInventoryIssuePdf',
      'createInventoryIssue',
      'updateInventoryIssue',
      'deleteInventoryIssue',
      'postInventoryIssue',
      'cancelInventoryIssue',
    ] as const)('keeps %s behind a JWT', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          InventoryIssuesController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
