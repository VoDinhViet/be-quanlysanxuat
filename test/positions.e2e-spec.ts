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

type Position = {
  id: string;
  code: string;
  name: string;
  department: { id: string; name: string };
  employeeCount: number;
};
type Page<TRecord> = {
  data: TRecord[];
  pagination: { limit: number; totalRecords: number };
};
type ErrorBody = { errorCode?: string };

describe('Positions (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let departmentId: string;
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

  const createDepartment = async () => {
    const code = newCode('PD');
    const response = await authorized(adminToken, 'post', '/api/departments')
      .send({ code, name: `Phòng ${code}` })
      .expect(200);
    return (response.body as { id: string }).id;
  };

  const createPosition = async (
    positionDepartmentId: string,
    code = newCode('PS'),
  ) => {
    await authorized(adminToken, 'post', '/api/positions')
      .send({
        departmentId: positionDepartmentId,
        code,
        name: `Chức vụ ${code}`,
      })
      .expect(204);
    const found = await request(app.getHttpServer())
      .get(`/api/positions?q=${code}`)
      .expect(200);
    return (found.body as Page<Position>).data[0];
  };

  const createLimitedToken = async (permissions: string[]) => {
    const roleCode = newCode('PR');
    await authorized(adminToken, 'post', '/api/roles')
      .send({ code: roleCode, name: roleCode, permissions })
      .expect(204);
    const roles = await authorized(
      adminToken,
      'get',
      `/api/roles?q=${roleCode}`,
    );
    const [role] = roles.body as { id: string }[];
    const adminPositions = await request(app.getHttpServer()).get(
      `/api/positions?departmentId=${departmentId}&limit=1`,
    );
    const [adminPosition] = (adminPositions.body as Page<Position>).data;
    const username = roleCode.toLowerCase();
    await authorized(adminToken, 'post', '/api/users')
      .send({
        fullName: username,
        gender: 'OTHER',
        departmentId,
        positionId: adminPosition.id,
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
    const profile = await authorized(adminToken, 'get', '/api/users/me');
    departmentId = (profile.body as { departmentId: string }).departmentId;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('access control', () => {
    it('lets anyone read the list without a token', async () => {
      await request(app.getHttpServer()).get('/api/positions').expect(200);
    });

    it('rejects writes without a token', async () => {
      const positionId = randomUUID();
      const server = request(app.getHttpServer());

      await server.post('/api/positions').send({}).expect(401);
      await server.patch(`/api/positions/${positionId}`).send({}).expect(401);
      await server.delete(`/api/positions/${positionId}`).expect(401);
    });

    it('rejects writes from a user without the matching permission with 403', async () => {
      const readerToken = await createLimitedToken(['positions:read']);
      const positionId = randomUUID();

      await authorized(readerToken, 'post', '/api/positions')
        .send({ departmentId, code: 'X', name: 'X' })
        .expect(403);
      await authorized(readerToken, 'patch', `/api/positions/${positionId}`)
        .send({ name: 'X' })
        .expect(403);
      await authorized(
        readerToken,
        'delete',
        `/api/positions/${positionId}`,
      ).expect(403);
    });

    it('lets positions:create create but not update', async () => {
      const creatorToken = await createLimitedToken(['positions:create']);
      const code = newCode('PS');

      await authorized(creatorToken, 'post', '/api/positions')
        .send({ departmentId, code, name: 'Do người tạo lập' })
        .expect(204);
      const created = await request(app.getHttpServer())
        .get(`/api/positions?q=${code}`)
        .expect(200);
      const [position] = (created.body as Page<Position>).data;

      await authorized(creatorToken, 'patch', `/api/positions/${position.id}`)
        .send({ name: 'Sửa' })
        .expect(403);
    });
  });

  describe('create', () => {
    it('creates a position under a department and lists it with the department', async () => {
      const ownerDepartmentId = await createDepartment();
      const code = newCode('PS');

      await authorized(adminToken, 'post', '/api/positions')
        .send({
          departmentId: ownerDepartmentId,
          code,
          name: 'Chức vụ thử',
          description: 'Mô tả',
        })
        .expect(204);

      const listed = await request(app.getHttpServer())
        .get(`/api/positions?q=${code}`)
        .expect(200);
      expect((listed.body as Page<Position>).data).toHaveLength(1);
      expect((listed.body as Page<Position>).data[0]).toMatchObject({
        code,
        name: 'Chức vụ thử',
        employeeCount: 0,
      });
      expect((listed.body as Page<Position>).data[0].department.id).toBe(
        ownerDepartmentId,
      );
    });

    it('rejects an unknown department with 404 E014', async () => {
      const response = await authorized(adminToken, 'post', '/api/positions')
        .send({
          departmentId: randomUUID(),
          code: newCode('PS'),
          name: 'Không phòng',
        })
        .expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E014);
    });

    it('rejects a duplicate code with 409 E268', async () => {
      const existing = await createPosition(departmentId);

      const response = await authorized(adminToken, 'post', '/api/positions')
        .send({ departmentId, code: existing.code, name: 'Trùng mã' })
        .expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E268);
    });

    it('rejects missing, malformed or oversize fields with 422', async () => {
      await authorized(adminToken, 'post', '/api/positions')
        .send({ code: newCode('PS'), name: 'Thiếu phòng' })
        .expect(422);
      await authorized(adminToken, 'post', '/api/positions')
        .send({ departmentId: 'not-a-uuid', code: newCode('PS'), name: 'X' })
        .expect(422);
      await authorized(adminToken, 'post', '/api/positions')
        .send({ departmentId, name: 'Thiếu mã' })
        .expect(422);
      await authorized(adminToken, 'post', '/api/positions')
        .send({ departmentId, code: 'C'.repeat(51), name: 'Mã quá dài' })
        .expect(422);
    });
  });

  describe('list', () => {
    it('filters by department', async () => {
      const firstDepartmentId = await createDepartment();
      const secondDepartmentId = await createDepartment();
      const inFirst = await createPosition(firstDepartmentId);
      await createPosition(secondDepartmentId);

      const response = await request(app.getHttpServer())
        .get(`/api/positions?departmentId=${firstDepartmentId}`)
        .expect(200);

      expect(
        (response.body as Page<Position>).data.map((position) => position.id),
      ).toEqual([inFirst.id]);
    });

    it('searches by code and by name without accents', async () => {
      const code = newCode('PS');
      await authorized(adminToken, 'post', '/api/positions')
        .send({ departmentId, code, name: `Trưởng phòng ${codeSuffix}` })
        .expect(204);

      const byName = await request(app.getHttpServer())
        .get(`/api/positions?q=truong phong ${codeSuffix}`)
        .expect(200);

      expect(
        (byName.body as Page<Position>).data.map((position) => position.code),
      ).toEqual([code]);
    });

    it('counts the employees holding each position', async () => {
      const ownerDepartmentId = await createDepartment();
      const position = await createPosition(ownerDepartmentId);
      await authorized(adminToken, 'post', '/api/users')
        .send({
          fullName: `Giữ chức ${position.code}`,
          gender: 'OTHER',
          departmentId: ownerDepartmentId,
          positionId: position.id,
          hireDate: '2026-01-01',
        })
        .expect(204);

      const response = await request(app.getHttpServer())
        .get(`/api/positions?q=${position.code}`)
        .expect(200);

      expect((response.body as Page<Position>).data[0].employeeCount).toBe(1);
    });

    it('paginates and reports the total', async () => {
      await createPosition(departmentId);
      await createPosition(departmentId);

      const response = await request(app.getHttpServer())
        .get('/api/positions?limit=1&page=2')
        .expect(200);

      const page = response.body as Page<Position>;
      expect(page.data).toHaveLength(1);
      expect(page.pagination.limit).toBe(1);
      expect(page.pagination.totalRecords).toBeGreaterThanOrEqual(2);
    });
  });

  describe('update', () => {
    it('changes only the fields sent', async () => {
      const position = await createPosition(departmentId);

      await authorized(adminToken, 'patch', `/api/positions/${position.id}`)
        .send({ name: 'Tên mới' })
        .expect(204);

      const listed = await request(app.getHttpServer())
        .get(`/api/positions?q=${position.code}`)
        .expect(200);
      const [updated] = (listed.body as Page<Position>).data;
      expect(updated).toMatchObject({ code: position.code, name: 'Tên mới' });
      expect(updated.department.id).toBe(departmentId);
    });

    it('moves a position to another department', async () => {
      const position = await createPosition(departmentId);
      const targetDepartmentId = await createDepartment();

      await authorized(adminToken, 'patch', `/api/positions/${position.id}`)
        .send({ departmentId: targetDepartmentId })
        .expect(204);

      const listed = await request(app.getHttpServer())
        .get(`/api/positions?q=${position.code}`)
        .expect(200);
      expect((listed.body as Page<Position>).data[0].department.id).toBe(
        targetDepartmentId,
      );
    });

    it('rejects an unknown target department with 404 E014', async () => {
      const position = await createPosition(departmentId);

      const response = await authorized(
        adminToken,
        'patch',
        `/api/positions/${position.id}`,
      )
        .send({ departmentId: randomUUID() })
        .expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E014);
    });

    it('accepts its own code but rejects another position code with 409 E268', async () => {
      const position = await createPosition(departmentId);
      const other = await createPosition(departmentId);

      await authorized(adminToken, 'patch', `/api/positions/${position.id}`)
        .send({ code: position.code })
        .expect(204);
      const response = await authorized(
        adminToken,
        'patch',
        `/api/positions/${position.id}`,
      )
        .send({ code: other.code })
        .expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E268);
    });

    it('answers 404 E015 for an unknown position', async () => {
      const response = await authorized(
        adminToken,
        'patch',
        `/api/positions/${randomUUID()}`,
      )
        .send({ name: 'Không có' })
        .expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E015);
    });
  });

  describe('delete', () => {
    it('deletes an unused position', async () => {
      const position = await createPosition(departmentId);

      await authorized(
        adminToken,
        'delete',
        `/api/positions/${position.id}`,
      ).expect(204);

      const listed = await request(app.getHttpServer())
        .get(`/api/positions?q=${position.code}`)
        .expect(200);
      expect((listed.body as Page<Position>).data).toHaveLength(0);
    });

    it('refuses to delete a position held by an employee with 409 E269', async () => {
      const position = await createPosition(departmentId);
      await authorized(adminToken, 'post', '/api/users')
        .send({
          fullName: `Giữ chức ${position.code}`,
          gender: 'OTHER',
          departmentId,
          positionId: position.id,
          hireDate: '2026-01-01',
        })
        .expect(204);

      const response = await authorized(
        adminToken,
        'delete',
        `/api/positions/${position.id}`,
      ).expect(409);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E269);
    });

    it('answers 404 E015 for an unknown position', async () => {
      const response = await authorized(
        adminToken,
        'delete',
        `/api/positions/${randomUUID()}`,
      ).expect(404);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E015);
    });
  });
});
