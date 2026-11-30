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

type Department = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  positionCount: number;
  employeeCount: number;
};
type Page<TRecord> = {
  data: TRecord[];
  pagination: { limit: number; currentPage: number; totalRecords: number };
};
type ErrorBody = { errorCode?: string };

describe('Departments (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  const codeSuffix = Date.now().toString(36).toUpperCase();
  let counter = 0;

  const authorized = (
    token: string,
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);

  const newCode = (prefix: string) => `${prefix}${codeSuffix}${++counter}`;

  const createDepartment = async (
    fields: Partial<{
      code: string;
      name: string;
      description: string;
      isActive: boolean;
    }> = {},
  ) => {
    const code = fields.code ?? newCode('DP');
    const response = await authorized(adminToken, 'post', '/api/departments')
      .send({ name: `Phòng ${code}`, ...fields, code })
      .expect(200);
    return response.body as Department;
  };

  const createPosition = async (departmentId: string) => {
    const code = newCode('PS');
    await authorized(adminToken, 'post', '/api/positions')
      .send({ departmentId, code, name: `Chức vụ ${code}` })
      .expect(204);
    const found = await request(app.getHttpServer())
      .get(`/api/positions?q=${code}`)
      .expect(200);
    return (found.body as Page<{ id: string }>).data[0].id;
  };

  const createUserIn = async (departmentId: string, positionId: string) => {
    const username = newCode('dpu').toLowerCase();
    await authorized(adminToken, 'post', '/api/users')
      .send({
        fullName: `Nhân viên ${username}`,
        gender: 'OTHER',
        departmentId,
        positionId,
        hireDate: '2026-01-01',
      })
      .expect(204);
  };

  const createLimitedToken = async (permissions: string[]) => {
    const roleCode = newCode('DR');
    await authorized(adminToken, 'post', '/api/roles')
      .send({ code: roleCode, name: roleCode, permissions })
      .expect(204);
    const roles = await authorized(
      adminToken,
      'get',
      `/api/roles?q=${roleCode}`,
    );
    const [role] = roles.body as { id: string }[];
    const profile = await authorized(adminToken, 'get', '/api/users/me');
    const { departmentId } = profile.body as { departmentId: string };
    const positions = await request(app.getHttpServer()).get(
      `/api/positions?departmentId=${departmentId}&limit=1`,
    );
    const [position] = (positions.body as Page<{ id: string }>).data;
    const username = roleCode.toLowerCase();
    await authorized(adminToken, 'post', '/api/users')
      .send({
        fullName: username,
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
  });

  afterAll(async () => {
    await app.close();
  });

  describe('access control', () => {
    it('lets anyone read the list and detail without a token', async () => {
      const department = await createDepartment();

      await request(app.getHttpServer()).get('/api/departments').expect(200);
      await request(app.getHttpServer())
        .get(`/api/departments/${department.id}`)
        .expect(200);
    });

    it('rejects writes without a token', async () => {
      const departmentId = randomUUID();
      const server = request(app.getHttpServer());

      await server.post('/api/departments').send({}).expect(401);
      await server
        .patch(`/api/departments/${departmentId}`)
        .send({})
        .expect(401);
      await server.delete(`/api/departments/${departmentId}`).expect(401);
    });

    it('rejects writes from a user without the matching permission with 403', async () => {
      const readerToken = await createLimitedToken(['departments:read']);
      const departmentId = randomUUID();

      await authorized(readerToken, 'post', '/api/departments')
        .send({ code: 'X', name: 'X' })
        .expect(403);
      await authorized(readerToken, 'patch', `/api/departments/${departmentId}`)
        .send({ name: 'X' })
        .expect(403);
      await authorized(
        readerToken,
        'delete',
        `/api/departments/${departmentId}`,
      ).expect(403);
    });

    it('lets each permission unlock only its own write', async () => {
      const creatorToken = await createLimitedToken(['departments:create']);
      const created = await authorized(creatorToken, 'post', '/api/departments')
        .send({ code: newCode('DP'), name: 'Phòng do người tạo lập' })
        .expect(200);

      await authorized(
        creatorToken,
        'patch',
        `/api/departments/${(created.body as Department).id}`,
      )
        .send({ name: 'Sửa' })
        .expect(403);
    });
  });

  describe('create', () => {
    it('creates an active department and returns it', async () => {
      const code = newCode('DP');

      const response = await authorized(adminToken, 'post', '/api/departments')
        .send({ code, name: 'Phòng thử', description: 'Mô tả' })
        .expect(200);

      expect(response.body).toMatchObject({
        code,
        name: 'Phòng thử',
        isActive: true,
      });
    });

    it('can create an inactive department', async () => {
      const department = await createDepartment({ isActive: false });

      expect(department.isActive).toBe(false);
    });

    it('rejects a duplicate code with 409 E266', async () => {
      const existing = await createDepartment();

      const response = await authorized(adminToken, 'post', '/api/departments')
        .send({ code: existing.code, name: 'Trùng mã' })
        .expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E266);
    });

    it('rejects missing or oversize fields with 422', async () => {
      await authorized(adminToken, 'post', '/api/departments')
        .send({ name: 'Thiếu mã' })
        .expect(422);
      await authorized(adminToken, 'post', '/api/departments')
        .send({ code: newCode('DP') })
        .expect(422);
      await authorized(adminToken, 'post', '/api/departments')
        .send({ code: 'C'.repeat(51), name: 'Mã quá dài' })
        .expect(422);
    });
  });

  describe('read', () => {
    it('counts positions and employees on the detail', async () => {
      const department = await createDepartment();
      const positionId = await createPosition(department.id);
      await createPosition(department.id);
      await createUserIn(department.id, positionId);

      const detail = await request(app.getHttpServer())
        .get(`/api/departments/${department.id}`)
        .expect(200);

      expect(detail.body).toMatchObject({
        id: department.id,
        positionCount: 2,
        employeeCount: 1,
      });
    });

    it('answers 404 E014 for an unknown department', async () => {
      const response = await request(app.getHttpServer())
        .get(`/api/departments/${randomUUID()}`)
        .expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E014);
    });

    it('answers 400 for an id that is not a UUID', async () => {
      await request(app.getHttpServer())
        .get('/api/departments/not-a-uuid')
        .expect(400);
    });
  });

  describe('list', () => {
    it('searches by code and by name without accents', async () => {
      const department = await createDepartment({
        name: `Phòng Kỹ Thuật ${codeSuffix}`,
      });

      const byCode = await request(app.getHttpServer())
        .get(`/api/departments?q=${department.code}`)
        .expect(200);
      const byName = await request(app.getHttpServer())
        .get(`/api/departments?q=ky thuat ${codeSuffix}`)
        .expect(200);

      expect((byCode.body as Page<Department>).data.map((d) => d.id)).toEqual([
        department.id,
      ]);
      expect((byName.body as Page<Department>).data.map((d) => d.id)).toEqual([
        department.id,
      ]);
    });

    it('filters by active status', async () => {
      const inactive = await createDepartment({ isActive: false });

      const inactiveList = await request(app.getHttpServer())
        .get(`/api/departments?q=${inactive.code}&isActive=false`)
        .expect(200);
      const activeList = await request(app.getHttpServer())
        .get(`/api/departments?q=${inactive.code}&isActive=true`)
        .expect(200);

      expect((inactiveList.body as Page<Department>).data).toHaveLength(1);
      expect((activeList.body as Page<Department>).data).toHaveLength(0);
    });

    it('paginates with limit and page and reports the total', async () => {
      await createDepartment();
      await createDepartment();

      const firstPage = await request(app.getHttpServer())
        .get('/api/departments?limit=1&page=1')
        .expect(200);
      const secondPage = await request(app.getHttpServer())
        .get('/api/departments?limit=1&page=2')
        .expect(200);

      const first = firstPage.body as Page<Department>;
      const second = secondPage.body as Page<Department>;
      expect(first.data).toHaveLength(1);
      expect(first.pagination).toMatchObject({ limit: 1, currentPage: 1 });
      expect(first.pagination.totalRecords).toBeGreaterThanOrEqual(2);
      expect(second.data[0].id).not.toBe(first.data[0].id);
    });

    it('rejects a limit below 1 with 422', async () => {
      await request(app.getHttpServer())
        .get('/api/departments?limit=0')
        .expect(422);
    });
  });

  describe('update', () => {
    it('changes only the fields sent', async () => {
      const department = await createDepartment();

      const response = await authorized(
        adminToken,
        'patch',
        `/api/departments/${department.id}`,
      )
        .send({ name: 'Tên mới', isActive: false })
        .expect(200);

      expect(response.body).toMatchObject({
        id: department.id,
        code: department.code,
        name: 'Tên mới',
        isActive: false,
      });
    });

    it('accepts its own code but rejects another department code with 409 E266', async () => {
      const department = await createDepartment();
      const other = await createDepartment();

      await authorized(adminToken, 'patch', `/api/departments/${department.id}`)
        .send({ code: department.code })
        .expect(200);
      const response = await authorized(
        adminToken,
        'patch',
        `/api/departments/${department.id}`,
      )
        .send({ code: other.code })
        .expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E266);
    });

    it('answers 404 E014 for an unknown department', async () => {
      const response = await authorized(
        adminToken,
        'patch',
        `/api/departments/${randomUUID()}`,
      )
        .send({ name: 'Không có' })
        .expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E014);
    });
  });

  describe('delete', () => {
    it('deletes an empty department', async () => {
      const department = await createDepartment();

      await authorized(
        adminToken,
        'delete',
        `/api/departments/${department.id}`,
      ).expect(204);

      const response = await request(app.getHttpServer())
        .get(`/api/departments/${department.id}`)
        .expect(404);
      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E014);
    });

    it('refuses to delete a department that still has a position with 409 E267', async () => {
      const department = await createDepartment();
      await createPosition(department.id);

      const response = await authorized(
        adminToken,
        'delete',
        `/api/departments/${department.id}`,
      ).expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E267);
    });

    it('answers 404 E014 for an unknown department', async () => {
      const response = await authorized(
        adminToken,
        'delete',
        `/api/departments/${randomUUID()}`,
      ).expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E014);
    });
  });
});
