import {
  HttpStatus,
  INestApplication,
  UnprocessableEntityException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { ErrorCode } from '../src/constants/error-code.constant';
import { GlobalExceptionFilter } from '../src/filters/global-exception.filter';
import { AppModule } from './../src/app.module';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

// `file-type` chỉ có bản ESM nên jest không nạp được; file này chỉ cần upload được ảnh và PDF.
jest.mock('../src/api/files/util/file-type', () => ({
  detectFileType: (content: Buffer) =>
    Promise.resolve(
      content.subarray(0, 4).toString() === '%PDF'
        ? { mime: 'application/pdf', ext: 'pdf' }
        : { mime: 'image/png', ext: 'png' },
    ),
}));

type Method = 'get' | 'post' | 'patch' | 'delete';

interface SupplierBody {
  id: string;
  code: string;
  name: string;
  type: string;
  taxCode: string | null;
  status: string;
  rating: number | null;
  email: string | null;
  group: { id: string; code: string; name: string } | null;
  country: { id: string } | null;
  logo: { id: string; url: string } | null;
  files: { id: string; file: { id: string } }[];
  creatorBy: { id: string } | null;
  payment: {
    bankName: string | null;
    bankAccountNumber: string | null;
    bankAccountHolder: string | null;
    bankBranch: string | null;
    defaultPaymentMethod: string | null;
    defaultPaymentTerm: string | null;
    creditLimit: number | null;
    creditLimitStartDate: string | null;
  };
  representatives: {
    id: string;
    name: string;
    phoneNumber: string | null;
    isPrimary: boolean;
  }[];
}

interface ErrorBody {
  errorCode: string;
}

const MISSING_ID = '00000000-0000-4000-8000-000000000000';

describe('Suppliers (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;
  let adminUserId: string;
  let supplierGroupId: string;
  let countryId: string;
  let otherCountryId: string;
  let readerToken: string;
  let outsiderToken: string;
  const codeSuffix = Date.now().toString(36).toUpperCase();
  let supplierCounter = 0;

  const call = (method: Method, path: string, token: string | null) => {
    const pending = request(app.getHttpServer())[method](path);
    return token ? pending.set('Authorization', `Bearer ${token}`) : pending;
  };

  const authorized = (method: Method, path: string) =>
    call(method, path, accessToken);

  const nextCode = () => `E2E-SUP-${codeSuffix}-${++supplierCounter}`;

  const supplierPayload = (overrides: Record<string, unknown> = {}) => ({
    code: nextCode(),
    name: `Nhà cung cấp thử ${codeSuffix}`,
    type: 'COMPANY',
    address: 'Số 1 Đường thử, Hà Nội',
    ...overrides,
  });

  const createSupplier = async (overrides: Record<string, unknown> = {}) => {
    const response = await authorized('post', '/api/suppliers')
      .send(supplierPayload(overrides))
      .expect(201);
    return response.body as SupplierBody;
  };

  const readSupplier = async (supplierId: string) => {
    const response = await authorized(
      'get',
      `/api/suppliers/${supplierId}`,
    ).expect(200);
    return response.body as SupplierBody;
  };

  const uploadFile = async (
    type: string,
    content: Buffer,
    filename: string,
  ) => {
    const response = await request(app.getHttpServer())
      .post(`/api/files?type=${type}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', content, filename)
      .expect(201);
    return (response.body as { id: string }).id;
  };

  const login = async (identifier: string, password: string) => {
    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier, password })
      .expect(200);
    return (response.body as { accessToken: string }).accessToken;
  };

  const createTokenWithPermissions = async (
    label: string,
    permissions: string[],
  ) => {
    const roleCode = `${label}${codeSuffix}`;
    const username = roleCode.toLowerCase();

    await authorized('post', '/api/roles')
      .send({ code: roleCode, name: roleCode, permissions })
      .expect(204);
    const roles = await authorized('get', `/api/roles?q=${roleCode}`).expect(
      200,
    );
    const [role] = roles.body as { id: string }[];
    const profile = await authorized('get', '/api/users/me').expect(200);
    const { departmentId } = profile.body as { departmentId: string };
    const positions = await authorized(
      'get',
      `/api/positions?departmentId=${departmentId}&limit=1`,
    ).expect(200);
    const [position] = (positions.body as { data: { id: string }[] }).data;
    await authorized('post', '/api/users')
      .send({
        fullName: `Supplier ${label} ${codeSuffix}`,
        gender: 'OTHER',
        departmentId,
        positionId: position.id,
        hireDate: '2026-01-01',
        credential: {
          username,
          email: `${username}@example.com`,
          password: '123456',
          roleId: role.id,
        },
      })
      .expect(204);

    return login(username, '123456');
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new GlobalExceptionFilter(app.get(ConfigService)));
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        exceptionFactory: (errors) => new UnprocessableEntityException(errors),
      }),
    );
    await app.init();

    accessToken = await login('admin', '123456');
    const profile = await authorized('get', '/api/users/me').expect(200);
    adminUserId = (profile.body as { userId: string }).userId;

    const groups = await authorized(
      'get',
      '/api/supplier-groups?limit=1',
    ).expect(200);
    supplierGroupId = (groups.body as { data: { id: string }[] }).data[0].id;
    const countries = await authorized('get', '/api/countries').expect(200);
    [{ id: countryId }, { id: otherCountryId }] = countries.body as {
      id: string;
    }[];

    readerToken = await createTokenWithPermissions('SUPREAD', [
      'suppliers:read',
    ]);
    outsiderToken = await createTokenWithPermissions('SUPNONE', [
      'orders:read',
    ]);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('authentication and permissions', () => {
    const routes: [Method, string][] = [
      ['get', '/api/suppliers'],
      ['get', '/api/suppliers/export'],
      ['get', '/api/suppliers/stats'],
      ['get', `/api/suppliers/${MISSING_ID}`],
      ['post', '/api/suppliers'],
      ['patch', `/api/suppliers/${MISSING_ID}`],
      ['delete', `/api/suppliers/${MISSING_ID}`],
    ];

    it.each(routes)('rejects %s %s without a token with 401', (method, path) =>
      call(method, path, null).expect(401),
    );

    it('rejects a malformed token with 401', () =>
      call('get', '/api/suppliers', 'not-a-jwt').expect(401));

    it.each(routes)(
      'rejects %s %s from a user without any supplier permission with 403',
      (method, path) => call(method, path, outsiderToken).expect(403),
    );

    it.each([
      ['post', '/api/suppliers'],
      ['patch', `/api/suppliers/${MISSING_ID}`],
      ['delete', `/api/suppliers/${MISSING_ID}`],
    ] as [Method, string][])(
      'rejects %s %s from a read-only user with 403',
      (method, path) => call(method, path, readerToken).expect(403),
    );

    it('lets a suppliers:read user list, read, count and export', async () => {
      const created = await createSupplier();

      await call('get', `/api/suppliers?q=${created.code}`, readerToken).expect(
        200,
      );
      await call('get', `/api/suppliers/${created.id}`, readerToken).expect(
        200,
      );
      await call('get', '/api/suppliers/stats', readerToken).expect(200);
      await call('get', '/api/suppliers/export', readerToken).expect(200);
    });
  });

  describe('create', () => {
    it('creates an active supplier with an empty payment row and no representatives', async () => {
      const code = nextCode();

      const response = await authorized('post', '/api/suppliers')
        .send(supplierPayload({ code }))
        .expect(201);

      const supplier = response.body as SupplierBody;
      expect(supplier).toMatchObject({
        code,
        type: 'COMPANY',
        status: 'ACTIVE',
        taxCode: null,
        rating: null,
        group: null,
        country: null,
        logo: null,
        files: [],
        representatives: [],
      });
      expect(supplier.creatorBy?.id).toBe(adminUserId);
      expect(supplier.payment).toEqual({
        bankName: null,
        bankAccountNumber: null,
        bankAccountHolder: null,
        bankBranch: null,
        defaultPaymentMethod: null,
        defaultPaymentTerm: null,
        creditLimit: null,
        creditLimitStartDate: null,
      });
      expect(await readSupplier(supplier.id)).toEqual(supplier);
    });

    it('stores the group, country, payment info and representatives sent with it', async () => {
      const created = await createSupplier({
        taxCode: `TX${codeSuffix}A`,
        phoneNumber: '0901234567',
        email: 'ncc@example.com',
        note: 'Ghi chú',
        internalNote: 'Nội bộ',
        rating: 4,
        status: 'PAUSED',
        supplierGroupId,
        countryId,
        payment: {
          bankName: 'Vietcombank',
          bankAccountNumber: '0011223344',
          bankAccountHolder: 'CONG TY THU',
          bankBranch: 'Hà Nội',
          defaultPaymentMethod: 'BANK_TRANSFER',
          defaultPaymentTerm: 'NET_30',
          creditLimit: 50000000,
          creditLimitStartDate: '2026-02-01',
        },
        representatives: [
          { name: 'Nguyễn Văn An', phoneNumber: '0900000001' },
          { name: 'Trần Thị Bình', isPrimary: true },
        ],
      });

      const supplier = await readSupplier(created.id);

      expect(supplier).toMatchObject({
        taxCode: `TX${codeSuffix}A`,
        email: 'ncc@example.com',
        rating: 4,
        status: 'PAUSED',
        group: { id: supplierGroupId },
        country: { id: countryId },
      });
      expect(supplier.payment).toMatchObject({
        bankName: 'Vietcombank',
        bankAccountNumber: '0011223344',
        bankAccountHolder: 'CONG TY THU',
        bankBranch: 'Hà Nội',
        defaultPaymentMethod: 'BANK_TRANSFER',
        defaultPaymentTerm: 'NET_30',
        creditLimit: 50000000,
      });
      expect(supplier.payment.creditLimitStartDate).toContain('2026-02-01');
      expect(
        supplier.representatives.map(({ name, phoneNumber, isPrimary }) => ({
          name,
          phoneNumber,
          isPrimary,
        })),
      ).toEqual(
        expect.arrayContaining([
          {
            name: 'Nguyễn Văn An',
            phoneNumber: '0900000001',
            isPrimary: false,
          },
          { name: 'Trần Thị Bình', phoneNumber: null, isPrimary: true },
        ]),
      );
      expect(supplier.representatives).toHaveLength(2);
    });

    it('links the logo and document files uploaded beforehand', async () => {
      const logoFileId = await uploadFile(
        'SUPPLIER_LOGO',
        Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
        'logo.png',
      );
      const documentFileId = await uploadFile(
        'SUPPLIER_DOCUMENT',
        Buffer.from('%PDF-1.4\n'),
        'hop-dong.pdf',
      );

      const created = await createSupplier({
        logoFileId,
        fileIds: [documentFileId],
      });

      const supplier = await readSupplier(created.id);
      expect(supplier.logo?.id).toBe(logoFileId);
      expect(supplier.files.map(({ file }) => file.id)).toEqual([
        documentFileId,
      ]);
    });

    it('rejects an unknown logo file with E042 and creates nothing', async () => {
      const code = nextCode();

      const response = await authorized('post', '/api/suppliers')
        .send(supplierPayload({ code, logoFileId: MISSING_ID }))
        .expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E042);
      const listed = await authorized('get', `/api/suppliers?q=${code}`).expect(
        200,
      );
      expect(
        (listed.body as { pagination: { totalRecords: number } }).pagination
          .totalRecords,
      ).toBe(0);
    });

    it('ignores fields that are not part of the request', async () => {
      const response = await authorized('post', '/api/suppliers')
        .send(supplierPayload({ id: MISSING_ID, deletedAt: '2026-01-01' }))
        .expect(201);

      const supplier = response.body as SupplierBody;
      expect(supplier.id).not.toBe(MISSING_ID);
      await readSupplier(supplier.id);
    });
  });

  describe('uniqueness', () => {
    it('rejects a duplicate code with 409 E020', async () => {
      const existing = await createSupplier();

      const response = await authorized('post', '/api/suppliers')
        .send(supplierPayload({ code: existing.code }))
        .expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E020);
    });

    it('rejects a duplicate tax code with 409 E022', async () => {
      const taxCode = `TX${codeSuffix}B`;
      await createSupplier({ taxCode });

      const response = await authorized('post', '/api/suppliers')
        .send(supplierPayload({ taxCode }))
        .expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E022);
    });

    it('allows many suppliers without a tax code', async () => {
      await createSupplier();
      await createSupplier();
    });

    it('checks the code before the tax code', async () => {
      const taxCode = `TX${codeSuffix}C`;
      const existing = await createSupplier({ taxCode });

      const response = await authorized('post', '/api/suppliers')
        .send(supplierPayload({ code: existing.code, taxCode }))
        .expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E020);
    });

    it('rejects an unknown supplier group with 404 E021', async () => {
      const response = await authorized('post', '/api/suppliers')
        .send(supplierPayload({ supplierGroupId: MISSING_ID }))
        .expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E021);
    });

    it('rejects an unknown country with 404 E023', async () => {
      const response = await authorized('post', '/api/suppliers')
        .send(supplierPayload({ countryId: MISSING_ID }))
        .expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E023);
    });
  });

  describe('validation', () => {
    it.each([
      ['a missing code', { code: undefined }],
      ['a missing name', { name: undefined }],
      ['a missing type', { type: undefined }],
      ['a missing address', { address: undefined }],
      ['a type outside the enum', { type: 'FACTORY' }],
      ['a status outside the enum', { status: 'CLOSED' }],
      ['a code over 50 characters', { code: 'C'.repeat(51) }],
      ['a name over 255 characters', { name: 'N'.repeat(256) }],
      ['an address over 500 characters', { address: 'A'.repeat(501) }],
      ['an email without a domain', { email: 'ncc-at-example' }],
      ['a rating above 5', { rating: 6 }],
      ['a negative rating', { rating: -1 }],
      ['a fractional rating', { rating: 2.5 }],
      ['a supplier group that is not a uuid', { supplierGroupId: 'abc' }],
      ['a country that is not a uuid', { countryId: 'abc' }],
      ['a file id that is not a uuid', { fileIds: ['abc'] }],
      ['a negative credit limit', { payment: { creditLimit: -1 } }],
      ['a fractional credit limit', { payment: { creditLimit: 10.5 } }],
      [
        'a payment method outside the enum',
        { payment: { defaultPaymentMethod: 'CHEQUE' } },
      ],
      [
        'a payment term outside the enum',
        { payment: { defaultPaymentTerm: 'NET_45' } },
      ],
      [
        'a bank name over 255 characters',
        { payment: { bankName: 'B'.repeat(256) } },
      ],
      [
        'a representative without a name',
        { representatives: [{ isPrimary: true }] },
      ],
    ] as [string, Record<string, unknown>][])(
      'rejects %s with 422',
      async (_label, overrides) => {
        await authorized('post', '/api/suppliers')
          .send(supplierPayload(overrides))
          .expect(422);
      },
    );
  });

  describe('update', () => {
    it('changes the fields that are sent and keeps the others', async () => {
      const created = await createSupplier({
        taxCode: `TX${codeSuffix}D`,
        rating: 3,
        supplierGroupId,
      });

      const response = await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ name: 'Tên mới', address: 'Địa chỉ mới', status: 'STOPPED' })
        .expect(200);

      expect(response.body as SupplierBody).toMatchObject({
        id: created.id,
        code: created.code,
        name: 'Tên mới',
        address: 'Địa chỉ mới',
        status: 'STOPPED',
        taxCode: `TX${codeSuffix}D`,
        rating: 3,
        group: { id: supplierGroupId },
      });
      expect(await readSupplier(created.id)).toMatchObject({
        name: 'Tên mới',
        status: 'STOPPED',
      });
    });

    it('accepts the supplier own code and tax code again', async () => {
      const created = await createSupplier({ taxCode: `TX${codeSuffix}E` });

      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ code: created.code, taxCode: created.taxCode, name: 'Giữ mã' })
        .expect(200);
    });

    it('renames the code and frees the old one for another supplier', async () => {
      const created = await createSupplier();
      const renamedCode = nextCode();

      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ code: renamedCode })
        .expect(200);

      expect((await readSupplier(created.id)).code).toBe(renamedCode);
      await createSupplier({ code: created.code });
    });

    it('rejects a code that belongs to another supplier with 409 E020', async () => {
      const other = await createSupplier();
      const created = await createSupplier();

      const response = await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ code: other.code })
        .expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E020);
      expect((await readSupplier(created.id)).code).toBe(created.code);
    });

    it('rejects a tax code that belongs to another supplier with 409 E022', async () => {
      const taxCode = `TX${codeSuffix}F`;
      await createSupplier({ taxCode });
      const created = await createSupplier();

      const response = await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ taxCode })
        .expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E022);
    });

    it('rejects an unknown group with 404 E021 and an unknown country with 404 E023', async () => {
      const created = await createSupplier();

      const groupResponse = await authorized(
        'patch',
        `/api/suppliers/${created.id}`,
      )
        .send({ supplierGroupId: MISSING_ID })
        .expect(404);
      const countryResponse = await authorized(
        'patch',
        `/api/suppliers/${created.id}`,
      )
        .send({ countryId: MISSING_ID })
        .expect(404);

      expect((groupResponse.body as ErrorBody).errorCode).toBe(ErrorCode.E021);
      expect((countryResponse.body as ErrorBody).errorCode).toBe(
        ErrorCode.E023,
      );
    });

    it('answers 404 E019 for an unknown supplier before any other check', async () => {
      const response = await authorized('patch', `/api/suppliers/${MISSING_ID}`)
        .send({ code: nextCode(), supplierGroupId: MISSING_ID })
        .expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E019);
    });

    it('answers 400 for an id that is not a uuid', () =>
      authorized('patch', '/api/suppliers/not-a-uuid')
        .send({ name: 'x' })
        .expect(400));

    it('rejects a body that breaks the request rules with 422', async () => {
      const created = await createSupplier();

      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ rating: 9 })
        .expect(422);
      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ name: 'N'.repeat(256) })
        .expect(422);
      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ payment: { creditLimit: -5 } })
        .expect(422);
    });

    it('clears the tax code, group and country with null', async () => {
      const created = await createSupplier({
        taxCode: `TX${codeSuffix}G`,
        supplierGroupId,
        countryId,
      });

      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ taxCode: null, supplierGroupId: null, countryId: null })
        .expect(200);

      expect(await readSupplier(created.id)).toMatchObject({
        taxCode: null,
        group: null,
        country: null,
      });
    });

    it('moves a supplier from one country to another', async () => {
      const created = await createSupplier({ countryId });

      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ countryId: otherCountryId })
        .expect(200);

      expect((await readSupplier(created.id)).country?.id).toBe(otherCountryId);
    });
  });

  describe('detail and delete', () => {
    it('answers 404 E019 for an unknown supplier', async () => {
      const response = await authorized(
        'get',
        `/api/suppliers/${MISSING_ID}`,
      ).expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E019);
    });

    it('answers 400 for an id that is not a uuid on detail and delete', async () => {
      await authorized('get', '/api/suppliers/not-a-uuid').expect(400);
      await authorized('delete', '/api/suppliers/not-a-uuid').expect(400);
    });

    it('soft-deletes a supplier no document uses and hides it everywhere', async () => {
      const created = await createSupplier();

      const response = await authorized(
        'delete',
        `/api/suppliers/${created.id}`,
      ).expect(204);

      expect(response.body).toEqual({});
      const detail = await authorized(
        'get',
        `/api/suppliers/${created.id}`,
      ).expect(404);
      expect((detail.body as ErrorBody).errorCode).toBe(ErrorCode.E019);
      const listed = await authorized(
        'get',
        `/api/suppliers?q=${created.code}`,
      ).expect(200);
      expect((listed.body as { data: unknown[] }).data).toEqual([]);
      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ name: 'Đã xoá' })
        .expect(404);
      await authorized('delete', `/api/suppliers/${created.id}`).expect(404);
    });

    it('answers 404 E019 when deleting an unknown supplier', async () => {
      const response = await authorized(
        'delete',
        `/api/suppliers/${MISSING_ID}`,
      ).expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E019);
    });
  });
});
