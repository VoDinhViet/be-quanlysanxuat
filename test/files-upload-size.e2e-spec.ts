import { HttpStatus, INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

// `file-type` chỉ có bản ESM nên jest không nạp được; test này chỉ kiểm giới hạn dung lượng, không
// kiểm nhận diện định dạng.
jest.mock('../src/api/files/util/file-type', () => ({
  detectFileType: (content: Buffer) =>
    Promise.resolve(
      content.subarray(0, 4).toString() === '%PDF'
        ? { mime: 'application/pdf', ext: 'pdf' }
        : { mime: 'image/png', ext: 'png' },
    ),
}));

const MEGABYTE = 1024 * 1024;

describe('Upload size limit of 95MB (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;
  const uploadedFileIds: string[] = [];

  // Chỉ phần đầu là chữ ký thật của định dạng, phần còn lại là byte đệm cho đủ dung lượng.
  const buildPdf = (sizeInMegabytes: number) =>
    Buffer.concat([
      Buffer.from('%PDF-1.4\n'),
      Buffer.alloc(sizeInMegabytes * MEGABYTE),
    ]);

  const buildPng = (sizeInMegabytes: number) =>
    Buffer.concat([
      Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
      Buffer.alloc(sizeInMegabytes * MEGABYTE),
    ]);

  const upload = (type: string, content: Buffer, filename: string) =>
    request(app.getHttpServer())
      .post(`/api/files?type=${type}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', content, filename);

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: '123456' })
      .expect(200);
    accessToken = (login.body as { accessToken: string }).accessToken;
  });

  afterAll(async () => {
    for (const fileId of uploadedFileIds) {
      await request(app.getHttpServer())
        .delete(`/api/files/${fileId}`)
        .set('Authorization', `Bearer ${accessToken}`);
    }
    await app.close();
  });

  it('accepts a 50MB document', async () => {
    const response = await upload(
      'PRODUCT_DOCUMENT',
      buildPdf(50),
      'ban-ve.pdf',
    ).expect(201);

    uploadedFileIds.push((response.body as { id: string }).id);
  });

  it('accepts a 6MB image', async () => {
    const response = await upload(
      'PRODUCT_IMAGE',
      buildPng(6),
      'anh.png',
    ).expect(201);

    uploadedFileIds.push((response.body as { id: string }).id);
  });

  it('rejects a 96MB document', async () => {
    await upload('PRODUCT_DOCUMENT', buildPdf(96), 'qua-lon.pdf').expect(
      HttpStatus.PAYLOAD_TOO_LARGE,
    );
  });
});
