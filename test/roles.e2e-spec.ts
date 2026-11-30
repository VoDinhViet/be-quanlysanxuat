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

type Role = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  permissions: string[];
  isSystem: boolean;
};
type ErrorBody = { errorCode?: string; message: string; details?: unknown[] };

describe('Roles (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let departmentId: string;
  let positionId: string;
  let adminRoleId: string;
  const codeSuffix = Date.now().toString(36).toUpperCase();
  let roleCounter = 0;

  const authorized = (
    token: string,
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);

  const newRoleCode = () => `RL${codeSuffix}${++roleCounter}`;

  const createRole = async (permissions: string[], code = newRoleCode()) => {
    await authorized(adminToken, 'post', '/api/roles')
      .send({ code, name: `Vai trò ${code}`, permissions })
      .expect(204);
    const found = await authorized(adminToken, 'get', `/api/roles?q=${code}`);
    return (found.body as Role[])[0];
  };

  const createUserWithRole = async (roleId: string) => {
    const username = `rl${codeSuffix}${++roleCounter}`.toLowerCase();
    await authorized(adminToken, 'post', '/api/users')
      .send({
        fullName: `Người dùng ${username}`,
        gender: 'OTHER',
        departmentId,
        positionId,
        hireDate: '2026-01-01',
        credential: {
          username,
          email: `${username}@example.com`,
          password: '123456',
          roleId,
        },
      })
      .expect(204);
    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: username, password: '123456' })
      .expect(200);
    return (login.body as { accessToken: string }).accessToken;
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

    const profile = await authorized(adminToken, 'get', '/api/users/me').expect(
      200,
    );
    const admin = profile.body as { departmentId: string; role: Role };
    departmentId = admin.departmentId;
    adminRoleId = admin.role.id;
    const positions = await request(app.getHttpServer())
      .get(`/api/positions?departmentId=${departmentId}&limit=1`)
      .expect(200);
    positionId = (positions.body as { data: { id: string }[] }).data[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('access control', () => {
    it('rejects every route without a token', async () => {
      const roleId = randomUUID();
      const server = request(app.getHttpServer());

      await server.get('/api/roles').expect(401);
      await server.get('/api/roles/permissions').expect(401);
      await server.get(`/api/roles/${roleId}`).expect(401);
      await server.post('/api/roles').send({}).expect(401);
      await server.patch(`/api/roles/${roleId}`).send({}).expect(401);
      await server.delete(`/api/roles/${roleId}`).expect(401);
    });

    it('rejects a user without the route permission with 403', async () => {
      const otherRole = await createRole(['departments:read']);
      const otherToken = await createUserWithRole(otherRole.id);
      const roleId = randomUUID();

      await authorized(otherToken, 'get', '/api/roles').expect(403);
      await authorized(otherToken, 'get', '/api/roles/permissions').expect(403);
      await authorized(otherToken, 'get', `/api/roles/${roleId}`).expect(403);
      await authorized(otherToken, 'post', '/api/roles')
        .send({ code: 'X', name: 'X', permissions: [] })
        .expect(403);
      await authorized(otherToken, 'patch', `/api/roles/${roleId}`)
        .send({ name: 'X' })
        .expect(403);
      await authorized(otherToken, 'delete', `/api/roles/${roleId}`).expect(
        403,
      );
    });

    it('lets a user with only roles:read list roles but not write them', async () => {
      const readerRole = await createRole(['roles:read']);
      const readerToken = await createUserWithRole(readerRole.id);

      await authorized(readerToken, 'get', '/api/roles').expect(200);
      await authorized(readerToken, 'get', '/api/roles/permissions').expect(
        200,
      );
      await authorized(readerToken, 'post', '/api/roles')
        .send({ code: 'X', name: 'X', permissions: [] })
        .expect(403);
    });
  });

  describe('permission catalogue', () => {
    it('lists permission groups that contain the known codes', async () => {
      const response = await authorized(
        adminToken,
        'get',
        '/api/roles/permissions',
      ).expect(200);

      const groups = response.body as unknown[];
      expect(groups.length).toBeGreaterThan(0);
      expect(JSON.stringify(groups)).toContain('roles:read');
      expect(JSON.stringify(groups)).toContain('departments:create');
    });
  });

  describe('create and read', () => {
    it('creates a role and reads it back by list and by id', async () => {
      const code = newRoleCode();
      await authorized(adminToken, 'post', '/api/roles')
        .send({
          code,
          name: 'Vai trò thử',
          description: 'Mô tả vai trò',
          permissions: ['departments:read', 'positions:read'],
        })
        .expect(204);

      const listed = await authorized(
        adminToken,
        'get',
        `/api/roles?q=${code}`,
      ).expect(200);
      const [created] = listed.body as Role[];
      expect(created).toMatchObject({
        code,
        name: 'Vai trò thử',
        description: 'Mô tả vai trò',
        permissions: ['departments:read', 'positions:read'],
        isSystem: false,
      });

      const detail = await authorized(
        adminToken,
        'get',
        `/api/roles/${created.id}`,
      ).expect(200);
      expect(detail.body).toEqual(created);
    });

    it('searches roles by name without accents', async () => {
      const code = newRoleCode();
      await authorized(adminToken, 'post', '/api/roles')
        .send({ code, name: `Thủ kho ${code}`, permissions: [] })
        .expect(204);

      const response = await authorized(
        adminToken,
        'get',
        `/api/roles?q=thu kho ${code}`,
      ).expect(200);

      expect((response.body as Role[]).map((role) => role.code)).toEqual([
        code,
      ]);
    });

    it('hides the protected admin role from the list but still reads it by id', async () => {
      const listed = await authorized(adminToken, 'get', '/api/roles').expect(
        200,
      );
      expect(
        (listed.body as Role[]).some((role) => role.id === adminRoleId),
      ).toBe(false);

      const detail = await authorized(
        adminToken,
        'get',
        `/api/roles/${adminRoleId}`,
      ).expect(200);
      expect(detail.body).toMatchObject({ isSystem: true });
    });

    it('ignores fields outside the DTO such as isSystem', async () => {
      const code = newRoleCode();
      await authorized(adminToken, 'post', '/api/roles')
        .send({ code, name: 'Cố tình', permissions: [], isSystem: true })
        .expect(204);

      const listed = await authorized(
        adminToken,
        'get',
        `/api/roles?q=${code}`,
      ).expect(200);

      expect((listed.body as Role[])[0].isSystem).toBe(false);
    });

    it('answers 404 E027 for an unknown role id', async () => {
      const response = await authorized(
        adminToken,
        'get',
        `/api/roles/${randomUUID()}`,
      ).expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E027);
    });

    it('answers 400 for a role id that is not a UUID', async () => {
      await authorized(adminToken, 'get', '/api/roles/not-a-uuid').expect(400);
    });
  });

  describe('create validation', () => {
    it('rejects a duplicate code with 409 E028', async () => {
      const existing = await createRole([]);

      const response = await authorized(adminToken, 'post', '/api/roles')
        .send({ code: existing.code, name: 'Trùng mã', permissions: [] })
        .expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E028);
    });

    it('rejects an unknown permission code with 400 E031', async () => {
      const response = await authorized(adminToken, 'post', '/api/roles')
        .send({
          code: newRoleCode(),
          name: 'Quyền lạ',
          permissions: ['no-such:permission'],
        })
        .expect(400);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E031);
    });

    it('rejects a body with missing or oversize fields with 422', async () => {
      await authorized(adminToken, 'post', '/api/roles')
        .send({ name: 'Thiếu mã', permissions: [] })
        .expect(422);
      await authorized(adminToken, 'post', '/api/roles')
        .send({ code: newRoleCode(), permissions: [] })
        .expect(422);
      await authorized(adminToken, 'post', '/api/roles')
        .send({ code: newRoleCode(), name: 'Thiếu quyền' })
        .expect(422);
      await authorized(adminToken, 'post', '/api/roles')
        .send({ code: 'C'.repeat(51), name: 'Mã quá dài', permissions: [] })
        .expect(422);
    });
  });

  describe('update', () => {
    it('updates name and permissions and keeps the other fields', async () => {
      const role = await createRole(['departments:read']);

      await authorized(adminToken, 'patch', `/api/roles/${role.id}`)
        .send({ name: 'Tên mới', permissions: ['positions:read'] })
        .expect(204);

      const detail = await authorized(
        adminToken,
        'get',
        `/api/roles/${role.id}`,
      ).expect(200);
      expect(detail.body).toMatchObject({
        code: role.code,
        name: 'Tên mới',
        permissions: ['positions:read'],
      });
    });

    it('accepts its own code on update but rejects another role code with 409 E028', async () => {
      const role = await createRole([]);
      const other = await createRole([]);

      await authorized(adminToken, 'patch', `/api/roles/${role.id}`)
        .send({ code: role.code, name: 'Giữ mã' })
        .expect(204);
      const response = await authorized(
        adminToken,
        'patch',
        `/api/roles/${role.id}`,
      )
        .send({ code: other.code })
        .expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E028);
    });

    it('rejects an unknown permission code with 400 E031', async () => {
      const role = await createRole([]);

      const response = await authorized(
        adminToken,
        'patch',
        `/api/roles/${role.id}`,
      )
        .send({ permissions: ['no-such:permission'] })
        .expect(400);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E031);
    });

    it('answers 404 E027 for an unknown role', async () => {
      const response = await authorized(
        adminToken,
        'patch',
        `/api/roles/${randomUUID()}`,
      )
        .send({ name: 'Không có' })
        .expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E027);
    });

    it('changes what a user holding the role may do at once', async () => {
      const role = await createRole(['roles:read']);
      const userToken = await createUserWithRole(role.id);
      const before = await authorized(
        userToken,
        'get',
        '/api/users/me/permissions',
      ).expect(200);
      expect((before.body as { permissions: string[] }).permissions).toEqual([
        'roles:read',
      ]);

      await authorized(adminToken, 'patch', `/api/roles/${role.id}`)
        .send({ permissions: ['roles:read', 'roles:create'] })
        .expect(204);

      const after = await authorized(
        userToken,
        'get',
        '/api/users/me/permissions',
      ).expect(200);
      expect(
        (after.body as { permissions: string[] }).permissions.sort(),
      ).toEqual(['roles:create', 'roles:read']);
      await authorized(userToken, 'post', '/api/roles')
        .send({ code: newRoleCode(), name: 'Mới quyền', permissions: [] })
        .expect(204);
    });
  });

  describe('system role', () => {
    it('refuses to edit or delete the system admin role with 403 E030', async () => {
      const edit = await authorized(
        adminToken,
        'patch',
        `/api/roles/${adminRoleId}`,
      )
        .send({ name: 'Đổi tên' })
        .expect(403);
      const remove = await authorized(
        adminToken,
        'delete',
        `/api/roles/${adminRoleId}`,
      ).expect(403);

      expect((edit.body as ErrorBody).errorCode).toBe(ErrorCode.E030);
      expect((remove.body as ErrorBody).errorCode).toBe(ErrorCode.E030);
    });
  });

  describe('privilege escalation', () => {
    let managerToken: string;

    beforeAll(async () => {
      const managerRole = await createRole([
        'roles:read',
        'roles:create',
        'roles:update',
      ]);
      managerToken = await createUserWithRole(managerRole.id);
    });

    it('stops a role manager without system:manage from creating a role that has it', async () => {
      const response = await authorized(managerToken, 'post', '/api/roles')
        .send({
          code: newRoleCode(),
          name: 'Leo thang',
          permissions: ['system:manage'],
        })
        .expect(403);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E034);
    });

    it('stops that manager from adding system:manage to an existing role', async () => {
      const role = await createRole(['roles:read']);

      const response = await authorized(
        managerToken,
        'patch',
        `/api/roles/${role.id}`,
      )
        .send({ permissions: ['roles:read', 'system:manage'] })
        .expect(403);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E034);
    });

    it('lets an admin holding system:manage grant it', async () => {
      await authorized(adminToken, 'post', '/api/roles')
        .send({
          code: newRoleCode(),
          name: 'Quản trị cấp cao',
          permissions: ['system:manage'],
        })
        .expect(204);
    });
  });

  describe('delete', () => {
    it('soft deletes an unused role so it disappears from the list and detail', async () => {
      const role = await createRole([]);

      await authorized(adminToken, 'delete', `/api/roles/${role.id}`).expect(
        204,
      );

      const listed = await authorized(
        adminToken,
        'get',
        `/api/roles?q=${role.code}`,
      ).expect(200);
      expect(listed.body).toEqual([]);
      const detail = await authorized(
        adminToken,
        'get',
        `/api/roles/${role.id}`,
      ).expect(404);
      expect((detail.body as ErrorBody).errorCode).toBe(ErrorCode.E027);
    });

    it('refuses to delete a role still assigned to a user with 409 E029', async () => {
      const role = await createRole([]);
      await createUserWithRole(role.id);

      const response = await authorized(
        adminToken,
        'delete',
        `/api/roles/${role.id}`,
      ).expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E029);
    });

    it('answers 404 E027 for an unknown role', async () => {
      const response = await authorized(
        adminToken,
        'delete',
        `/api/roles/${randomUUID()}`,
      ).expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E027);
    });
  });
});
