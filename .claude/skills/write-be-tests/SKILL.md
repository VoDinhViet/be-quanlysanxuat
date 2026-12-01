---
name: write-be-tests
description: Viết unit test chuẩn NestJS cho một domain của BE QLSX (spec service với DRIZZLE giả, spec controller ghim quyền). Dùng khi được yêu cầu bổ sung hoặc rà soát test cho một domain hoặc một nhóm domain trong src/api.
---

# Viết test cho một domain BE

Quy tắc ngắn nằm ở `.claude/rules/testing.md`. Skill này là quy trình đầy đủ, mẫu file và các lỗi đã gặp. Kiểu viết là NestJS chuẩn theo module: spec nằm cạnh code trong `src/api/<domain>/`; mỗi file tự dựng `Test.createTestingModule`, không helper, không setup file, không config thêm, không DB. Dự án không có e2e (thư mục `test/` chỉ còn `jest-e2e.json`).

## Quy trình

1. **Đọc codemap.** Mở `docs/CODEMAPS/INDEX.md`, rồi codemap của nhóm (`identity-access`, `product-structure`, `sales`, `purchasing`, `inventory`, `production`, `quality`, `integration`). Lấy từ đó: route, quyền, luồng trạng thái, mã lỗi `E###`. Codemap là bản đồ, code là nguồn đúng: khi lệch thì tin code, và ghi lại chỗ lệch để báo.
2. **Đọc controller và service của domain.** Liệt kê từng route với `@Permissions`, DTO, và mọi `AppException` (mã lỗi + HTTP status). Mở `src/constants/error-code.constant.ts` cho tên mã.
3. **Lập bảng ca test trước khi viết** (xem "Ca bắt buộc"). Mỗi route ít nhất một ca đường vui và một ca lỗi.
4. **Viết spec theo module:** `<domain>.service.spec.ts` (quy tắc nghiệp vụ, mã lỗi, thứ tự kiểm tra, cái gì được ghi và không được ghi; `DRIZZLE` giả) và `<domain>.controller.spec.ts` (handler chuyển đúng tham số cho service; ghim `@Permissions` và `@Public` từng route). Service lớn (trên 800 dòng) tách nhiều file theo luồng: `<domain>.<luong>.service.spec.ts`. Hàm thuần (`*.query.ts`, `*.export.ts`, tính toán) test thẳng, không cần Nest.
5. **Chạy:** `pnpm test src/api/<domain> --forceExit`, `npx tsc --noEmit`, `npx eslint <file>` (không chạy `pnpm lint` vì nó `--fix` cả repo), `npx prettier --write <file>`.
6. **Review:** gọi `feature-dev:code-reviewer` (brief có đường dẫn file test, domain, rule) hỏi assert có đúng nghiệp vụ không, có ca nào assert rỗng. Tự áp những đề xuất hợp lý; không nhờ agent viết lại cả file.
7. **Báo cáo** theo mẫu cuối skill. Không commit nếu chưa được yêu cầu.

## Ca bắt buộc cho mỗi domain

| Nhóm | Kiểm gì |
| --- | --- |
| Đường vui | Tạo, đọc chi tiết, sửa, xoá hoặc đổi trạng thái; kiểm đối số ghi (`values`, `set`) |
| Luồng trạng thái | Từng chuyển hợp lệ theo codemap; từng chuyển bị từ chối (đúng status HTTP và `errorCode`) |
| Mã lỗi | Mỗi `ErrorCode` service ném ra: HTTP status và `errorCode` (và `details` nếu có) |
| Thứ tự kiểm tra | Khi một kiểm tra thất bại thì không có lệnh ghi nào chạy tiếp |
| Phân quyền | Controller spec ghim `@Permissions` / `@Public` từng handler |
| Tham số | Handler chuyển đúng `sub` (credential id) hoặc `userId` (users.id) cho service |
| Ràng buộc | Mã trùng 409, xoá khi còn chứng từ dùng 409, id không tồn tại 404 |
| Tác động chéo | Tồn kho sau nhập hoặc xuất, trạng thái SO sau giao, công nợ sau thanh toán: service phụ được gọi đúng tham số |
| Đồng thời | Update có điều kiện trạng thái không khớp dòng nào thì không ghi tiếp |

Domain chỉ-đọc (reports, traces, health) bỏ nhóm ghi, giữ phân quyền và dạng kết quả.

Phần nằm trong câu SQL (filter, phân trang, join, đếm, transaction thật) không test được bằng unit: ghi vào báo cáo mục "chưa test được", không cố mock.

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
- Service dùng `transaction`: giả `transaction` chạy callback với chính `mockDb` (hoặc một tx giả).
- Service dùng `JwtService`, cache, bcrypt: dùng `JwtModule.register` thật, cache giả bằng `Map`, `hashSync` thật (xem `auth.service.spec.ts`).
- Mock hàm trong module có export khác: `jest.mock(path, () => ({ ...jest.requireActual<object>(path), tenHam: jest.fn() }))`.
- Spec import service kéo theo `PdfRendererService`: `jest.mock('puppeteer', ...)` hoặc mock chính `PdfRendererService` (puppeteer chỉ có bản ESM). Mẫu: `src/api/purchase-orders/purchase-order-pdf.service.spec.ts`.
- Lint áp cho test: ép `mock.calls[n]` về `unknown[]` trước khi lấy `[0]`; không tham chiếu thẳng `Controller.prototype.method` mà dùng `it.each([...] as const)` với `prototype[handler]`.
- Tên `describe` theo domain, không theo mã ticket. Tên `it` nói hành vi. Tên biến theo `.claude/rules/naming.md` (`units`, `unit`, `supplierById`, không `data`, `res`, `r`). Chú thích theo `comments.md`, viết tiếng Việt, giải thích vì sao.

## Khi test phát hiện bug thật

- Không sửa `src/` trong đợt test.
- Đánh `it.todo('<hàm hoặc route> <kỳ vọng>')`, hoặc `it.skip` kèm một dòng chú thích `kỳ vọng ... thực tế ...` nếu đã viết xong ca.
- Trước khi kết luận là bug: đọc lại code, so với codemap. Phân biệt bug với test sai.
- Liệt kê trong báo cáo để người dùng quyết định sửa.

## Lỗi hay gặp

- **Jest không thoát:** thêm `--forceExit` khi chạy `pnpm test` tay.
- **`Cannot find module puppeteer` hoặc lỗi ESM:** spec kéo theo `PdfRendererService` mà chưa mock.
- **Lỗi vòng import `item.res.dto` ↔ `item-ref.res.dto`:** import `./dto/item-ref.res.dto` trước trong spec.
- **Mock một phần module làm mất export khác (ví dụ enum `DocumentType`):** dùng `...jest.requireActual<object>(path)`.
- **Dừng jest bị treo:** không dùng `pkill -f jest` (khớp luôn shell). Lấy pid bằng `ps -eo pid,args | grep "[j]est"` rồi `kill <pid>`.
- **JWT `sub` là credential id**, không phải `users.id`; `userId` trong payload mới là `users.id`. Assert đúng cái mà service nhận.
- **PATCH chỉ có phần con hoặc body rỗng:** `.set({})` rỗng ném 400 V004 ở vài module. Đó là bug đã biết, đánh `it.skip` chứ đừng ghim hành vi sai thành đúng.

## Mẫu báo cáo cuối mỗi đợt

```text
Đợt N: <nhóm> — <domain>

Test: X pass, Y fail, Z todo. Chạy: pnpm test src/api/<domain> --forceExit.
tsc, eslint: sạch / liệt kê.

Đã phủ: <domain> — <số route có controller spec>/<tổng route>; luồng trạng thái; <số> mã lỗi.
Bug phát hiện (không sửa):
- <hàm hoặc route>: kỳ vọng ..., thực tế ... (it.todo ở file:dòng)
Codemap lệch code: <chỗ lệch> (nếu có)
Chưa test được: <phần> — lý do (thường: cần DB thật)
Review: <phát hiện chính của code-reviewer và cách đã xử lý>
```
