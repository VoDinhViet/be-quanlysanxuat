import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import postgres from 'postgres';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import { clientContacts, ClientStatus } from '../../database/schemas';
import { chainableMock, QueryMockArgs } from '../../test-utils/chainable-mock';
import { PageOptionsDto } from '../../common/dto/offset-pagination/page-options.dto';
import { ClientsService } from './clients.service';

const clientId = 'client-id';
const userId = 'user-id';
const storedClient = {
  id: clientId,
  code: 'KH001',
  name: 'Khách một',
  clientGroupId: 'group-id',
  taxCode: '0101',
  status: ClientStatus.ACTIVE,
  deletedAt: null,
};
const newClient = {
  code: 'KH002',
  name: 'Khách hai',
  clientGroupId: 'group-id',
};

// postgres.PostgresError có constructor riêng; dựng bằng prototype để khỏi cần kết nối thật.
const uniqueViolation = () => {
  const cause = Object.assign(Object.create(postgres.PostgresError.prototype), {
    code: '23505',
  }) as Error;
  return new Error('insert failed', { cause });
};

describe('ClientsService', () => {
  let service: ClientsService;
  let insertedValues: jest.Mock;
  let insertedContactValues: jest.Mock;
  let updatedValues: jest.Mock;
  let softDeleteValues: jest.Mock;
  let txDelete: jest.Mock;
  let txUpdate: jest.Mock;
  let mockDb: {
    query: {
      clients: { findFirst: jest.Mock; findMany: jest.Mock };
      clientGroups: { findFirst: jest.Mock };
      clientContacts: { findMany: jest.Mock };
    };
    select: jest.Mock;
    update: jest.Mock;
    transaction: jest.Mock;
  };

  beforeEach(async () => {
    insertedContactValues = jest.fn().mockResolvedValue(undefined);
    insertedValues = jest.fn(() => ({
      returning: jest.fn().mockResolvedValue([storedClient]),
    }));
    updatedValues = jest.fn(() => ({ where: jest.fn() }));
    txUpdate = jest.fn(() => ({ set: updatedValues }));
    txDelete = jest.fn(() => ({
      where: jest.fn().mockResolvedValue(undefined),
    }));
    const tx = {
      insert: jest.fn((table: unknown) =>
        table === clientContacts
          ? { values: insertedContactValues }
          : { values: insertedValues },
      ),
      update: txUpdate,
      delete: txDelete,
    };
    softDeleteValues = jest.fn(() => ({ where: jest.fn() }));
    mockDb = {
      query: {
        clients: { findFirst: jest.fn(), findMany: jest.fn() },
        clientGroups: { findFirst: jest.fn() },
        clientContacts: { findMany: jest.fn() },
      },
      select: chainableMock([]),
      update: jest.fn(() => ({ set: softDeleteValues })),
      transaction: jest.fn(
        (callback: (transaction: typeof tx) => Promise<void>) => callback(tx),
      ),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [ClientsService, { provide: DRIZZLE, useValue: mockDb }],
    }).compile();
    service = moduleRef.get(ClientsService);
  });

  describe('getClients', () => {
    it('pages the list and reports the total', async () => {
      mockDb.query.clients.findMany.mockResolvedValue([
        {
          ...storedClient,
          group: { id: 'group-id', code: 'G', name: 'Nhóm' },
          creatorBy: null,
          contacts: [],
        },
      ]);
      mockDb.select = chainableMock([{ total: 45 }]);

      const clients = await service.getClients(
        Object.assign(new PageOptionsDto(), { limit: 20, page: 2 }),
      );

      const [queryArgs] = mockDb.query.clients.findMany.mock
        .calls[0] as QueryMockArgs[];
      expect(queryArgs).toMatchObject({ limit: 20, offset: 20 });
      expect(clients.data).toHaveLength(1);
      expect(clients.pagination).toMatchObject({
        totalRecords: 45,
        totalPages: 3,
        currentPage: 2,
      });
    });
  });

  describe('getClientOptions', () => {
    it('caps the dropdown list at 100 clients and exposes only id, code and name', async () => {
      mockDb.query.clients.findMany.mockResolvedValue([
        { ...storedClient, email: 'a@b.c' },
      ]);

      const options = await service.getClientOptions({});

      const [queryArgs] = mockDb.query.clients.findMany.mock
        .calls[0] as QueryMockArgs[];
      expect(queryArgs.limit).toBe(100);
      expect(options).toEqual([
        { id: clientId, code: 'KH001', name: 'Khách một' },
      ]);
    });
  });

  describe('getClient', () => {
    it('answers 404 E009 when the client does not exist', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(undefined);

      await expect(service.getClient(clientId)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E009 },
      });
    });

    it('returns the client with its group and contacts', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue({
        ...storedClient,
        group: { id: 'group-id', code: 'G', name: 'Nhóm', extra: 1 },
        creatorBy: null,
        contacts: [
          { id: 'contact-id', name: 'Lan', isPrimary: true, clientId },
        ],
      });

      const client = await service.getClient(clientId);

      expect(client.group).toMatchObject({ id: 'group-id', code: 'G' });
      expect(client.contacts).toEqual([
        expect.objectContaining({ id: 'contact-id', name: 'Lan' }),
      ]);
      expect(client.contacts[0]).not.toHaveProperty('clientId');
    });
  });

  describe('getClientContacts', () => {
    it('answers 404 E009 before reading contacts of a missing client', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(undefined);

      await expect(service.getClientContacts(clientId)).rejects.toMatchObject({
        response: { errorCode: ErrorCode.E009 },
      });
      expect(mockDb.query.clientContacts.findMany).not.toHaveBeenCalled();
    });

    it('lists the primary contact first, then the oldest', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(storedClient);
      mockDb.query.clientContacts.findMany.mockResolvedValue([
        { id: 'contact-1', name: 'Lan', isPrimary: true },
      ]);

      const contacts = await service.getClientContacts(clientId);

      const [queryArgs] = mockDb.query.clientContacts.findMany.mock
        .calls[0] as QueryMockArgs[];
      expect(Object.entries(queryArgs.orderBy as object)).toEqual([
        ['isPrimary', 'desc'],
        ['createdAt', 'asc'],
      ]);
      expect(contacts).toHaveLength(1);
    });
  });

  describe('createClient', () => {
    it('creates an ACTIVE client stamped with the creator when no status is sent', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(undefined);
      mockDb.query.clientGroups.findFirst.mockResolvedValue({ id: 'group-id' });

      await service.createClient(newClient, userId);

      expect(insertedValues).toHaveBeenCalledWith({
        ...newClient,
        status: ClientStatus.ACTIVE,
        createdBy: userId,
      });
      expect(insertedContactValues).not.toHaveBeenCalled();
    });

    it('keeps the status the caller sends', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(undefined);
      mockDb.query.clientGroups.findFirst.mockResolvedValue({ id: 'group-id' });

      await service.createClient(
        { ...newClient, status: ClientStatus.PAUSED },
        userId,
      );

      expect(insertedValues).toHaveBeenCalledWith(
        expect.objectContaining({ status: ClientStatus.PAUSED }),
      );
    });

    it('writes the contacts in the same transaction and defaults isPrimary to false', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(undefined);
      mockDb.query.clientGroups.findFirst.mockResolvedValue({ id: 'group-id' });

      await service.createClient(
        {
          ...newClient,
          contacts: [
            { name: 'Lan', isPrimary: true },
            { name: 'Hà', phoneNumber: '0900000000' },
          ],
        },
        userId,
      );

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      const [clientValues] = insertedValues.mock.calls[0] as unknown[];
      expect(clientValues).not.toHaveProperty('contacts');
      expect(insertedContactValues).toHaveBeenCalledWith([
        expect.objectContaining({ clientId, name: 'Lan', isPrimary: true }),
        expect.objectContaining({
          clientId,
          name: 'Hà',
          phoneNumber: '0900000000',
          isPrimary: false,
        }),
      ]);
    });

    it('rejects a taken code with 409 E024 and writes nothing', async () => {
      mockDb.query.clients.findFirst.mockResolvedValueOnce({ id: 'other' });

      await expect(
        service.createClient(newClient, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E024 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a taken tax code with 409 E025 and writes nothing', async () => {
      mockDb.query.clients.findFirst
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ id: 'other' });

      await expect(
        service.createClient({ ...newClient, taxCode: '0101' }, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E025 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('skips the tax code lookup when no tax code is sent', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(undefined);
      mockDb.query.clientGroups.findFirst.mockResolvedValue({ id: 'group-id' });

      await service.createClient(newClient, userId);

      expect(mockDb.query.clients.findFirst).toHaveBeenCalledTimes(1);
    });

    it('rejects a missing client group with 404 E026 after the uniqueness checks', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(undefined);
      mockDb.query.clientGroups.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createClient(newClient, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E026 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('turns a unique violation raised by the insert into 409 E024', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(undefined);
      mockDb.query.clientGroups.findFirst.mockResolvedValue({ id: 'group-id' });
      insertedValues.mockImplementation(() => ({
        returning: jest.fn().mockRejectedValue(uniqueViolation()),
      }));

      await expect(
        service.createClient(newClient, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E024 },
      });
    });

    it('rethrows an insert error that is not a unique violation', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(undefined);
      mockDb.query.clientGroups.findFirst.mockResolvedValue({ id: 'group-id' });
      insertedValues.mockImplementation(() => ({
        returning: jest.fn().mockRejectedValue(new Error('connection lost')),
      }));

      await expect(service.createClient(newClient, userId)).rejects.toThrow(
        'connection lost',
      );
    });
  });

  describe('updateClient', () => {
    it('answers 404 E009 when the client does not exist', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateClient(clientId, { name: 'Mới' }),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E009 } });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('updates only the fields that are sent and leaves the contacts alone', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(storedClient);

      await service.updateClient(clientId, { name: 'Tên mới' });

      expect(updatedValues).toHaveBeenCalledWith({ name: 'Tên mới' });
      expect(txDelete).not.toHaveBeenCalled();
    });

    it('replaces the contacts without updating the client when the body only has contacts', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(storedClient);

      await service.updateClient(clientId, {
        contacts: [{ name: 'Lan', isPrimary: true }],
      });

      expect(updatedValues).not.toHaveBeenCalled();
      expect(txDelete).toHaveBeenCalledTimes(1);
      expect(insertedContactValues).toHaveBeenCalledTimes(1);
    });

    it('does not look the group up when no group is sent', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(storedClient);

      await service.updateClient(clientId, { name: 'Tên mới' });

      expect(mockDb.query.clientGroups.findFirst).not.toHaveBeenCalled();
    });

    it('replaces all contacts when a contacts list is sent', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(storedClient);

      await service.updateClient(clientId, {
        contacts: [{ name: 'Lan', isPrimary: true }],
      });

      expect(txDelete).toHaveBeenCalledTimes(1);
      expect(insertedContactValues).toHaveBeenCalledWith([
        expect.objectContaining({ clientId, name: 'Lan', isPrimary: true }),
      ]);
    });

    it('clears every contact when an empty list is sent', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(storedClient);

      await service.updateClient(clientId, { contacts: [] });

      expect(txDelete).toHaveBeenCalledTimes(1);
      expect(insertedContactValues).not.toHaveBeenCalled();
    });

    it('rejects a code another client uses with 409 E024', async () => {
      mockDb.query.clients.findFirst
        .mockResolvedValueOnce(storedClient)
        .mockResolvedValueOnce({ id: 'other' });

      await expect(
        service.updateClient(clientId, { code: 'TAKEN' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E024 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a tax code another client uses with 409 E025', async () => {
      mockDb.query.clients.findFirst
        .mockResolvedValueOnce(storedClient)
        .mockResolvedValueOnce({ id: 'other' });

      await expect(
        service.updateClient(clientId, { taxCode: '0202' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E025 },
      });
    });

    it('rejects a missing client group with 404 E026', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(storedClient);
      mockDb.query.clientGroups.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateClient(clientId, { clientGroupId: 'missing-group' }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E026 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('turns a unique violation raised by the update into 409 E024 and keeps the contacts', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(storedClient);
      updatedValues.mockImplementation(() => ({
        where: jest.fn().mockRejectedValue(uniqueViolation()),
      }));

      await expect(
        service.updateClient(clientId, {
          name: 'Tên mới',
          contacts: [{ name: 'Lan' }],
        }),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E024 } });
      expect(txDelete).not.toHaveBeenCalled();
    });
  });

  describe('deleteClient', () => {
    it('answers 404 E009 when the client does not exist', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(undefined);

      await expect(service.deleteClient(clientId)).rejects.toMatchObject({
        response: { errorCode: ErrorCode.E009 },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it.each([
      ['a sales order', [{ id: 'order-id' }], []],
      ['an outbound order', [], [{ id: 'outbound-order-id' }]],
    ])(
      'refuses to delete a client that still has %s with 409 E246',
      async (_label, orders, outboundOrders) => {
        mockDb.query.clients.findFirst.mockResolvedValue(storedClient);
        mockDb.select = jest
          .fn()
          .mockReturnValueOnce(chainableMock(orders)())
          .mockReturnValueOnce(chainableMock(outboundOrders)());

        await expect(service.deleteClient(clientId)).rejects.toMatchObject({
          status: HttpStatus.CONFLICT,
          response: { errorCode: ErrorCode.E246 },
        });
        expect(mockDb.update).not.toHaveBeenCalled();
      },
    );

    it('soft deletes a client nobody refers to', async () => {
      mockDb.query.clients.findFirst.mockResolvedValue(storedClient);
      mockDb.select = chainableMock([]);

      await service.deleteClient(clientId);

      expect(softDeleteValues).toHaveBeenCalledWith({
        deletedAt: expect.any(Date) as Date,
      });
    });
  });
});
