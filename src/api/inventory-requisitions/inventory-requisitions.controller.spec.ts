import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { InventoryRequisitionLinesService } from './inventory-requisition-lines.service.js';
import { InventoryRequisitionPdfService } from './inventory-requisition-pdf.service.js';
import { InventoryRequisitionsController } from './inventory-requisitions.controller.js';
import { InventoryRequisitionsService } from './inventory-requisitions.service.js';

// `InventoryRequisitionPdfService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('./inventory-requisition-pdf.service.js', () => ({
  InventoryRequisitionPdfService: class {},
}));

describe('InventoryRequisitionsController', () => {
  let controller: InventoryRequisitionsController;
  let requisitionsService: Record<string, Mock>;
  let linesService: { getRequisitionPickerLines: Mock };
  let pdfService: { exportInventoryRequisitionPdf: Mock };
  const caller = { userId: 'caller-user-id' } as never;
  const requisitionId = 'requisition-id';

  beforeEach(async () => {
    requisitionsService = {
      getInventoryRequisitions: vi.fn(),
      getInventoryRequisition: vi.fn(),
      createInventoryRequisition: vi.fn(),
      updateInventoryRequisition: vi.fn(),
      deleteInventoryRequisition: vi.fn(),
      sendInventoryRequisition: vi.fn(),
      approveInventoryRequisition: vi.fn(),
      rejectInventoryRequisition: vi.fn(),
      cancelInventoryRequisition: vi.fn(),
    };
    linesService = { getRequisitionPickerLines: vi.fn() };
    pdfService = { exportInventoryRequisitionPdf: vi.fn() };

    const moduleRef = await Test.createTestingModule({
      controllers: [InventoryRequisitionsController],
      providers: [
        {
          provide: InventoryRequisitionsService,
          useValue: requisitionsService,
        },
        { provide: InventoryRequisitionLinesService, useValue: linesService },
        { provide: InventoryRequisitionPdfService, useValue: pdfService },
      ],
    }).compile();
    controller = moduleRef.get(InventoryRequisitionsController);
  });

  describe('forwarding to the services', () => {
    it('sends the list query to the requisitions service and the picker query to the lines service', async () => {
      const listQuery = { q: 'MR-1' } as never;
      const pickerQuery = { productionJobId: 'job-id' } as never;

      await controller.getInventoryRequisitions(listQuery);
      await controller.getRequisitionLines(pickerQuery);

      expect(requisitionsService.getInventoryRequisitions).toHaveBeenCalledWith(
        listQuery,
      );
      expect(linesService.getRequisitionPickerLines).toHaveBeenCalledWith(
        pickerQuery,
      );
    });

    it('sends the id to detail, delete, cancel and PDF, the PDF going to its own service', async () => {
      await controller.getInventoryRequisition(requisitionId);
      await controller.deleteInventoryRequisition(requisitionId);
      await controller.cancelInventoryRequisition(requisitionId);
      await controller.exportInventoryRequisitionPdf(requisitionId);

      expect(requisitionsService.getInventoryRequisition).toHaveBeenCalledWith(
        requisitionId,
      );
      expect(
        requisitionsService.deleteInventoryRequisition,
      ).toHaveBeenCalledWith(requisitionId);
      expect(
        requisitionsService.cancelInventoryRequisition,
      ).toHaveBeenCalledWith(requisitionId);
      expect(pdfService.exportInventoryRequisitionPdf).toHaveBeenCalledWith(
        requisitionId,
      );
    });

    it('passes the user id of the caller when creating', async () => {
      const body = { type: 'OTHER' } as never;

      await controller.createInventoryRequisition(body, caller);

      expect(
        requisitionsService.createInventoryRequisition,
      ).toHaveBeenCalledWith(body, 'caller-user-id');
    });

    it('passes the body without a caller when updating', async () => {
      const body = { items: [] } as never;

      await controller.updateInventoryRequisition(requisitionId, body);

      expect(
        requisitionsService.updateInventoryRequisition,
      ).toHaveBeenCalledWith(requisitionId, body);
    });

    it('passes the user id of the caller when sending and approving', async () => {
      await controller.sendInventoryRequisition(requisitionId, caller);
      await controller.approveInventoryRequisition(requisitionId, caller);

      expect(requisitionsService.sendInventoryRequisition).toHaveBeenCalledWith(
        requisitionId,
        'caller-user-id',
      );
      expect(
        requisitionsService.approveInventoryRequisition,
      ).toHaveBeenCalledWith(requisitionId, 'caller-user-id');
    });

    it('passes the reason and the user id of the caller when rejecting', async () => {
      const body = { reason: 'Thiếu thông tin' };

      await controller.rejectInventoryRequisition(requisitionId, body, caller);

      expect(
        requisitionsService.rejectInventoryRequisition,
      ).toHaveBeenCalledWith(requisitionId, body, 'caller-user-id');
    });
  });

  it.each([
    ['getInventoryRequisitions', ['inventory-requisitions:read']],
    ['getRequisitionLines', ['inventory-requisitions:read']],
    ['getInventoryRequisition', ['inventory-requisitions:read']],
    ['exportInventoryRequisitionPdf', ['inventory-requisitions:read']],
    ['createInventoryRequisition', ['inventory-requisitions:create']],
    ['updateInventoryRequisition', ['inventory-requisitions:update']],
    ['deleteInventoryRequisition', ['inventory-requisitions:delete']],
    ['sendInventoryRequisition', ['inventory-requisitions:update']],
    ['approveInventoryRequisition', ['inventory-requisitions:approve']],
    ['rejectInventoryRequisition', ['inventory-requisitions:approve']],
    ['cancelInventoryRequisition', ['inventory-requisitions:update']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        InventoryRequisitionsController.prototype[handler],
      ),
    ).toEqual(permissions);
  });

  it.each([
    'getInventoryRequisitions',
    'getRequisitionLines',
    'getInventoryRequisition',
    'exportInventoryRequisitionPdf',
    'createInventoryRequisition',
    'updateInventoryRequisition',
    'deleteInventoryRequisition',
    'sendInventoryRequisition',
    'approveInventoryRequisition',
    'rejectInventoryRequisition',
    'cancelInventoryRequisition',
  ] as const)('keeps %s behind login', (handler) => {
    expect(
      Reflect.getMetadata(
        IS_PUBLIC_KEY,
        InventoryRequisitionsController.prototype[handler],
      ),
    ).toBeUndefined();
  });
});
