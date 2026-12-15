import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PermissionsService } from '../auth/permissions.service.js';
import { OqcController } from './oqc.controller.js';
import { OqcService } from './oqc.service.js';

vi.mock('./oqc.service.js', () => ({ OqcService: class {} }));

describe('OqcController', () => {
  let controller: OqcController;
  let oqcService: Record<string, Mock>;
  const caller = { sub: 'credential-id', userId: 'caller-user-id' } as never;
  const oqcId = 'oqc-id';

  beforeEach(async () => {
    oqcService = {
      getOqcs: vi.fn(),
      exportOqc: vi.fn(),
      getOqc: vi.fn(),
      confirmOqc: vi.fn(),
      deleteOqc: vi.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [OqcController],
      providers: [
        { provide: OqcService, useValue: oqcService },
        {
          provide: PermissionsService,
          useValue: { getPermissionCodes: vi.fn() },
        },
      ],
    }).compile();
    controller = moduleRef.get(OqcController);
  });

  describe('forwarding to the service', () => {
    it('passes the query of the list and export routes unchanged', async () => {
      const listQuery = { limit: 10 } as never;
      const exportQuery = { q: 'OQC' } as never;

      await controller.getOqcs(listQuery);
      await controller.exportOqc(exportQuery);

      expect(oqcService.getOqcs).toHaveBeenCalledWith(listQuery);
      expect(oqcService.exportOqc).toHaveBeenCalledWith(exportQuery);
    });

    it('passes the OQC id of the detail route', async () => {
      await controller.getOqc(oqcId);

      expect(oqcService.getOqc).toHaveBeenCalledWith(oqcId);
    });

    it('confirms as the caller user id, not the credential id', async () => {
      const body = { result: 'PASS' } as never;

      await controller.confirmOqc(oqcId, body, caller);

      expect(oqcService.confirmOqc).toHaveBeenCalledWith(
        oqcId,
        body,
        'caller-user-id',
      );
    });

    it('passes the OQC id of the delete route', async () => {
      await controller.deleteOqc(oqcId);

      expect(oqcService.deleteOqc).toHaveBeenCalledWith(oqcId);
    });
  });

  describe('permissions', () => {
    it.each([
      ['getOqcs', ['oqc:read']],
      ['exportOqc', ['oqc:read']],
      ['getOqc', ['oqc:read']],
      ['confirmOqc', ['oqc:update']],
      ['deleteOqc', ['oqc:delete']],
    ] as const)('%s requires %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(PERMISSIONS_KEY, OqcController.prototype[handler]),
      ).toEqual(permissions);
    });

    it.each([
      'getOqcs',
      'exportOqc',
      'getOqc',
      'confirmOqc',
      'deleteOqc',
    ] as const)('%s is not public', (handler) => {
      expect(
        Reflect.getMetadata(IS_PUBLIC_KEY, OqcController.prototype[handler]),
      ).toBeFalsy();
    });

    it('pins every handler of the controller', () => {
      const handlers = Object.getOwnPropertyNames(OqcController.prototype)
        .filter((name) => name !== 'constructor')
        .sort();

      expect(handlers).toEqual(
        ['confirmOqc', 'deleteOqc', 'exportOqc', 'getOqc', 'getOqcs'].sort(),
      );
    });
  });
});
