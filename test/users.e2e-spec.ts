import {
  HttpStatus,
  INestApplication,
  UnprocessableEntityException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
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

type User = {
  id: string;
  code: string;
  fullName: string;
  status: string;
  email?: string | null;
  role?: { id: string; code: string } | null;
  credential?: {
    username: string;
    email: string;
    credentialEnabled: boolean;
    role: { id: string } | null;
  } | null;
};
type Page<TRecord> = {
  data: TRecord[];
  pagination: { limit: number; totalRecords: number };
};
type ErrorBody = { errorCode?: string };

describe('Users (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let departmentId: string;
  let positionId: string;
  const codeSuffix = Date.now().toString(36);
  let counter = 0;

  const authorized = (
    token: string,
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);

  const nextName = (prefix: string) => `${prefix}${codeSuffix}${++counter}`;

  const login = (identifier: string, password = '123456') =>
    request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier, password });

  const createRole = async (permissions: string[]) => {
    const code = nextName('UR').toUpperCase();
    await authorized(adminToken, 'post', '/api/roles')
      .send({ code, name: code, permissions })
      .expect(204);
    const found = await authorized(adminToken, 'get', `/api/roles?q=${code}`);
    return (found.body as { id: string }[])[0].id;
  };

  const newUserBody = (fullName = nextName('Nhân viên ')) => ({
    fullName,
    gender: 'MALE',
    departmentId,
    positionId,
    hireDate: '2026-01-01',
  });

  const findUser = async (q: string) => {
    const found = await authorized(adminToken, 'get', `/api/users?q=${q}`);
    return (found.body as Page<User>).data[0];
  };

  const createUserWithLogin = async (roleId?: string) => {
    const username = nextName('u');
    const fullName = `Có tài khoản ${username}`;
    await authorized(adminToken, 'post', '/api/users')
      .send({
        ...newUserBody(fullName),
        credential: {
          username,
          email: `${username}@example.com`,
          password: '123456',
          roleId,
        },
      })
      .expect(204);
    const loginResponse = await login(username).expect(200);
    return {
      username,
      email: `${username}@example.com`,
      fullName,
      accessToken: (loginResponse.body as { accessToken: string }).accessToken,
      user: await findUser(fullName),
    };
  };

  const createTokenWithPermissions = async (permissions: string[]) => {
    const roleId = await createRole(permissions);
    return (await createUserWithLogin(roleId)).accessToken;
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

    adminToken = (
      (await login('admin').expect(200)).body as {
        accessToken: string;
      }
    ).accessToken;
    const profile = await authorized(adminToken, 'get', '/api/users/me');
    departmentId = (profile.body as { departmentId: string }).departmentId;
    const positions = await request(app.getHttpServer()).get(
      `/api/positions?departmentId=${departmentId}&limit=1`,
    );
    positionId = (positions.body as Page<{ id: string }>).data[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('access control', () => {
    it('rejects every route without a token', async () => {
      const server = request(app.getHttpServer());
      const userId = randomUUID();

      await server.get('/api/users').expect(401);
      await server.get('/api/users/me').expect(401);
      await server.get('/api/users/me/permissions').expect(401);
      await server.get('/api/users/options').expect(401);
      await server.get('/api/users/export').expect(401);
      await server.get(`/api/users/${userId}`).expect(401);
      await server.post('/api/users').send({}).expect(401);
      await server.patch(`/api/users/${userId}`).send({}).expect(401);
      await server.patch(`/api/users/${userId}/role`).send({}).expect(401);
    });

    it('rejects management routes for a user with unrelated permissions with 403', async () => {
      const otherToken = await createTokenWithPermissions(['departments:read']);
      const userId = randomUUID();

      await authorized(otherToken, 'get', '/api/users').expect(403);
      await authorized(otherToken, 'get', '/api/users/export').expect(403);
      await authorized(otherToken, 'get', `/api/users/${userId}`).expect(403);
      await authorized(otherToken, 'post', '/api/users')
        .send(newUserBody())
        .expect(403);
      await authorized(otherToken, 'patch', `/api/users/${userId}`)
        .send({ note: 'x' })
        .expect(403);
      await authorized(otherToken, 'patch', `/api/users/${userId}/role`)
        .send({ roleId: randomUUID() })
        .expect(403);
    });

    it('lets any signed-in user read their own profile, permissions and the options list', async () => {
      const otherToken = await createTokenWithPermissions(['departments:read']);

      await authorized(otherToken, 'get', '/api/users/me').expect(200);
      await authorized(otherToken, 'get', '/api/users/options').expect(200);
      const permissions = await authorized(
        otherToken,
        'get',
        '/api/users/me/permissions',
      ).expect(200);
      expect(permissions.body).toEqual({ permissions: ['departments:read'] });
    });
  });

  describe('current user', () => {
    it('describes the admin profile with its role', async () => {
      const response = await authorized(
        adminToken,
        'get',
        '/api/users/me',
      ).expect(200);

      expect(response.body).toMatchObject({
        username: 'admin',
        departmentId,
      });
      expect((response.body as { role: unknown }).role).not.toBeNull();
    });
  });

  describe('create', () => {
    it('creates a working user with a generated code and no login', async () => {
      const body = newUserBody();
      await authorized(adminToken, 'post', '/api/users').send(body).expect(204);

      const created = await findUser(body.fullName);
      expect(created).toMatchObject({
        fullName: body.fullName,
        status: 'WORKING',
      });
      expect(created.code).toMatch(/\S+/);
      const detail = await authorized(
        adminToken,
        'get',
        `/api/users/${created.id}`,
      ).expect(200);
      expect((detail.body as User).credential).toBeNull();
    });

    it('creates a user with a login that works at once and carries the role', async () => {
      const roleId = await createRole(['departments:read']);

      const { user, username, email, accessToken } =
        await createUserWithLogin(roleId);

      const detail = await authorized(
        adminToken,
        'get',
        `/api/users/${user.id}`,
      ).expect(200);
      expect((detail.body as User).credential).toMatchObject({
        username,
        email,
        credentialEnabled: true,
      });
      expect((detail.body as User).credential?.role?.id).toBe(roleId);
      const permissions = await authorized(
        accessToken,
        'get',
        '/api/users/me/permissions',
      ).expect(200);
      expect(permissions.body).toEqual({ permissions: ['departments:read'] });
    });

    it('rejects a taken username in any letter case with 409 E001', async () => {
      const existing = await createUserWithLogin();

      const response = await authorized(adminToken, 'post', '/api/users')
        .send({
          ...newUserBody(),
          credential: {
            username: existing.username.toUpperCase(),
            email: `${nextName('x')}@example.com`,
            password: '123456',
          },
        })
        .expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E001);
    });

    it('rejects a taken email with 409 E003', async () => {
      const existing = await createUserWithLogin();

      const response = await authorized(adminToken, 'post', '/api/users')
        .send({
          ...newUserBody(),
          credential: {
            username: nextName('x'),
            email: existing.email,
            password: '123456',
          },
        })
        .expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E003);
    });

    it('rejects a taken id number with 409 E013', async () => {
      const idNumber = `${Date.now()}`.slice(-12);
      await authorized(adminToken, 'post', '/api/users')
        .send({ ...newUserBody(), idNumber })
        .expect(204);

      const response = await authorized(adminToken, 'post', '/api/users')
        .send({ ...newUserBody(), idNumber })
        .expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E013);
    });

    it('rejects an unknown department with 404 E014 and an unknown position with 404 E015', async () => {
      const unknownDepartment = await authorized(
        adminToken,
        'post',
        '/api/users',
      )
        .send({ ...newUserBody(), departmentId: randomUUID() })
        .expect(404);
      const unknownPosition = await authorized(adminToken, 'post', '/api/users')
        .send({ ...newUserBody(), positionId: randomUUID() })
        .expect(404);

      expect((unknownDepartment.body as ErrorBody).errorCode).toBe(
        ErrorCode.E014,
      );
      expect((unknownPosition.body as ErrorBody).errorCode).toBe(
        ErrorCode.E015,
      );
    });

    it('rejects a position that belongs to another department with 400 E064', async () => {
      const otherCode = nextName('UD').toUpperCase();
      const otherDepartment = await authorized(
        adminToken,
        'post',
        '/api/departments',
      )
        .send({ code: otherCode, name: otherCode })
        .expect(200);

      const response = await authorized(adminToken, 'post', '/api/users')
        .send({
          ...newUserBody(),
          departmentId: (otherDepartment.body as { id: string }).id,
        })
        .expect(400);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E064);
    });

    it('rejects an invalid body with 422', async () => {
      await authorized(adminToken, 'post', '/api/users')
        .send({ ...newUserBody(), fullName: undefined })
        .expect(422);
      await authorized(adminToken, 'post', '/api/users')
        .send({ ...newUserBody(), gender: 'ROBOT' })
        .expect(422);
      await authorized(adminToken, 'post', '/api/users')
        .send({
          ...newUserBody(),
          credential: {
            username: 'a',
            email: 'not-an-email',
            password: '123456',
          },
        })
        .expect(422);
      await authorized(adminToken, 'post', '/api/users')
        .send({
          ...newUserBody(),
          credential: {
            username: 'a',
            email: 'a@example.com',
            password: '123',
          },
        })
        .expect(422);
    });

    it('stops a user manager without roles:update from granting a role with 403 E033', async () => {
      const managerToken = await createTokenWithPermissions(['users:create']);
      const roleId = await createRole([]);

      const response = await authorized(managerToken, 'post', '/api/users')
        .send({
          ...newUserBody(),
          credential: {
            username: nextName('x'),
            email: `${nextName('x')}@example.com`,
            password: '123456',
            roleId,
          },
        })
        .expect(403);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E033);
    });

    it('stops a manager without system:manage from granting a role that has it with 403 E034', async () => {
      const managerToken = await createTokenWithPermissions([
        'users:create',
        'roles:update',
      ]);
      const superRoleId = await createRole(['system:manage']);

      const response = await authorized(managerToken, 'post', '/api/users')
        .send({
          ...newUserBody(),
          credential: {
            username: nextName('x'),
            email: `${nextName('x')}@example.com`,
            password: '123456',
            roleId: superRoleId,
          },
        })
        .expect(403);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E034);
    });
  });

  describe('read', () => {
    it('answers 404 E012 for an unknown user', async () => {
      const response = await authorized(
        adminToken,
        'get',
        `/api/users/${randomUUID()}`,
      ).expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E012);
    });

    it('hides the protected admin account from the list', async () => {
      const response = await authorized(
        adminToken,
        'get',
        '/api/users?limit=100',
      ).expect(200);

      const emails = (response.body as Page<User>).data.map(
        (user) => user.email,
      );
      expect(emails).not.toContain('admin');
      const profile = await authorized(adminToken, 'get', '/api/users/me');
      expect(emails).not.toContain((profile.body as { email: string }).email);
    });
  });

  describe('list', () => {
    it('searches by name and by code', async () => {
      const body = newUserBody(`Lê Thị Tìm ${codeSuffix}${++counter}`);
      await authorized(adminToken, 'post', '/api/users').send(body).expect(204);
      const created = await findUser(body.fullName);

      const byCode = await authorized(
        adminToken,
        'get',
        `/api/users?q=${created.code}`,
      ).expect(200);

      expect((byCode.body as Page<User>).data.map((user) => user.id)).toContain(
        created.id,
      );
    });

    it('filters by status, department and position', async () => {
      const body = newUserBody();
      await authorized(adminToken, 'post', '/api/users').send(body).expect(204);
      const created = await findUser(body.fullName);
      await authorized(adminToken, 'patch', `/api/users/${created.id}`)
        .send({ status: 'RESIGNED' })
        .expect(204);

      const resigned = await authorized(
        adminToken,
        'get',
        `/api/users?q=${body.fullName}&status=RESIGNED`,
      ).expect(200);
      const working = await authorized(
        adminToken,
        'get',
        `/api/users?q=${body.fullName}&status=WORKING`,
      ).expect(200);
      const otherDepartment = await authorized(
        adminToken,
        'get',
        `/api/users?q=${body.fullName}&departmentId=${randomUUID()}`,
      ).expect(200);
      const samePosition = await authorized(
        adminToken,
        'get',
        `/api/users?q=${body.fullName}&positionId=${positionId}`,
      ).expect(200);

      expect((resigned.body as Page<User>).data).toHaveLength(1);
      expect((working.body as Page<User>).data).toHaveLength(0);
      expect((otherDepartment.body as Page<User>).data).toHaveLength(0);
      expect((samePosition.body as Page<User>).data).toHaveLength(1);
    });

    it('paginates and reports the total', async () => {
      await authorized(adminToken, 'post', '/api/users')
        .send(newUserBody())
        .expect(204);

      const response = await authorized(
        adminToken,
        'get',
        '/api/users?limit=1&page=1',
      ).expect(200);

      const page = response.body as Page<User>;
      expect(page.data).toHaveLength(1);
      expect(page.pagination.limit).toBe(1);
      expect(page.pagination.totalRecords).toBeGreaterThan(1);
    });

    it('offers only working users in the options list', async () => {
      const working = newUserBody();
      const resigned = newUserBody();
      await authorized(adminToken, 'post', '/api/users')
        .send(working)
        .expect(204);
      await authorized(adminToken, 'post', '/api/users')
        .send({ ...resigned, status: 'RESIGNED' })
        .expect(204);

      const response = await authorized(
        adminToken,
        'get',
        `/api/users/options?q=${codeSuffix}`,
      ).expect(200);

      const names = (response.body as User[]).map((user) => user.fullName);
      expect(names).toContain(working.fullName);
      expect(names).not.toContain(resigned.fullName);
    });

    it('exports an Excel file', async () => {
      const response = await authorized(adminToken, 'get', '/api/users/export')
        .buffer(true)
        .parse((incoming, done) => {
          const chunks: Buffer[] = [];
          incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
          incoming.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);

      expect(response.headers['content-type']).toContain('spreadsheetml');
      expect(response.headers['content-disposition']).toContain('.xlsx');
      expect((response.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    });
  });

  describe('update', () => {
    it('changes only the fields sent', async () => {
      const body = newUserBody();
      await authorized(adminToken, 'post', '/api/users').send(body).expect(204);
      const created = await findUser(body.fullName);

      await authorized(adminToken, 'patch', `/api/users/${created.id}`)
        .send({ note: 'Ghi chú mới' })
        .expect(204);

      const detail = await authorized(
        adminToken,
        'get',
        `/api/users/${created.id}`,
      ).expect(200);
      expect(detail.body).toMatchObject({
        fullName: body.fullName,
        note: 'Ghi chú mới',
        status: 'WORKING',
      });
    });

    it('answers 404 E012 for an unknown user', async () => {
      const response = await authorized(
        adminToken,
        'patch',
        `/api/users/${randomUUID()}`,
      )
        .send({ note: 'x' })
        .expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E012);
    });

    it('rejects moving to another department while keeping the old position with 400 E064', async () => {
      const body = newUserBody();
      await authorized(adminToken, 'post', '/api/users').send(body).expect(204);
      const created = await findUser(body.fullName);
      const otherCode = nextName('UD').toUpperCase();
      const otherDepartment = await authorized(
        adminToken,
        'post',
        '/api/departments',
      )
        .send({ code: otherCode, name: otherCode })
        .expect(200);

      const response = await authorized(
        adminToken,
        'patch',
        `/api/users/${created.id}`,
      )
        .send({ departmentId: (otherDepartment.body as { id: string }).id })
        .expect(400);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E064);
    });

    it('needs a password to add a login to a user that has none, 400 E207', async () => {
      const body = newUserBody();
      await authorized(adminToken, 'post', '/api/users').send(body).expect(204);
      const created = await findUser(body.fullName);
      const username = nextName('u');

      const response = await authorized(
        adminToken,
        'patch',
        `/api/users/${created.id}`,
      )
        .send({ credential: { username, email: `${username}@example.com` } })
        .expect(400);
      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E207);

      await authorized(adminToken, 'patch', `/api/users/${created.id}`)
        .send({
          credential: {
            username,
            email: `${username}@example.com`,
            password: '123456',
          },
        })
        .expect(204);
      await login(username).expect(200);
    });

    it('changes the password when one is sent and keeps it when not', async () => {
      const { user, username } = await createUserWithLogin();

      await authorized(adminToken, 'patch', `/api/users/${user.id}`)
        .send({ credential: { username, email: `${username}@example.com` } })
        .expect(204);
      await login(username).expect(200);

      await authorized(adminToken, 'patch', `/api/users/${user.id}`)
        .send({
          credential: {
            username,
            email: `${username}@example.com`,
            password: 'new-secret',
          },
        })
        .expect(204);
      await login(username, '123456').expect(401);
      await login(username, 'new-secret').expect(200);
    });
  });

  describe('disabling access', () => {
    it('blocks login and kills live tokens when the credential is disabled, and allows login again once enabled', async () => {
      const { user, username, accessToken } = await createUserWithLogin();
      await authorized(accessToken, 'get', '/api/users/me').expect(200);

      await authorized(adminToken, 'patch', `/api/users/${user.id}`)
        .send({
          credential: {
            username,
            email: `${username}@example.com`,
            credentialEnabled: false,
          },
        })
        .expect(204);

      const blocked = await login(username).expect(403);
      expect((blocked.body as ErrorBody).errorCode).toBe(ErrorCode.E018);
      await authorized(accessToken, 'get', '/api/users/me').expect(401);

      await authorized(adminToken, 'patch', `/api/users/${user.id}`)
        .send({
          credential: {
            username,
            email: `${username}@example.com`,
            credentialEnabled: true,
          },
        })
        .expect(204);
      await login(username).expect(200);
    });

    it('blocks login for a resigned user with 403 E018', async () => {
      const { user, username } = await createUserWithLogin();

      await authorized(adminToken, 'patch', `/api/users/${user.id}`)
        .send({ status: 'RESIGNED' })
        .expect(204);

      const blocked = await login(username).expect(403);
      expect((blocked.body as ErrorBody).errorCode).toBe(ErrorCode.E018);
    });
  });

  describe('assign role', () => {
    it('changes what the user may do at once', async () => {
      const firstRoleId = await createRole(['departments:read']);
      const secondRoleId = await createRole(['positions:read']);
      const { user, accessToken } = await createUserWithLogin(firstRoleId);

      await authorized(adminToken, 'patch', `/api/users/${user.id}/role`)
        .send({ roleId: secondRoleId })
        .expect(204);

      const permissions = await authorized(
        accessToken,
        'get',
        '/api/users/me/permissions',
      ).expect(200);
      expect(permissions.body).toEqual({ permissions: ['positions:read'] });
    });

    it('refuses a user without a login with 400 E032', async () => {
      const body = newUserBody();
      await authorized(adminToken, 'post', '/api/users').send(body).expect(204);
      const created = await findUser(body.fullName);
      const roleId = await createRole([]);

      const response = await authorized(
        adminToken,
        'patch',
        `/api/users/${created.id}/role`,
      )
        .send({ roleId })
        .expect(400);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E032);
    });

    it('answers 404 E012 for an unknown user and 404 E027 for an unknown role', async () => {
      const { user } = await createUserWithLogin();
      const roleId = await createRole([]);

      const unknownUser = await authorized(
        adminToken,
        'patch',
        `/api/users/${randomUUID()}/role`,
      )
        .send({ roleId })
        .expect(404);
      const unknownRole = await authorized(
        adminToken,
        'patch',
        `/api/users/${user.id}/role`,
      )
        .send({ roleId: randomUUID() })
        .expect(404);

      expect((unknownUser.body as ErrorBody).errorCode).toBe(ErrorCode.E012);
      expect((unknownRole.body as ErrorBody).errorCode).toBe(ErrorCode.E027);
    });

    it('stops a role manager from handing out system:manage with 403 E034', async () => {
      const managerToken = await createTokenWithPermissions(['roles:update']);
      const { user } = await createUserWithLogin();
      const superRoleId = await createRole(['system:manage']);

      const response = await authorized(
        managerToken,
        'patch',
        `/api/users/${user.id}/role`,
      )
        .send({ roleId: superRoleId })
        .expect(403);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E034);
    });
  });
});
