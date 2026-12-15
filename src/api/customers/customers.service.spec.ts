import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import postgres from 'postgres';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import {
  customerContacts,
  customers,
  CustomerStatus,
} from '../../database/schemas';
import { chainableMock, QueryMockArgs } from '../../test-utils/chainable-mock';
import { PageOptionsDto } from '../../common/dto/offset-pagination/page-options.dto';
import { CustomersService } from './customers.service';

const customerId = 'customer-id';
const userId = 'user-id';
const storedCustomer = {
  id: customerId,
  code: 'KH001',
  name: 'Khách một',
  customerGroupId: 'group-id',
  taxCode: '0101',
  status: CustomerStatus.ACTIVE,
  deletedAt: null,
};
const newCustomer = {
  code: 'KH002',
  name: 'Khách hai',
  customerGroupId: 'group-id',
};

// postgres.PostgresError có constructor riêng; dựng bằng prototype để khỏi cần kết nối thật.
const uniqueViolation = () => {
  const cause = Object.assign(Object.create(postgres.PostgresError.prototype), {
    code: '23505',
  }) as Error;
  return new Error('insert failed', { cause });
};

describe('CustomersService', () => {
  let service: CustomersService;
  let insertedValues: jest.Mock;
  let insertedContactValues: jest.Mock;
  let updatedValues: jest.Mock;
  let softDeleteValues: jest.Mock;
  let txDelete: jest.Mock;
  let txUpdate: jest.Mock;
  let mockDb: {
    query: {
      customers: { findFirst: jest.Mock; findMany: jest.Mock };
      customerGroups: { findFirst: jest.Mock };
      customerContacts: { findMany: jest.Mock };
      orders: { findFirst: jest.Mock };
    };
    select: jest.Mock;
    update: jest.Mock;
    transaction: jest.Mock;
  };

  beforeEach(async () => {
    insertedContactValues = jest.fn().mockResolvedValue(undefined);
    insertedValues = jest.fn(() => ({
      returning: jest.fn().mockResolvedValue([storedCustomer]),
    }));
    updatedValues = jest.fn(() => ({ where: jest.fn() }));
    txUpdate = jest.fn(() => ({ set: updatedValues }));
    txDelete = jest.fn(() => ({
      where: jest.fn().mockResolvedValue(undefined),
    }));
    const tx = {
      insert: jest.fn((table: unknown) =>
        table === customerContacts
          ? { values: insertedContactValues }
          : { values: insertedValues },
      ),
      update: txUpdate,
      delete: txDelete,
      get query() {
        return mockDb.query;
      },
    };
    softDeleteValues = jest.fn(() => ({ where: jest.fn() }));
    mockDb = {
      query: {
        customers: { findFirst: jest.fn(), findMany: jest.fn() },
        customerGroups: { findFirst: jest.fn() },
        customerContacts: {
          findMany: jest.fn().mockResolvedValue([{ id: 'stored-contact-id' }]),
        },
        orders: { findFirst: jest.fn() },
      },
      select: chainableMock([]),
      update: jest.fn(() => ({ set: softDeleteValues })),
      transaction: jest.fn(
        (callback: (transaction: typeof tx) => Promise<void>) => callback(tx),
      ),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [CustomersService, { provide: DRIZZLE, useValue: mockDb }],
    }).compile();
    service = moduleRef.get(CustomersService);
  });

  describe('getCustomers', () => {
    it('pages the list and reports the total', async () => {
      mockDb.query.customers.findMany.mockResolvedValue([
        {
          ...storedCustomer,
          group: { id: 'group-id', code: 'G', name: 'Nhóm' },
          creatorBy: null,
          contacts: [],
        },
      ]);
      mockDb.select = chainableMock([{ total: 45 }]);

      const customers = await service.getCustomers(
        Object.assign(new PageOptionsDto(), { limit: 20, page: 2 }),
      );

      const [queryArgs] = mockDb.query.customers.findMany.mock
        .calls[0] as QueryMockArgs[];
      expect(queryArgs).toMatchObject({ limit: 20, offset: 20 });
      expect(customers.data).toHaveLength(1);
      expect(customers.pagination).toMatchObject({
        totalRecords: 45,
        totalPages: 3,
        currentPage: 2,
      });
    });
  });

  describe('getCustomerOptions', () => {
    it('caps the dropdown list at 100 customers and exposes only id, code and name', async () => {
      mockDb.query.customers.findMany.mockResolvedValue([
        { ...storedCustomer, email: 'a@b.c' },
      ]);

      const options = await service.getCustomerOptions({});

      const [queryArgs] = mockDb.query.customers.findMany.mock
        .calls[0] as QueryMockArgs[];
      expect(queryArgs.limit).toBe(100);
      expect(options).toEqual([
        { id: customerId, code: 'KH001', name: 'Khách một' },
      ]);
    });
  });

  describe('getCustomer', () => {
    it('answers 404 E009 when the customer does not exist', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(undefined);

      await expect(service.getCustomer(customerId)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E009 },
      });
    });

    it('returns the customer with its group and contacts', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue({
        ...storedCustomer,
        group: { id: 'group-id', code: 'G', name: 'Nhóm', extra: 1 },
        creatorBy: null,
        contacts: [
          { id: 'contact-id', name: 'Lan', isPrimary: true, customerId },
        ],
      });

      const customer = await service.getCustomer(customerId);

      expect(customer.group).toMatchObject({ id: 'group-id', code: 'G' });
      expect(customer.contacts).toEqual([
        expect.objectContaining({ id: 'contact-id', name: 'Lan' }),
      ]);
      expect(customer.contacts[0]).not.toHaveProperty('customerId');
    });
  });

  describe('getCustomerContacts', () => {
    it('answers 404 E009 before reading contacts of a missing customer', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(undefined);

      await expect(
        service.getCustomerContacts(customerId),
      ).rejects.toMatchObject({
        response: { errorCode: ErrorCode.E009 },
      });
      expect(mockDb.query.customerContacts.findMany).not.toHaveBeenCalled();
    });

    it('lists the primary contact first, then the oldest', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(storedCustomer);
      mockDb.query.customerContacts.findMany.mockResolvedValue([
        { id: 'contact-1', name: 'Lan', isPrimary: true },
      ]);

      const contacts = await service.getCustomerContacts(customerId);

      const [queryArgs] = mockDb.query.customerContacts.findMany.mock
        .calls[0] as QueryMockArgs[];
      expect(Object.entries(queryArgs.orderBy as object)).toEqual([
        ['isPrimary', 'desc'],
        ['createdAt', 'asc'],
      ]);
      expect(contacts).toHaveLength(1);
    });
  });

  describe('createCustomer', () => {
    it('stamps the creator and leaves the status to the column default when none is sent', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(undefined);
      mockDb.query.customerGroups.findFirst.mockResolvedValue({
        id: 'group-id',
      });

      await service.createCustomer(newCustomer, userId);

      expect(insertedValues).toHaveBeenCalledWith({
        ...newCustomer,
        createdBy: userId,
      });
      expect(insertedContactValues).not.toHaveBeenCalled();
    });

    it('keeps the status the caller sends', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(undefined);
      mockDb.query.customerGroups.findFirst.mockResolvedValue({
        id: 'group-id',
      });

      await service.createCustomer(
        { ...newCustomer, status: CustomerStatus.PAUSED },
        userId,
      );

      expect(insertedValues).toHaveBeenCalledWith(
        expect.objectContaining({ status: CustomerStatus.PAUSED }),
      );
    });

    it('writes the contacts in the same transaction and defaults isPrimary to false', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(undefined);
      mockDb.query.customerGroups.findFirst.mockResolvedValue({
        id: 'group-id',
      });

      await service.createCustomer(
        {
          ...newCustomer,
          contacts: [
            { name: 'Lan', isPrimary: true },
            { name: 'Hà', phoneNumber: '0900000000' },
          ],
        },
        userId,
      );

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      const [customerValues] = insertedValues.mock.calls[0] as unknown[];
      expect(customerValues).not.toHaveProperty('contacts');
      expect(insertedContactValues).toHaveBeenCalledWith([
        expect.objectContaining({ customerId, name: 'Lan', isPrimary: true }),
        expect.objectContaining({
          customerId,
          name: 'Hà',
          phoneNumber: '0900000000',
          isPrimary: false,
        }),
      ]);
    });

    it('rejects a taken code with 409 E024 and writes nothing', async () => {
      mockDb.query.customers.findFirst.mockResolvedValueOnce({ id: 'other' });

      await expect(
        service.createCustomer(newCustomer, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E024 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a taken tax code with 409 E025 and writes nothing', async () => {
      mockDb.query.customers.findFirst
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ id: 'other' });

      await expect(
        service.createCustomer({ ...newCustomer, taxCode: '0101' }, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E025 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('skips the tax code lookup when no tax code is sent', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(undefined);
      mockDb.query.customerGroups.findFirst.mockResolvedValue({
        id: 'group-id',
      });

      await service.createCustomer(newCustomer, userId);

      expect(mockDb.query.customers.findFirst).toHaveBeenCalledTimes(1);
    });

    it('rejects a missing customer group with 404 E026 after the uniqueness checks', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(undefined);
      mockDb.query.customerGroups.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createCustomer(newCustomer, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E026 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('turns a unique violation raised by the insert into 409 E024', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(undefined);
      mockDb.query.customerGroups.findFirst.mockResolvedValue({
        id: 'group-id',
      });
      insertedValues.mockImplementation(() => ({
        returning: jest.fn().mockRejectedValue(uniqueViolation()),
      }));

      await expect(
        service.createCustomer(newCustomer, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E024 },
      });
    });

    it('rethrows an insert error that is not a unique violation', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(undefined);
      mockDb.query.customerGroups.findFirst.mockResolvedValue({
        id: 'group-id',
      });
      insertedValues.mockImplementation(() => ({
        returning: jest.fn().mockRejectedValue(new Error('connection lost')),
      }));

      await expect(service.createCustomer(newCustomer, userId)).rejects.toThrow(
        'connection lost',
      );
    });
  });

  describe('updateCustomer', () => {
    it('answers 404 E009 when the customer does not exist', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateCustomer(customerId, { name: 'Mới' }),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E009 } });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('updates only the fields that are sent and leaves the contacts alone', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(storedCustomer);

      await service.updateCustomer(customerId, { name: 'Tên mới' });

      expect(updatedValues).toHaveBeenCalledWith({ name: 'Tên mới' });
      expect(txDelete).not.toHaveBeenCalled();
    });

    it('replaces the contacts without updating the customer when the body only has contacts', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(storedCustomer);

      await service.updateCustomer(customerId, {
        contacts: [{ name: 'Lan', isPrimary: true }],
      });

      expect(txUpdate).not.toHaveBeenCalledWith(customers);
      expect(txDelete).toHaveBeenCalledTimes(1);
      expect(insertedContactValues).toHaveBeenCalledTimes(1);
    });

    it('does not look the group up when no group is sent', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(storedCustomer);

      await service.updateCustomer(customerId, { name: 'Tên mới' });

      expect(mockDb.query.customerGroups.findFirst).not.toHaveBeenCalled();
    });

    it('replaces all contacts when a contacts list is sent', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(storedCustomer);

      await service.updateCustomer(customerId, {
        contacts: [{ name: 'Lan', isPrimary: true }],
      });

      expect(txDelete).toHaveBeenCalledTimes(1);
      expect(insertedContactValues).toHaveBeenCalledWith([
        expect.objectContaining({ customerId, name: 'Lan', isPrimary: true }),
      ]);
    });

    it('clears every contact when an empty list is sent', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(storedCustomer);

      await service.updateCustomer(customerId, { contacts: [] });

      expect(txDelete).toHaveBeenCalledTimes(1);
      expect(insertedContactValues).not.toHaveBeenCalled();
    });

    it('rejects a code another customer uses with 409 E024', async () => {
      mockDb.query.customers.findFirst
        .mockResolvedValueOnce(storedCustomer)
        .mockResolvedValueOnce({ id: 'other' });

      await expect(
        service.updateCustomer(customerId, { code: 'TAKEN' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E024 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a tax code another customer uses with 409 E025', async () => {
      mockDb.query.customers.findFirst
        .mockResolvedValueOnce(storedCustomer)
        .mockResolvedValueOnce({ id: 'other' });

      await expect(
        service.updateCustomer(customerId, { taxCode: '0202' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E025 },
      });
    });

    it('rejects a missing customer group with 404 E026', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(storedCustomer);
      mockDb.query.customerGroups.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateCustomer(customerId, {
          customerGroupId: 'missing-group',
        }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E026 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('turns a unique violation raised by the update into 409 E024 and keeps the contacts', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(storedCustomer);
      updatedValues.mockImplementation(() => ({
        where: jest.fn().mockRejectedValue(uniqueViolation()),
      }));

      await expect(
        service.updateCustomer(customerId, {
          name: 'Tên mới',
          contacts: [{ name: 'Lan' }],
        }),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E024 } });
      expect(txDelete).not.toHaveBeenCalled();
    });
  });

  describe('deleteCustomer', () => {
    it('answers 404 E009 when the customer does not exist', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(undefined);

      await expect(service.deleteCustomer(customerId)).rejects.toMatchObject({
        response: { errorCode: ErrorCode.E009 },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it.each([
      ['a sales order', [{ id: 'order-id' }], []],
      ['an outbound order', [], [{ id: 'outbound-order-id' }]],
    ])(
      'refuses to delete a customer that still has %s with 409 E246',
      async (_label, orders, outboundOrders) => {
        mockDb.query.customers.findFirst.mockResolvedValue(storedCustomer);
        mockDb.select = jest
          .fn()
          .mockReturnValueOnce(chainableMock(orders)())
          .mockReturnValueOnce(chainableMock(outboundOrders)());

        await expect(service.deleteCustomer(customerId)).rejects.toMatchObject({
          status: HttpStatus.CONFLICT,
          response: { errorCode: ErrorCode.E246 },
        });
        expect(mockDb.update).not.toHaveBeenCalled();
      },
    );

    it('soft deletes a customer nobody refers to', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(storedCustomer);
      mockDb.select = chainableMock([]);

      await service.deleteCustomer(customerId);

      expect(softDeleteValues).toHaveBeenCalledWith({
        deletedAt: expect.any(Date) as Date,
      });
    });
  });
});
