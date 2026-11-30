---
name: write-be-tests
description: Viết test nghiệp vụ chuẩn NestJS cho một domain của BE QLSX (e2e supertest trên DB qlsx_test, unit cho logic thuần). Dùng khi được yêu cầu bổ sung hoặc rà soát test cho một domain hoặc một nhóm domain trong src/api.
---

# Viết test cho một domain BE

Quy tắc ngắn nằm ở `.claude/rules/testing.md`. Skill này là quy trình đầy đủ, mẫu file và các lỗi đã gặp. Kiểu viết là NestJS chuẩn theo module: spec nằm cạnh code trong `src/api/<domain>/`, e2e trong `test/`; mỗi file tự dựng `Test.createTestingModule`, không helper, không setup file, không config thêm.

## Quy trình

1. **Đọc codemap.** Mở `docs/CODEMAPS/INDEX.md`, rồi codemap của nhóm (`identity-access`, `product-structure`, `sales`, `purchasing`, `inventory`, `production`, `quality`, `integration`). Lấy từ đó: route, quyền, luồng trạng thái, mã lỗi `E###`. Codemap là bản đồ, code là nguồn đúng: khi lệch thì tin code, và ghi lại chỗ lệch để báo.
2. **Đọc controller và service của domain.** Liệt kê từng route với `@Permissions`, DTO, và mọi `AppException` (mã lỗi + HTTP status). Mở `src/constants/error-code.constant.ts` cho tên mã.
3. **Lập bảng ca test trước khi viết** (xem "Ca bắt buộc"). Mỗi route ít nhất một ca đường vui và một ca lỗi.
4. **Viết spec theo module:** `src/api/<domain>/<domain>.service.spec.ts` (quy tắc nghiệp vụ, mã lỗi, thứ tự kiểm tra, cái gì được ghi và không được ghi; `DRIZZLE` giả) và `<domain>.controller.spec.ts` (handler chuyển đúng tham số cho service; ghim `@Permissions` và `@Public` từng route). Mẫu ở mục "Mẫu spec theo module".
5. **Viết `test/<domain>.e2e-spec.ts`** chỉ cho luồng cần DB thật: filter, phân trang, join và đếm, transaction, tác động chéo domain, đăng nhập thật, 401/403 qua guard thật. Domain lớn (service trên 800 dòng) tách thành nhiều file `test/<domain>-<luong>.e2e-spec.ts`. Không mock SQL để test câu query list.
6. **Chạy:** `pnpm test:e2e test/<domain>`, `npx jest <spec>`, `npx tsc --noEmit`, `pnpm lint`. DB test chưa có hoặc có migration mới thì `pnpm test:db:prepare` trước.
7. **Chạy lần hai** liền sau lần một để chắc test không phụ thuộc dữ liệu lần trước.
8. **Review:** gọi `feature-dev:code-reviewer` (brief có đường dẫn file test, domain, rule) hỏi assert có đúng nghiệp vụ không, có ca nào assert rỗng. Gọi thêm một agent chỉ đọc đề xuất đơn giản hoá. Tự áp những đề xuất hợp lý; không nhờ agent viết lại cả file.
9. **Báo cáo** theo mẫu cuối skill. Không commit nếu chưa được yêu cầu.

## Ca bắt buộc cho mỗi domain

| Nhóm | Kiểm gì |
| --- | --- |
| Đường vui | Tạo, đọc chi tiết, sửa, xoá hoặc đổi trạng thái; đọc lại để chắc dữ liệu đã đổi |
| Luồng trạng thái | Từng chuyển hợp lệ theo codemap; từng chuyển bị từ chối (đúng status HTTP và `errorCode`) |
| Mã lỗi | Mỗi `ErrorCode` service ném ra: HTTP status và `errorCode` (và `details` nếu có) |
| Xác thực | 401 khi không có token hoặc token sai |
| Phân quyền | 403 khi user thiếu đúng mã `@Permissions` của route; 200 khi có |
| DTO | 422 khi thiếu trường bắt buộc, sai kiểu, sai enum, quá `maxLength`; trường lạ bị bỏ (`whitelist`) |
| Route list | `limit`, `page`, `q`, `order`, từng filter; `pagination.totalRecords` khớp số bản ghi |
| Ràng buộc | Mã trùng 409, xoá khi còn chứng từ dùng 409, id không tồn tại 404 |
| Tác động chéo | Tồn kho sau nhập hoặc xuất, trạng thái SO sau giao, công nợ sau thanh toán, ghi `activity`/log nếu có |
| Đồng thời | Hai request cùng lúc lên một chứng từ chỉ một cái thành công, khi service có khoá hoặc transaction |

Domain chỉ-đọc (reports, traces, health) bỏ nhóm ghi, giữ xác thực, phân quyền, filter và dạng body.

## Mẫu spec theo module

Dựa trên `src/api/roles/roles.service.spec.ts` và `roles.controller.spec.ts`.

```ts
const moduleRef = await Test.createTestingModule({
  providers: [
    RolesService,
    { provide: DRIZZLE, useValue: mockDb },
    { provide: PermissionsService, useValue: permissionsService },
  ],
}).compile();
service = moduleRef.get(RolesService);

// Ghim quyền của route: đổi @Permissions là test đỏ.
it.each([['createRole', ['roles:create']]] as const)('guards %s with %j', (handler, permissions) => {
  expect(Reflect.getMetadata(PERMISSIONS_KEY, RolesController.prototype[handler])).toEqual(permissions);
});
```

- `mockDb`: `query.<bảng>.findFirst` là `jest.fn()`; `insert`, `update`, `delete` trả chuỗi `values`, `set`, `where` giả để bắt đối số ghi; chuỗi `select` dùng `chainableMock` (`src/test-utils/chainable-mock.ts`).
- Gọi tuần tự nhiều lần `findFirst`: `mockResolvedValueOnce(...)` theo đúng thứ tự service gọi.
- Service dùng `JwtService`, cache, bcrypt: dùng `JwtModule.register` thật, cache giả bằng `Map`, `hashSync` thật (xem `auth.service.spec.ts`).
- Mock hàm trong module có export khác: `jest.mock(path, () => ({ ...jest.requireActual<object>(path), tenHam: jest.fn() }))`.
- Lint áp cho test: ép `mock.calls[n]` về `unknown[]` trước khi lấy `[0]`; không tham chiếu thẳng `Controller.prototype.method` mà dùng `it.each([...] as const)` với `prototype[handler]`.

## Mẫu file e2e

Dựa trên `test/app.e2e-spec.ts` và `test/items-delete-blocking.e2e-spec.ts`.

```ts
import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { ErrorCode } from '../src/constants/error-code.constant';
import { AppModule } from './../src/app.module';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

describe('Units (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;
  const codeSuffix = Date.now().toString(36).toUpperCase();

  const authorized = (method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${accessToken}`);

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
      }),
    );
    await app.init();

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: '123456' })
      .expect(200);
    accessToken = (login.body as { accessToken: string }).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects a request without a token', () =>
    request(app.getHttpServer()).get('/api/units').expect(401));

  it('rejects a duplicate code with 409', async () => {
    const body = { code: `DV${codeSuffix}`, name: 'Đơn vị thử' };
    await authorized('post', '/api/units').send(body).expect(204);

    const response = await authorized('post', '/api/units').send(body).expect(409);

    expect(response.body).toMatchObject({ errorCode: ErrorCode.E241 });
  });
});
```

Ghi chú về mẫu:

- Pipe giống `src/main.ts`. Cần thêm `GlobalExceptionFilter` và `exceptionFactory` (như `test/batch1-concurrency.e2e-spec.ts`) khi test đọc `errorCode` hoặc `details` của lỗi 422; `test/app.e2e-spec.ts` không cần.
- `describe` đặt tên theo domain, không theo mã ticket. Tên `it` nói hành vi.
- Tên biến theo `.claude/rules/naming.md` (`units`, `unit`, `supplierById`, không `data`, `res`, `r`). Chú thích theo `comments.md`, viết tiếng Việt, giải thích vì sao.

## Hình dạng response cần nhớ

- **Tạo** (`POST`) và **xoá** thường trả `204` không có body; route trả DTO qua `@ApiAuth` mặc định `200` chứ không phải `201` (ví dụ `POST /api/departments`, trả `200`). Xem controller trước khi `expect`.
- **DTO trả về có chủ ý thiếu trường:** `DepartmentResDto` không có `description`, `PositionResDto` chỉ có `department` lồng nhau, không có `departmentId` phẳng. Đọc `*.res.dto.ts` trước khi assert. Muốn id thì đọc lại bằng route list với `q=<mã vừa tạo>` rồi lấy phần tử đầu. Có route tạo trả `201` kèm body (ví dụ `POST /api/orders`): xem controller.
- **List phân trang:** `{ data: [...], pagination: { limit, currentPage, totalRecords, totalPages, nextPage?, previousPage? } }`. Query: `limit`, `page`, `q`, `order=ASC|DESC`. Một số list không phân trang và trả mảng (ví dụ `GET /api/units`, `GET /api/roles`): xem controller.
- **Lỗi nghiệp vụ** (`AppException`): `{ statusCode, error, errorCode, message, details?, timestamp }`. So `errorCode` với `ErrorCode.E###`, không so chuỗi dịch.
- **Lỗi DTO:** `422`, `message: 'Validation failed'`, `details: [{ property, code: 'invalid', message }]`.
- **401** thiếu hoặc sai token. **403** thiếu quyền: `PermissionsGuard` chạy sau `JwtAuthGuard`. Quyền `system:manage` của `admin` vượt mọi mã.

## Ca 403: tạo user chỉ có một quyền (viết inline trong file)

Admin tạo role và user, rồi đăng nhập user đó. `POST /api/roles` và `POST /api/users` đều trả `204`.

```ts
const roleCode = `TEST${codeSuffix}`;
await authorized('post', '/api/roles')
  .send({ code: roleCode, name: roleCode, permissions: ['roles:read'] })
  .expect(204);
const roles = await authorized('get', `/api/roles?q=${roleCode}`).expect(200);
const [role] = roles.body as { id: string }[];

const profile = await authorized('get', '/api/users/me').expect(200);
const { departmentId } = profile.body as { departmentId: string };
const positions = await request(app.getHttpServer())
  .get(`/api/positions?departmentId=${departmentId}&limit=1`)
  .expect(200);
const [position] = (positions.body as { data: { id: string }[] }).data;

await authorized('post', '/api/users')
  .send({
    fullName: `Test ${codeSuffix}`,
    gender: 'OTHER',
    departmentId,
    positionId: position.id,
    hireDate: '2026-01-01',
    credential: {
      username: `test${codeSuffix.toLowerCase()}`,
      email: `test${codeSuffix.toLowerCase()}@example.com`,
      password: '123456',
      roleId: role.id,
    },
  })
  .expect(204);

const login = await request(app.getHttpServer())
  .post('/api/auth/login')
  .send({ identifier: `test${codeSuffix.toLowerCase()}`, password: '123456' })
  .expect(200);
const readerToken = (login.body as { accessToken: string }).accessToken;

// Có `roles:read` thì đọc được, thiếu `roles:create` thì tạo bị 403.
await request(app.getHttpServer())
  .get('/api/roles')
  .set('Authorization', `Bearer ${readerToken}`)
  .expect(200);
await request(app.getHttpServer())
  .post('/api/roles')
  .set('Authorization', `Bearer ${readerToken}`)
  .send({ code: 'NOPE', name: 'Nope', permissions: [] })
  .expect(403);
```

Mã quyền hợp lệ nằm trong `PERMISSION_CODES` (`src/constants/permission.constant.ts`); xem `@Permissions(...)` trên controller để biết route nào đòi mã nào (ví dụ `POST /api/units` đòi `items:create`). Tạo role một lần trong `beforeAll` rồi dùng lại cho cả file, không tạo trong từng `it`.

## Quy ước dữ liệu và độc lập

- Dữ liệu tự tạo trong file, mã có hậu tố `Date.now()` (`DEMO-...` hoặc `TEST...`) để chạy lại không đụng bản ghi cũ. File không phụ thuộc file khác hay thứ tự chạy.
- Dùng master data sẵn có của `qlsx_test` (đơn vị, khách, nhà cung cấp, vật tư) khi chỉ cần tham chiếu; tạo mới khi test thay đổi hoặc xoá nó.
- Dọn dữ liệu mình tạo khi route xoá có sẵn và việc đó là một phần của ca test. Không viết SQL ghi vào DB để dọn; rác DEMO được xoá khi dựng lại bằng `pnpm test:db:prepare`.
- Không gọi dịch vụ ngoài thật (AI, email). Puppeteer đã mock trong từng file.

## Khi test phát hiện bug thật

- Không sửa `src/` trong đợt test.
- Đánh `it.todo('<route> <kỳ vọng>')`, hoặc `it.skip` kèm một dòng chú thích `kỳ vọng ... thực tế ...` nếu đã viết xong ca.
- Trước khi kết luận là bug: đọc lại code, chạy lại với dữ liệu sạch, so với codemap. Phân biệt bug với test sai.
- Liệt kê trong báo cáo để người dùng quyết định sửa.

## Lỗi hay gặp

- **Jest không thoát:** Redis còn giữ kết nối. `pnpm test:e2e` đã có `--forceExit`; khi chạy `npx jest` tay thì thêm `--forceExit`.
- **`Cannot find module puppeteer` hoặc lỗi ESM:** thiếu `jest.mock('puppeteer', ...)` ở đầu file.
- **Dùng nhầm DB:** chỉ `NODE_ENV=test` mới nạp `.env.test`. Chạy `npx jest --config ./test/jest-e2e.json` mà không đặt `NODE_ENV=test` sẽ trỏ vào `qlsx`. Luôn dùng `pnpm test:e2e`.
- **Dừng jest bị treo:** không dùng `pkill -f jest` (khớp luôn shell). Lấy pid bằng `ps -eo pid,args | grep "[j]est"` rồi `kill <pid>`.
- **Test lệch sau migration mới:** chạy `pnpm test:db:prepare`.
- **Chạy lần hai fail ở file cũ `orders-export-by-filter`:** đơn mới tích tụ vượt `limit: 50`; dựng lại DB test bằng `pnpm test:db:prepare`.
- **403 mà tưởng 401:** token hết hạn sau 15 phút; file test dài lấy token trong `beforeAll`, không giữ quá lâu.
- **Giới hạn tài khoản:** chỉ `admin`/`123456` chắc chắn đăng nhập được; user khác tự tạo trong file như mục trên.
- **Đừng chạy `pnpm db:check-drift` hay `db:migrate` cho `.env.development`/`.env.production`.** Chỉ `NODE_ENV=test` cho DB test.

## Mẫu báo cáo cuối mỗi đợt

```text
Đợt N: <nhóm> — <domain>

Test: X pass, Y fail, Z todo (e2e: a file, unit: b file). Chạy hai lần liền đều xanh.
tsc, lint: sạch / liệt kê.

Đã phủ: <domain> — <số route phủ>/<tổng route>; luồng trạng thái; <số> mã lỗi; 401/403/422; filter.
Bug phát hiện (không sửa):
- <METHOD path>: kỳ vọng ..., thực tế ... (it.todo ở file:dòng)
Codemap lệch code: <chỗ lệch> (nếu có)
Chưa test được: <phần> — lý do
Review: <phát hiện chính của code-reviewer và cách đã xử lý>
```
