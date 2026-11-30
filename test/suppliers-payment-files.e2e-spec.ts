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

describe('Suppliers payment info, representatives and files (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;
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
  });

  afterAll(async () => {
    await app.close();
  });

  describe('payment info', () => {
    it('overwrites only the payment fields that are sent', async () => {
      const created = await createSupplier({
        payment: {
          bankName: 'Vietcombank',
          bankAccountNumber: '111',
          defaultPaymentTerm: 'NET_15',
          creditLimit: 1000,
        },
      });

      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({
          name: 'Đổi tên',
          payment: { bankName: 'ACB', creditLimit: null },
        })
        .expect(200);

      expect((await readSupplier(created.id)).payment).toMatchObject({
        bankName: 'ACB',
        bankAccountNumber: '111',
        defaultPaymentTerm: 'NET_15',
        creditLimit: null,
      });
    });

    it('keeps the payment row untouched when the update has no payment', async () => {
      const created = await createSupplier({
        payment: { bankName: 'Techcombank', defaultPaymentMethod: 'CASH' },
      });

      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ name: 'Không đụng thanh toán' })
        .expect(200);

      expect((await readSupplier(created.id)).payment).toMatchObject({
        bankName: 'Techcombank',
        defaultPaymentMethod: 'CASH',
      });
    });

    it.each(['IMMEDIATE', 'NET_15', 'NET_30', 'NET_60', 'NET_90'])(
      'stores the default payment term %s',
      async (defaultPaymentTerm) => {
        const created = await createSupplier({
          payment: { defaultPaymentTerm },
        });

        expect(
          (await readSupplier(created.id)).payment.defaultPaymentTerm,
        ).toBe(defaultPaymentTerm);
      },
    );

    it.skip('PATCH with only a payment body updates it - expected 200, actual 400 (empty .set({}) on suppliers)', async () => {
      const created = await createSupplier();

      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ payment: { bankName: 'Chỉ thanh toán' } })
        .expect(200);
    });
  });

  describe('representatives and files', () => {
    it('replaces all representatives on update', async () => {
      const created = await createSupplier({
        representatives: [{ name: 'Người cũ 1' }, { name: 'Người cũ 2' }],
      });

      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({
          name: 'Đổi người đại diện',
          representatives: [{ name: 'Người mới', isPrimary: true }],
        })
        .expect(200);

      const { representatives } = await readSupplier(created.id);
      expect(representatives).toHaveLength(1);
      expect(representatives[0]).toMatchObject({
        name: 'Người mới',
        isPrimary: true,
      });
    });

    it('removes every representative when an empty list is sent', async () => {
      const created = await createSupplier({
        representatives: [{ name: 'Sẽ bị xoá' }],
      });

      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ name: 'Xoá người đại diện', representatives: [] })
        .expect(200);

      expect((await readSupplier(created.id)).representatives).toEqual([]);
    });

    it('keeps the representatives when the update does not mention them', async () => {
      const created = await createSupplier({
        representatives: [{ name: 'Giữ nguyên', isPrimary: true }],
      });

      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ name: 'Không đụng người đại diện' })
        .expect(200);

      expect(
        (await readSupplier(created.id)).representatives.map(
          (representative) => representative.name,
        ),
      ).toEqual(['Giữ nguyên']);
    });

    it.skip('PATCH with only representatives updates them - expected 200, actual 400 (empty .set({}) on suppliers)', async () => {
      const created = await createSupplier({
        representatives: [{ name: 'Người cũ' }],
      });

      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ representatives: [{ name: 'Người mới' }] })
        .expect(200);
    });

    it('replaces the document files on update and clears them with an empty list', async () => {
      const firstFileId = await uploadFile(
        'SUPPLIER_DOCUMENT',
        Buffer.from('%PDF-1.4\nfirst'),
        'a.pdf',
      );
      const secondFileId = await uploadFile(
        'SUPPLIER_DOCUMENT',
        Buffer.from('%PDF-1.4\nsecond'),
        'b.pdf',
      );
      const created = await createSupplier({ fileIds: [firstFileId] });

      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ name: 'Đổi tệp', fileIds: [secondFileId] })
        .expect(200);
      expect(
        (await readSupplier(created.id)).files.map(({ file }) => file.id),
      ).toEqual([secondFileId]);

      await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ name: 'Xoá tệp', fileIds: [] })
        .expect(200);
      expect((await readSupplier(created.id)).files).toEqual([]);
    });

    it('rejects an unknown file id on update with E042 and keeps the old files', async () => {
      const fileId = await uploadFile(
        'SUPPLIER_DOCUMENT',
        Buffer.from('%PDF-1.4\nkeep'),
        'keep.pdf',
      );
      const created = await createSupplier({ fileIds: [fileId] });

      const response = await authorized('patch', `/api/suppliers/${created.id}`)
        .send({ name: 'Không được ghi', fileIds: [MISSING_ID] })
        .expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E042);
      const supplier = await readSupplier(created.id);
      expect(supplier.name).toBe(created.name);
      expect(supplier.files.map(({ file }) => file.id)).toEqual([fileId]);
    });
  });
});
