import {
  HttpStatus,
  INestApplication,
  UnprocessableEntityException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { Workbook } from 'exceljs';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { ErrorCode } from './../src/constants/error-code.constant';
import { GlobalExceptionFilter } from './../src/filters/global-exception.filter';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// Thứ tự cột của file mẫu nhập vật tư.
const IMPORT_HEADER = [
  'Mã vật tư',
  'Phiên bản',
  'Tên vật tư',
  'Mã đơn vị tính',
  'Mã nhà cung cấp',
  'Mã khách hàng',
  'Mã nhóm vật tư',
  'Định mức tồn tối thiểu',
  'Trọng lượng riêng',
  'Mác vật tư',
  'Tiêu chuẩn kỹ thuật',
  'Quy cách',
  'Màu/Bề mặt',
  'Xuất xứ',
  'Thời gian giao hàng',
  'Mô tả',
  'Ghi chú',
];

type ItemDetail = {
  id: string;
  code: string;
  revision: string;
  name: string;
  type: string;
  status: string;
  minStock: number;
  specificWeight: number | null;
  directGrade: string | null;
  unit: { id: string; code: string };
  supplier: { id: string } | null;
  client: { id: string } | null;
  itemCategory: { id: string } | null;
};
type Page<TRecord> = { data: TRecord[] };
type ImportErrorBody = {
  errorCode: string;
  message: string;
  details: { property: string; code: string; message: string }[];
};

describe('Items import and export (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let unit: { id: string; code: string };
  let client: { id: string; code: string };
  let supplier: { id: string; code: string };
  let category: { id: string; code: string };
  const tag = `II${Date.now().toString(36).toUpperCase()}`;
  let counter = 0;

  const asAdmin = (method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${adminToken}`);

  const nextCode = (label: string) => `${tag}-${label}${++counter}`;

  const buildWorkbook = async (
    header: string[],
    dataRows: Record<string, string | number>[],
  ) => {
    const workbook = new Workbook();
    const worksheet = workbook.addWorksheet('Vật tư');
    worksheet.addRow(header);
    for (const cellsByHeader of dataRows) {
      worksheet.addRow(header.map((name) => cellsByHeader[name] ?? ''));
    }
    return Buffer.from(await workbook.xlsx.writeBuffer());
  };

  const validRow = (
    code: string,
    extra: Record<string, string | number> = {},
  ) => ({
    'Mã vật tư': code,
    'Tên vật tư': `Vật tư ${code}`,
    'Mã đơn vị tính': unit.code,
    ...extra,
  });

  const importFile = (
    content: Buffer,
    contentType = XLSX_MIME,
    filename = 'vat-tu.xlsx',
  ) =>
    asAdmin('post', '/api/items/import').attach('file', content, {
      filename,
      contentType,
    });

  const importRows = async (
    dataRows: Record<string, string | number>[],
    expectedStatus: number,
  ) =>
    importFile(await buildWorkbook(IMPORT_HEADER, dataRows)).expect(
      expectedStatus,
    );

  const downloadWorkbook = async (path: string) => {
    const response = await asAdmin('get', path)
      .buffer(true)
      .parse((incoming, callback) => {
        const chunks: Buffer[] = [];
        incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
        incoming.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const workbook = new Workbook();
    await workbook.xlsx.load(response.body as ArrayBuffer);
    const worksheet = workbook.worksheets[0];
    const sheetRows: string[][] = [];
    worksheet.eachRow((sheetRow) => {
      sheetRows.push(
        Array.from({ length: worksheet.columnCount }, (_, index) =>
          sheetRow.getCell(index + 1).text.trim(),
        ),
      );
    });
    return { response, sheetRows };
  };

  const findByCode = async (code: string) => {
    const page = await asAdmin('get', `/api/items?q=${code}&limit=50`).expect(
      200,
    );
    return (page.body as Page<ItemDetail>).data.find(
      (item) => item.code === code,
    );
  };

  const createItem = async (
    body: Record<string, unknown> & { code: string },
  ) => {
    await asAdmin('post', '/api/items').send(body).expect(204);
    return (await findByCode(body.code))!;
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

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: '123456' })
      .expect(200);
    adminToken = (login.body as { accessToken: string }).accessToken;

    const units = await asAdmin('get', '/api/units').expect(200);
    unit = (units.body as { id: string; code: string }[])[0];
    const clients = await asAdmin('get', '/api/clients?limit=1').expect(200);
    client = (clients.body as Page<{ id: string; code: string }>).data[0];
    const suppliers = await asAdmin('get', '/api/suppliers?limit=1').expect(
      200,
    );
    supplier = (suppliers.body as Page<{ id: string; code: string }>).data[0];

    const categoryCode = `${tag}-NHOM`;
    await asAdmin('post', '/api/item-categories')
      .send({ code: categoryCode, name: `Nhóm ${categoryCode}` })
      .expect(204);
    const categories = await asAdmin(
      'get',
      `/api/item-categories?q=${categoryCode}`,
    ).expect(200);
    category = (categories.body as { id: string; code: string }[])[0];
  });

  afterAll(async () => {
    await app.close();
  });

  describe('import template', () => {
    it('downloads an xlsx named mau-nhap-vat-tu.xlsx whose header is the one the importer expects', async () => {
      const { response, sheetRows } = await downloadWorkbook(
        '/api/items/import-template',
      );

      expect(response.headers['content-type']).toContain(XLSX_MIME);
      expect(response.headers['content-disposition']).toContain(
        'mau-nhap-vat-tu.xlsx',
      );
      expect(sheetRows[0]).toEqual(IMPORT_HEADER);
    });

    it('answers 401 without a token', async () => {
      await request(app.getHttpServer())
        .get('/api/items/import-template')
        .expect(401);
    });
  });

  describe('import', () => {
    it('creates every row as a DIRECT item, resolving the codes to ids', async () => {
      const fullCode = nextCode('VT');
      const plainCode = nextCode('VT');

      await importRows(
        [
          validRow(fullCode, {
            'Phiên bản': 'R02',
            'Mã nhà cung cấp': supplier.code,
            'Mã khách hàng': client.code,
            'Mã nhóm vật tư': category.code,
            'Định mức tồn tối thiểu': 15,
            'Trọng lượng riêng': 7.85,
            'Mác vật tư': 'SS400',
          }),
          validRow(plainCode),
        ],
        204,
      );

      expect(await findByCode(fullCode)).toMatchObject({
        revision: 'R02',
        type: 'DIRECT',
        status: 'ACTIVE',
        minStock: 15,
        specificWeight: 7.85,
        directGrade: 'SS400',
        unit: { id: unit.id },
        supplier: { id: supplier.id },
        client: { id: client.id },
        itemCategory: { id: category.id },
      });
      expect(await findByCode(plainCode)).toMatchObject({
        revision: 'R01',
        type: 'DIRECT',
        minStock: 0,
        supplier: null,
        itemCategory: null,
      });
    });

    it('reads thousands separators in numeric cells', async () => {
      const code = nextCode('VT');

      await importRows(
        [validRow(code, { 'Định mức tồn tối thiểu': '1,500' })],
        204,
      );

      expect((await findByCode(code))!.minStock).toBe(1500);
    });

    it('allows a code that exists under another revision', async () => {
      const code = nextCode('VT');
      await createItem({
        code,
        name: 'Có sẵn',
        type: 'DIRECT',
        unitId: unit.id,
      });

      await importRows([validRow(code, { 'Phiên bản': 'R02' })], 204);

      const page = await asAdmin('get', `/api/items?q=${code}`).expect(200);
      expect(
        (page.body as Page<ItemDetail>).data
          .map((item) => item.revision)
          .sort(),
      ).toEqual(['R01', 'R02']);
    });

    it('accepts a file of exactly 1000 data rows', async () => {
      const importedRows = Array.from({ length: 1000 }, () =>
        validRow(nextCode('MAX')),
      );

      await importRows(importedRows, 204);

      expect(await findByCode(importedRows[999]['Mã vật tư'])).toBeDefined();
    }, 60_000);

    it('creates nothing when one row is bad, and reports every bad row in row order (422 E292)', async () => {
      const goodCode = nextCode('VT');
      const badUnitCode = nextCode('VT');
      const badSupplierCode = nextCode('VT');

      const response = await importRows(
        [
          validRow(goodCode),
          validRow(badUnitCode, { 'Mã đơn vị tính': `${tag}-KHONGCO` }),
          {
            'Mã vật tư': '',
            'Tên vật tư': 'Thiếu mã',
            'Mã đơn vị tính': unit.code,
          },
          validRow(badSupplierCode, {
            'Mã nhà cung cấp': `${tag}-KHONGCO`,
            'Mã khách hàng': `${tag}-KHONGCO`,
            'Mã nhóm vật tư': `${tag}-KHONGCO`,
          }),
        ],
        422,
      );

      const body = response.body as ImportErrorBody;
      expect(body.errorCode).toBe(ErrorCode.E292);
      expect(body.message).toBe('File có 5 lỗi, chưa có vật tư nào được nhập');
      expect(body.details.map((detail) => detail.property)).toEqual([
        'Dòng 3 - Mã đơn vị tính',
        'Dòng 4 - Mã vật tư',
        'Dòng 5 - Mã nhà cung cấp',
        'Dòng 5 - Mã khách hàng',
        'Dòng 5 - Mã nhóm vật tư',
      ]);
      expect(await findByCode(goodCode)).toBeUndefined();
      expect(await findByCode(badUnitCode)).toBeUndefined();
    });

    it('reports a cell over its limit and a negative number', async () => {
      const response = await importRows(
        [
          validRow(nextCode('VT'), { 'Mác vật tư': 'M'.repeat(256) }),
          validRow(nextCode('VT'), { 'Trọng lượng riêng': -2 }),
          validRow('C'.repeat(51)),
        ],
        422,
      );

      expect((response.body as ImportErrorBody).details).toEqual([
        {
          property: 'Dòng 2 - Mác vật tư',
          code: 'too_long',
          message: 'Tối đa 255 ký tự',
        },
        {
          property: 'Dòng 3 - Trọng lượng riêng',
          code: 'invalid',
          message: 'Phải là số không âm',
        },
        {
          property: 'Dòng 4 - Mã vật tư',
          code: 'too_long',
          message: 'Tối đa 50 ký tự',
        },
      ]);
    });

    it('rejects a code and revision that already exist, and importing the same file twice', async () => {
      const code = nextCode('VT');
      const file = await buildWorkbook(IMPORT_HEADER, [validRow(code)]);
      await importFile(file).expect(204);

      const response = await importFile(file).expect(422);

      expect((response.body as ImportErrorBody).details).toEqual([
        {
          property: 'Dòng 2 - Mã vật tư',
          code: 'duplicate',
          message: 'Mã vật tư và phiên bản đã tồn tại trong hệ thống',
        },
      ]);
    });

    it('rejects a code that repeats inside the file, pointing at its first row', async () => {
      const code = nextCode('VT');

      const response = await importRows(
        [
          validRow(code),
          validRow(nextCode('VT')),
          validRow(code, { 'Phiên bản': 'R01' }),
        ],
        422,
      );

      expect((response.body as ImportErrorBody).details).toEqual([
        {
          property: 'Dòng 4 - Mã vật tư',
          code: 'duplicate',
          message: 'Trùng mã vật tư và phiên bản với dòng 2',
        },
      ]);
      expect(await findByCode(code)).toBeUndefined();
    });

    it('does not treat a deleted item as a duplicate', async () => {
      const code = nextCode('VT');
      const deleted = await createItem({
        code,
        name: 'Sẽ xoá',
        type: 'DIRECT',
        unitId: unit.id,
      });
      await asAdmin('delete', `/api/items/${deleted.id}`).expect(204);

      await importRows([validRow(code)], 204);
    });

    it('rejects a file that is not a valid upload (400 E291)', async () => {
      const wrongHeader = [...IMPORT_HEADER];
      wrongHeader[0] = 'Mã hàng';
      const cases: [string, Buffer, string?][] = [
        ['header only', await buildWorkbook(IMPORT_HEADER, [])],
        ['renamed header', await buildWorkbook(wrongHeader, [validRow('X')])],
        ['not a workbook', Buffer.from('không phải xlsx')],
        [
          'wrong mime type',
          await buildWorkbook(IMPORT_HEADER, [validRow(nextCode('VT'))]),
          'text/csv',
        ],
      ];

      for (const [, content, contentType] of cases) {
        const response = await importFile(content, contentType).expect(400);
        expect(response.body).toMatchObject({ errorCode: ErrorCode.E291 });
      }
    });

    it('rejects a request without a file (400 E291)', async () => {
      const response = await asAdmin('post', '/api/items/import').expect(400);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E291 });
    });

    it('rejects more than 1000 data rows (400 E291) and writes nothing', async () => {
      const oversizedRows = Array.from({ length: 1001 }, () =>
        validRow(nextCode('OVER')),
      );

      const response = await importRows(oversizedRows, 400);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E291 });
      expect(await findByCode(oversizedRows[0]['Mã vật tư'])).toBeUndefined();
    }, 60_000);

    it('rejects a file larger than 5 MB', async () => {
      const oversized = Buffer.alloc(5 * 1024 * 1024 + 1024);

      const response = await importFile(oversized);

      expect(response.status).toBe(413);
    });

    it('answers 401 without a token', async () => {
      await request(app.getHttpServer()).post('/api/items/import').expect(401);
    });
  });

  describe('export', () => {
    const exportTag = `${tag}X`;
    let finishedGood: ItemDetail;
    let inactiveFinishedGood: ItemDetail;
    let material: ItemDetail;

    beforeAll(async () => {
      finishedGood = await createItem({
        code: `${exportTag}-A`,
        name: `Khung máy ${exportTag}`,
        unitId: unit.id,
        clientId: client.id,
        note: 'ghi chú xuất',
      });
      inactiveFinishedGood = await createItem({
        code: `${exportTag}-B`,
        name: `Vỏ tủ ${exportTag}`,
        unitId: unit.id,
        clientId: client.id,
        status: 'INACTIVE',
      });
      material = await createItem({
        code: `${exportTag}-C`,
        name: `Bu lông ${exportTag}`,
        type: 'DIRECT',
        unitId: unit.id,
        supplierId: supplier.id,
        itemCategoryId: category.id,
        minStock: 12.5,
      });
    });

    const exportedCodes = async (query: string) => {
      const { sheetRows } = await downloadWorkbook(
        `/api/items/export?q=${exportTag}${query}`,
      );
      return sheetRows.slice(1).map((sheetRow) => sheetRow[0]);
    };

    it('answers an xlsx attachment named hang-hoa-<timestamp>.xlsx', async () => {
      const { response } = await downloadWorkbook(
        `/api/items/export?q=${exportTag}`,
      );

      expect(response.headers['content-type']).toContain(XLSX_MIME);
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="hang-hoa-.+\.xlsx"/,
      );
    });

    it('writes the header row, the labels and the values of each item, newest first', async () => {
      const { sheetRows } = await downloadWorkbook(
        `/api/items/export?q=${exportTag}`,
      );

      expect(sheetRows[0].slice(0, 9)).toEqual([
        'Mã hàng hoá',
        'Phiên bản',
        'Tên hàng hoá',
        'Loại',
        'Trạng thái',
        'Đơn vị tính',
        'Khách hàng',
        'Nhà cung cấp',
        'Nhóm vật tư',
      ]);
      expect(sheetRows.slice(1).map((sheetRow) => sheetRow[0])).toEqual([
        material.code,
        inactiveFinishedGood.code,
        finishedGood.code,
      ]);
      const [materialRow, inactiveRow, activeRow] = sheetRows.slice(1);
      expect(materialRow.slice(1, 5)).toEqual([
        'R01',
        material.name,
        'Vật tư',
        'Đang sử dụng',
      ]);
      expect(inactiveRow[3]).toBe('Thành phẩm');
      expect(inactiveRow[4]).toBe('Ngừng sử dụng');
      expect(activeRow[18]).toBe('ghi chú xuất');
    });

    it('exports every match without paging, whatever limit and page are sent', async () => {
      const codes = await exportedCodes('&limit=1&page=2');

      expect(codes).toHaveLength(3);
    });

    it('exports more rows than one list page holds', async () => {
      const bulkTag = `${tag}BULK`;
      for (let start = 0; start < 12; start += 6) {
        await Promise.all(
          Array.from({ length: 6 }, (_, index) =>
            asAdmin('post', '/api/items')
              .send({
                code: `${bulkTag}-${start + index}`,
                name: `Hàng loạt ${bulkTag}`,
                type: 'DIRECT',
                unitId: unit.id,
              })
              .expect(204),
          ),
        );
      }

      const { sheetRows } = await downloadWorkbook(
        `/api/items/export?q=${bulkTag}`,
      );

      expect(sheetRows.length - 1).toBe(12);
    });

    it('filters by type, status, client, supplier and category like the list', async () => {
      expect((await exportedCodes('&type=FG')).sort()).toEqual(
        [finishedGood.code, inactiveFinishedGood.code].sort(),
      );
      expect(await exportedCodes('&type=DIRECT')).toEqual([material.code]);
      expect(await exportedCodes('&status=INACTIVE')).toEqual([
        inactiveFinishedGood.code,
      ]);
      expect(await exportedCodes(`&clientId=${client.id}`)).toHaveLength(2);
      expect(await exportedCodes(`&supplierId=${supplier.id}`)).toEqual([
        material.code,
      ]);
      expect(await exportedCodes(`&itemCategoryId=${category.id}`)).toEqual([
        material.code,
      ]);
    });

    it('searches without caring for accents or case', async () => {
      const { sheetRows } = await downloadWorkbook(
        `/api/items/export?q=${encodeURIComponent(`khung may ${exportTag.toLowerCase()}`)}`,
      );

      expect(sheetRows.slice(1).map((sheetRow) => sheetRow[0])).toEqual([
        finishedGood.code,
      ]);
    });

    it('leaves out a deleted item', async () => {
      const doomed = await createItem({
        code: `${exportTag}-Z`,
        name: `Sắp xoá ${exportTag}`,
        unitId: unit.id,
        clientId: client.id,
      });
      expect(await exportedCodes('')).toContain(doomed.code);

      await asAdmin('delete', `/api/items/${doomed.id}`).expect(204);

      expect(await exportedCodes('')).not.toContain(doomed.code);
    });

    it('writes only the header row when nothing matches', async () => {
      const { sheetRows } = await downloadWorkbook(
        `/api/items/export?q=${tag}-KHONGCO`,
      );

      expect(sheetRows).toHaveLength(1);
    });

    it('answers 401 without a token and 422 for a bad filter', async () => {
      await request(app.getHttpServer()).get('/api/items/export').expect(401);
      await asAdmin('get', '/api/items/export?type=BAD').expect(422);
      await asAdmin('get', '/api/items/export?clientId=x').expect(422);
    });
  });
});
