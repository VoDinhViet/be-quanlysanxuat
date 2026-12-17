import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import postgres from 'postgres';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  partnerPeople,
  businessPartners,
  PartnerStatus,
} from '../../database/schemas/index.js';
import {
  chainableMock,
  QueryMockArgs,
} from '../../test-utils/chainable-mock.js';
import { OrderBy } from '../../constants/app.constant.js';
import { BusinessPartnersService } from './business-partners.service.js';

const partnerId = 'partner-id';
const userId = 'user-id';
const storedPartner = {
  id: partnerId,
  code: 'KH001',
  name: 'Khách một',
  partnerGroupId: 'group-id',
  taxCode: '0101',
  status: PartnerStatus.ACTIVE,
  phoneNumber: null,
  email: null,
  address: null,
  note: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  deletedAt: null,
};
const storedPerson = {
  position: null,
  phoneNumber: null,
  email: null,
  note: null,
};
const newPartner = {
  code: 'KH002',
  name: 'Khách hai',
  partnerGroupId: 'group-id',
};

// postgres.PostgresError có constructor riêng; dựng bằng prototype để khỏi cần kết nối thật.
const uniqueViolation = () => {
  const cause = Object.assign(Object.create(postgres.PostgresError.prototype), {
    code: '23505',
  }) as Error;
  return new Error('insert failed', { cause });
};

describe('BusinessPartnersService', () => {
  let service: BusinessPartnersService;
  let insertedValues: Mock;
  let insertedPartnerPersonValues: Mock;
  let updatedValues: Mock;
  let softDeleteValues: Mock;
  let txDelete: Mock;
  let txUpdate: Mock;
  let mockDb: {
    query: {
      businessPartners: { findFirst: Mock; findMany: Mock };
      partnerGroups: { findFirst: Mock };
      partnerPeople: { findMany: Mock };
      orders: { findFirst: Mock };
    };
    select: Mock;
    update: Mock;
    transaction: Mock;
  };

  beforeEach(async () => {
    insertedPartnerPersonValues = vi.fn().mockResolvedValue(undefined);
    insertedValues = vi.fn(() => ({
      returning: vi.fn().mockResolvedValue([storedPartner]),
    }));
    updatedValues = vi.fn(() => ({ where: vi.fn() }));
    txUpdate = vi.fn(() => ({ set: updatedValues }));
    txDelete = vi.fn(() => ({
      where: vi.fn().mockResolvedValue(undefined),
    }));
    const tx = {
      insert: vi.fn((table: unknown) =>
        table === partnerPeople
          ? { values: insertedPartnerPersonValues }
          : { values: insertedValues },
      ),
      update: txUpdate,
      delete: txDelete,
      get query() {
        return mockDb.query;
      },
    };
    softDeleteValues = vi.fn(() => ({ where: vi.fn() }));
    mockDb = {
      query: {
        businessPartners: { findFirst: vi.fn(), findMany: vi.fn() },
        partnerGroups: { findFirst: vi.fn() },
        partnerPeople: {
          findMany: vi.fn().mockResolvedValue([{ id: 'stored-person-id' }]),
        },
        orders: { findFirst: vi.fn() },
      },
      select: chainableMock([]),
      update: vi.fn(() => ({ set: softDeleteValues })),
      transaction: vi.fn(
        (callback: (transaction: typeof tx) => Promise<void>) => callback(tx),
      ),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        BusinessPartnersService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(BusinessPartnersService);
  });

  describe('getBusinessPartners', () => {
    it('pages the list and reports the total', async () => {
      mockDb.query.businessPartners.findMany.mockResolvedValue([
        {
          ...storedPartner,
          group: { id: 'group-id', code: 'G', name: 'Nhóm' },
          creatorBy: null,
          people: [],
        },
      ]);
      mockDb.select = chainableMock([{ total: 45 }]);

      const businessPartners = await service.getBusinessPartners({
        limit: 20,
        page: 2,
        order: OrderBy.ASC,
      });

      const [queryArgs] = mockDb.query.businessPartners.findMany.mock
        .calls[0] as QueryMockArgs[];
      expect(queryArgs).toMatchObject({ limit: 20, offset: 20 });
      expect(businessPartners.data).toHaveLength(1);
      expect(businessPartners.pagination).toMatchObject({
        totalRecords: 45,
        totalPages: 3,
        currentPage: 2,
      });
    });
  });

  describe('getBusinessPartnerOptions', () => {
    it('caps the dropdown list at 100 businessPartners and exposes only id, code and name', async () => {
      mockDb.query.businessPartners.findMany.mockResolvedValue([
        { ...storedPartner, email: 'a@b.c' },
      ]);

      const options = await service.getBusinessPartnerOptions({});

      const [queryArgs] = mockDb.query.businessPartners.findMany.mock
        .calls[0] as QueryMockArgs[];
      expect(queryArgs.limit).toBe(100);
      expect(options).toEqual([
        { id: partnerId, code: 'KH001', name: 'Khách một' },
      ]);
    });
  });

  describe('getBusinessPartner', () => {
    it('answers 404 E009 when the partner does not exist', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(undefined);

      await expect(service.getBusinessPartner(partnerId)).rejects.toMatchObject(
        {
          status: HttpStatus.NOT_FOUND,
          response: { errorCode: ErrorCode.E009 },
        },
      );
    });

    it('returns the partner with its group and people', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue({
        ...storedPartner,
        group: { id: 'group-id', code: 'G', name: 'Nhóm', extra: 1 },
        creatorBy: null,
        people: [
          {
            ...storedPerson,
            id: 'person-id',
            name: 'Lan',
            isPrimary: true,
            partnerId,
          },
        ],
      });

      const partner = await service.getBusinessPartner(partnerId);

      expect(partner.group).toMatchObject({ id: 'group-id', code: 'G' });
      expect(partner.people).toEqual([
        expect.objectContaining({ id: 'person-id', name: 'Lan' }),
      ]);
      expect(partner.people[0]).not.toHaveProperty('partnerId');
    });
  });

  describe('getPartnerPeople', () => {
    it('answers 404 E009 before reading people of a missing partner', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(undefined);

      await expect(service.getPartnerPeople(partnerId)).rejects.toMatchObject({
        response: { errorCode: ErrorCode.E009 },
      });
      expect(mockDb.query.partnerPeople.findMany).not.toHaveBeenCalled();
    });

    it('lists the primary person first, then the oldest', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(storedPartner);
      mockDb.query.partnerPeople.findMany.mockResolvedValue([
        { ...storedPerson, id: 'person-1', name: 'Lan', isPrimary: true },
      ]);

      const people = await service.getPartnerPeople(partnerId);

      const [queryArgs] = mockDb.query.partnerPeople.findMany.mock
        .calls[0] as QueryMockArgs[];
      expect(Object.entries(queryArgs.orderBy as object)).toEqual([
        ['isPrimary', 'desc'],
        ['createdAt', 'asc'],
      ]);
      expect(people).toHaveLength(1);
    });
  });

  describe('createBusinessPartner', () => {
    it('stamps the creator and leaves the status to the column default when none is sent', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(undefined);
      mockDb.query.partnerGroups.findFirst.mockResolvedValue({
        id: 'group-id',
      });

      await service.createBusinessPartner(newPartner, userId);

      expect(insertedValues).toHaveBeenCalledWith({
        ...newPartner,
        createdBy: userId,
      });
      expect(insertedPartnerPersonValues).not.toHaveBeenCalled();
    });

    it('keeps the status the caller sends', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(undefined);
      mockDb.query.partnerGroups.findFirst.mockResolvedValue({
        id: 'group-id',
      });

      await service.createBusinessPartner(
        { ...newPartner, status: PartnerStatus.PAUSED },
        userId,
      );

      expect(insertedValues).toHaveBeenCalledWith(
        expect.objectContaining({ status: PartnerStatus.PAUSED }),
      );
    });

    it('writes the people in the same transaction and defaults isPrimary to false', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(undefined);
      mockDb.query.partnerGroups.findFirst.mockResolvedValue({
        id: 'group-id',
      });

      await service.createBusinessPartner(
        {
          ...newPartner,
          people: [
            { name: 'Lan', isPrimary: true },
            { name: 'Hà', phoneNumber: '0900000000' },
          ],
        },
        userId,
      );

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      const [partnerValues] = insertedValues.mock.calls[0] as unknown[];
      expect(partnerValues).not.toHaveProperty('people');
      expect(insertedPartnerPersonValues).toHaveBeenCalledWith([
        expect.objectContaining({ partnerId, name: 'Lan', isPrimary: true }),
        expect.objectContaining({
          partnerId,
          name: 'Hà',
          phoneNumber: '0900000000',
          isPrimary: false,
        }),
      ]);
    });

    it('rejects a taken code with 409 E024 and writes nothing', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValueOnce({
        id: 'other',
      });

      await expect(
        service.createBusinessPartner(newPartner, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E024 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a taken tax code with 409 E025 and writes nothing', async () => {
      mockDb.query.businessPartners.findFirst
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ id: 'other' });

      await expect(
        service.createBusinessPartner(
          { ...newPartner, taxCode: '0101' },
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E025 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('skips the tax code lookup when no tax code is sent', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(undefined);
      mockDb.query.partnerGroups.findFirst.mockResolvedValue({
        id: 'group-id',
      });

      await service.createBusinessPartner(newPartner, userId);

      expect(mockDb.query.businessPartners.findFirst).toHaveBeenCalledTimes(1);
    });

    it('rejects a missing partner group with 404 E026 after the uniqueness checks', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(undefined);
      mockDb.query.partnerGroups.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createBusinessPartner(newPartner, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E026 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('turns a unique violation raised by the insert into 409 E024', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(undefined);
      mockDb.query.partnerGroups.findFirst.mockResolvedValue({
        id: 'group-id',
      });
      insertedValues.mockImplementation(() => ({
        returning: vi.fn().mockRejectedValue(uniqueViolation()),
      }));

      await expect(
        service.createBusinessPartner(newPartner, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E024 },
      });
    });

    it('rethrows an insert error that is not a unique violation', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(undefined);
      mockDb.query.partnerGroups.findFirst.mockResolvedValue({
        id: 'group-id',
      });
      insertedValues.mockImplementation(() => ({
        returning: vi.fn().mockRejectedValue(new Error('connection lost')),
      }));

      await expect(
        service.createBusinessPartner(newPartner, userId),
      ).rejects.toThrow('connection lost');
    });
  });

  describe('updateBusinessPartner', () => {
    it('answers 404 E009 when the partner does not exist', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateBusinessPartner(partnerId, { name: 'Mới' }),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E009 } });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('updates only the fields that are sent and leaves the people alone', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(storedPartner);

      await service.updateBusinessPartner(partnerId, { name: 'Tên mới' });

      expect(updatedValues).toHaveBeenCalledWith({ name: 'Tên mới' });
      expect(txDelete).not.toHaveBeenCalled();
    });

    it('replaces the people without updating the partner when the body only has people', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(storedPartner);

      await service.updateBusinessPartner(partnerId, {
        people: [{ name: 'Lan', isPrimary: true }],
      });

      expect(txUpdate).not.toHaveBeenCalledWith(businessPartners);
      expect(txDelete).toHaveBeenCalledTimes(1);
      expect(insertedPartnerPersonValues).toHaveBeenCalledTimes(1);
    });

    it('does not look the group up when no group is sent', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(storedPartner);

      await service.updateBusinessPartner(partnerId, { name: 'Tên mới' });

      expect(mockDb.query.partnerGroups.findFirst).not.toHaveBeenCalled();
    });

    it('replaces all people when a people list is sent', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(storedPartner);

      await service.updateBusinessPartner(partnerId, {
        people: [{ name: 'Lan', isPrimary: true }],
      });

      expect(txDelete).toHaveBeenCalledTimes(1);
      expect(insertedPartnerPersonValues).toHaveBeenCalledWith([
        expect.objectContaining({ partnerId, name: 'Lan', isPrimary: true }),
      ]);
    });

    it('clears every person when an empty list is sent', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(storedPartner);

      await service.updateBusinessPartner(partnerId, { people: [] });

      expect(txDelete).toHaveBeenCalledTimes(1);
      expect(insertedPartnerPersonValues).not.toHaveBeenCalled();
    });

    it('rejects a code another partner uses with 409 E024', async () => {
      mockDb.query.businessPartners.findFirst
        .mockResolvedValueOnce(storedPartner)
        .mockResolvedValueOnce({ id: 'other' });

      await expect(
        service.updateBusinessPartner(partnerId, { code: 'TAKEN' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E024 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a tax code another partner uses with 409 E025', async () => {
      mockDb.query.businessPartners.findFirst
        .mockResolvedValueOnce(storedPartner)
        .mockResolvedValueOnce({ id: 'other' });

      await expect(
        service.updateBusinessPartner(partnerId, { taxCode: '0202' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E025 },
      });
    });

    it('rejects a missing partner group with 404 E026', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(storedPartner);
      mockDb.query.partnerGroups.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateBusinessPartner(partnerId, {
          partnerGroupId: 'missing-group',
        }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E026 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('turns a unique violation raised by the update into 409 E024 and keeps the people', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(storedPartner);
      updatedValues.mockImplementation(() => ({
        where: vi.fn().mockRejectedValue(uniqueViolation()),
      }));

      await expect(
        service.updateBusinessPartner(partnerId, {
          name: 'Tên mới',
          people: [{ name: 'Lan' }],
        }),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E024 } });
      expect(txDelete).not.toHaveBeenCalled();
    });
  });

  describe('deleteBusinessPartner', () => {
    it('answers 404 E009 when the partner does not exist', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(undefined);

      await expect(
        service.deleteBusinessPartner(partnerId),
      ).rejects.toMatchObject({
        response: { errorCode: ErrorCode.E009 },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it.each([
      ['a sales order', [{ id: 'order-id' }], []],
      ['an outbound order', [], [{ id: 'outbound-order-id' }]],
    ])(
      'refuses to delete a partner that still has %s with 409 E246',
      async (_label, orders, outboundOrders) => {
        mockDb.query.businessPartners.findFirst.mockResolvedValue(
          storedPartner,
        );
        mockDb.select = vi
          .fn()
          .mockReturnValueOnce(chainableMock(orders)())
          .mockReturnValueOnce(chainableMock(outboundOrders)());

        await expect(
          service.deleteBusinessPartner(partnerId),
        ).rejects.toMatchObject({
          status: HttpStatus.CONFLICT,
          response: { errorCode: ErrorCode.E246 },
        });
        expect(mockDb.update).not.toHaveBeenCalled();
      },
    );

    it('soft deletes a partner nobody refers to', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(storedPartner);
      mockDb.select = chainableMock([]);

      await service.deleteBusinessPartner(partnerId);

      expect(softDeleteValues).toHaveBeenCalledWith({
        deletedAt: expect.any(Date) as Date,
      });
    });
  });
});
