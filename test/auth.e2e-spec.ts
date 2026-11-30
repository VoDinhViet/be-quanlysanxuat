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

type Tokens = {
  userId: string;
  accessToken: string;
  refreshToken: string;
  tokenType: string;
};
type ErrorBody = { errorCode?: string };

describe('Auth (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let username: string;
  let email: string;

  const login = (identifier: string, password = '123456') =>
    request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier, password });

  const refresh = (refreshToken: string) =>
    request(app.getHttpServer())
      .post('/api/auth/refresh')
      .send({ refreshToken });

  const readProfile = (token: string) =>
    request(app.getHttpServer())
      .get('/api/users/me')
      .set('Authorization', `Bearer ${token}`);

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

    adminToken = ((await login('admin').expect(200)).body as Tokens)
      .accessToken;
    const profile = await readProfile(adminToken).expect(200);
    const { departmentId } = profile.body as { departmentId: string };
    const positions = await request(app.getHttpServer()).get(
      `/api/positions?departmentId=${departmentId}&limit=1`,
    );
    const [position] = (positions.body as { data: { id: string }[] }).data;

    username = `au${Date.now().toString(36)}`;
    email = `${username}@example.com`;
    await request(app.getHttpServer())
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: `Đăng nhập thử ${username}`,
        gender: 'OTHER',
        departmentId,
        positionId: position.id,
        hireDate: '2026-01-01',
        credential: { username, email, password: '123456' },
      })
      .expect(204);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('login', () => {
    it('signs in with the username and returns a token pair', async () => {
      const response = await login(username).expect(200);

      expect(response.body).toMatchObject({ tokenType: 'Bearer' });
      const tokens = response.body as Tokens;
      expect(tokens.accessToken).toBeTruthy();
      expect(tokens.refreshToken).toBeTruthy();
      await readProfile(tokens.accessToken).expect(200);
    });

    it('signs in with the email and with the username in capitals', async () => {
      await login(email).expect(200);
      await login(username.toUpperCase()).expect(200);
    });

    it('rejects a wrong password and an unknown account with the same 401 E004', async () => {
      const wrongPassword = await login(username, 'wrong-password').expect(401);
      const unknownAccount = await login('nobody-here').expect(401);

      expect((wrongPassword.body as ErrorBody).errorCode).toBe(ErrorCode.E004);
      expect((unknownAccount.body as ErrorBody).errorCode).toBe(ErrorCode.E004);
    });

    it('rejects a missing identifier or a password shorter than 6 characters with 422', async () => {
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ password: '123456' })
        .expect(422);
      await login(username, '123').expect(422);
    });
  });

  describe('refresh', () => {
    it('issues a new pair and refuses the refresh token that was just used', async () => {
      const first = (await login(username).expect(200)).body as Tokens;

      const second = (await refresh(first.refreshToken).expect(200))
        .body as Tokens;

      expect(second.refreshToken).not.toBe(first.refreshToken);
      await readProfile(second.accessToken).expect(200);
      await refresh(first.refreshToken).expect(401);
    });

    it('refuses a token that is not a refresh token', async () => {
      await refresh('not-a-token').expect(401);
      const tokens = (await login(username).expect(200)).body as Tokens;
      await refresh(tokens.accessToken).expect(401);
    });

    it('rejects a missing refresh token with 422', async () => {
      await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .send({})
        .expect(422);
    });
  });

  describe('logout', () => {
    it('kills the access token and the refresh token of that session only', async () => {
      const closing = (await login(username).expect(200)).body as Tokens;
      const other = (await login(username).expect(200)).body as Tokens;

      await request(app.getHttpServer())
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${closing.accessToken}`)
        .expect(204);

      await readProfile(closing.accessToken).expect(401);
      await refresh(closing.refreshToken).expect(401);
      await readProfile(other.accessToken).expect(200);
    });

    it('needs a token', async () => {
      await request(app.getHttpServer()).post('/api/auth/logout').expect(401);
    });
  });

  describe('guard', () => {
    it('rejects a request with a malformed or missing bearer token', async () => {
      await request(app.getHttpServer()).get('/api/users/me').expect(401);
      await readProfile('not-a-jwt').expect(401);
    });
  });
});
