import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { hash } from 'bcryptjs';
import { plainToInstance } from 'class-transformer';
import {
  and,
  count,
  desc,
  eq,
  getTableColumns,
  ilike,
  isNull,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { buildXlsxBuffer, XLSX_MIME } from '../../common/utils/excel.js';
import { hasFields } from '../../common/utils/object.js';
import { getFileTimestamp } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  type PermissionCode,
  SUPER_PERMISSION,
} from '../../constants/permission.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  credentials,
  departments,
  files,
  operationAssignments,
  positions,
  roles,
  users,
  UserStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { AuthService } from '../auth/auth.service.js';
import { PermissionsService } from '../auth/permissions.service.js';
import { FilesService } from '../files/files.service.js';
import type { AssignRoleReq } from './schemas/assign-role.req.schema.js';
import type { CreateCredentialReq } from './schemas/create-credential.req.schema.js';
import type { CreateUserReq } from './schemas/create-user.req.schema.js';
import { CurrentPermissionsResDto } from './dto/current-permissions.res.dto.js';
import { CurrentUserResDto } from './dto/current-user.res.dto.js';
import type { ExportUsersReq } from './schemas/export-users.req.schema.js';
import type { GetUsersReq } from './schemas/get-users.req.schema.js';
import { PageUserResDto } from './dto/page-user.res.dto.js';
import type { GetUserOptionsReq } from './schemas/get-user-options.req.schema.js';
import type { UpdateCredentialReq } from './schemas/update-credential.req.schema.js';
import type { UpdateUserReq } from './schemas/update-user.req.schema.js';
import { UserRefResDto } from './dto/user-ref.res.dto.js';
import { UserResDto } from './dto/user.res.dto.js';
import { USER_EXPORT_COLUMNS } from './users.export.js';
import { containsPattern, unaccentILike } from '../../common/utils/search.js';

@Injectable()
export class UsersService {
  private static readonly PASSWORD_SALT_ROUNDS = 10;
  private static readonly MAX_EXPORT_ROWS = 10_000;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly authService: AuthService,
    private readonly permissionsService: PermissionsService,
    private readonly filesService: FilesService,
  ) {}

  async getUsers(
    query: GetUsersReq,
  ): Promise<OffsetPaginatedDto<PageUserResDto>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    // `credentials.isProtected` (hiện chỉ tài khoản admin) ẩn khỏi danh sách — cờ riêng trên
    // credential, không suy từ role, nên đổi role của tài khoản không tự ý làm nó hiện/ẩn lại.
    // `isNull` bắt buộc vì `LEFT JOIN credentials` để NULL khi user chưa có credential nào.
    const baseFilter = and(
      isNull(users.deletedAt),
      keyword
        ? or(
            unaccentILike(users.fullName, keyword),
            ilike(users.code, keyword),
            ilike(credentials.email, keyword),
            ilike(users.phoneNumber, keyword),
          )
        : undefined,
      query.status ? eq(users.status, query.status) : undefined,
      query.departmentId
        ? eq(users.departmentId, query.departmentId)
        : undefined,
      query.positionId ? eq(users.positionId, query.positionId) : undefined,
      query.excludeOperationId
        ? notInArray(
            users.id,
            this.db
              .select({ userId: operationAssignments.userId })
              .from(operationAssignments)
              .where(
                eq(operationAssignments.operationId, query.excludeOperationId),
              ),
          )
        : undefined,
      or(isNull(credentials.isProtected), eq(credentials.isProtected, false)),
    );
    const orderBy = desc(users.createdAt);

    const [entities, [{ total }]] = await Promise.all([
      this.db
        .select({
          ...getTableColumns(users),
          department: getTableColumns(departments),
          position: getTableColumns(positions),
          avatarFile: getTableColumns(files),
          email: credentials.email,
          role: getTableColumns(roles),
        })
        .from(users)
        .innerJoin(departments, eq(departments.id, users.departmentId))
        .innerJoin(positions, eq(positions.id, users.positionId))
        .leftJoin(files, eq(files.id, users.avatarFileId))
        .leftJoin(credentials, eq(credentials.userId, users.id))
        .leftJoin(roles, eq(roles.id, credentials.roleId))
        .where(baseFilter)
        .orderBy(orderBy)
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db
        .select({ total: count() })
        .from(users)
        .leftJoin(credentials, eq(credentials.userId, users.id))
        .where(baseFilter),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(PageUserResDto, entities, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, query),
    );
  }

  /** Cắt im lặng ở `MAX_EXPORT_ROWS`, không báo lỗi khi vượt trần. Giữ nguyên 2 điều kiện ẩn dòng
   * của `getUsers` (soft delete + `credentials.isProtected`) — export không được là đường vòng
   * nhìn thấy tài khoản bị ẩn. Bộ lọc vẫn tách riêng: hai route độc lập, sửa route nào chỉ route
   * đó đổi. */
  async exportUsers(query: ExportUsersReq): Promise<StreamableFile> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const where = and(
      isNull(users.deletedAt),
      keyword
        ? or(
            unaccentILike(users.fullName, keyword),
            ilike(users.code, keyword),
            ilike(credentials.email, keyword),
            ilike(users.phoneNumber, keyword),
          )
        : undefined,
      query.status ? eq(users.status, query.status) : undefined,
      query.departmentId
        ? eq(users.departmentId, query.departmentId)
        : undefined,
      query.positionId ? eq(users.positionId, query.positionId) : undefined,
      or(isNull(credentials.isProtected), eq(credentials.isProtected, false)),
    );

    const exportedUsers = await this.db
      .select({
        code: users.code,
        fullName: users.fullName,
        gender: users.gender,
        dateOfBirth: users.dateOfBirth,
        idNumber: users.idNumber,
        phoneNumber: users.phoneNumber,
        email: credentials.email,
        address: users.address,
        departmentName: departments.name,
        positionName: positions.name,
        roleName: roles.name,
        hireDate: users.hireDate,
        status: users.status,
        note: users.note,
      })
      .from(users)
      .innerJoin(departments, eq(departments.id, users.departmentId))
      .innerJoin(positions, eq(positions.id, users.positionId))
      .leftJoin(credentials, eq(credentials.userId, users.id))
      .leftJoin(roles, eq(roles.id, credentials.roleId))
      .where(where)
      .orderBy(desc(users.createdAt))
      .limit(UsersService.MAX_EXPORT_ROWS);

    const buffer = await buildXlsxBuffer(
      'Nhân sự',
      USER_EXPORT_COLUMNS,
      exportedUsers,
    );
    const fileName = `nhan-su-${getFileTimestamp()}.xlsx`;

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  // Không đòi permission quản lý nhân sự: để các màn khác (vd. "Người phụ trách" trên PO) chọn
  // được đồng nghiệp đang làm việc. `q` tìm theo code hoặc fullName (không phân biệt dấu).
  async getUserOptions(query: GetUserOptionsReq): Promise<UserRefResDto[]> {
    const keyword = query.q ? containsPattern(query.q) : undefined;

    const entities = await this.db.query.users.findMany({
      where: {
        status: UserStatus.WORKING,
        RAW: (table) =>
          keyword
            ? (or(
                unaccentILike(table.fullName, keyword),
                ilike(table.code, keyword),
              ) ?? EmptyFilter)
            : EmptyFilter,
      },
      orderBy: { fullName: 'asc' },
      limit: 100,
    });

    return plainToInstance(UserRefResDto, entities, {
      excludeExtraneousValues: true,
    });
  }

  async getCurrentUser(credentialId: string): Promise<CurrentUserResDto> {
    // `fullName` sống ở `users` (bắt buộc gắn kèm — `innerJoin`), `role` ở `roles`, `avatar` ở
    // `files` (qua `users.avatarFileId`) — chỉ `role`/`avatarFile` còn có thể vắng mặt (left join).
    const [currentUser] = await this.db
      .select({
        id: credentials.id,
        userId: users.id,
        username: credentials.username,
        email: credentials.email,
        fullName: users.fullName,
        departmentId: users.departmentId,
        avatarFile: getTableColumns(files),
        role: getTableColumns(roles),
        createdAt: credentials.createdAt,
        updatedAt: credentials.updatedAt,
      })
      .from(credentials)
      .innerJoin(users, eq(users.id, credentials.userId))
      .leftJoin(roles, eq(roles.id, credentials.roleId))
      .leftJoin(files, eq(files.id, users.avatarFileId))
      .where(eq(credentials.id, credentialId))
      .limit(1);

    if (!currentUser) {
      throw new AppException(ErrorCode.E002, HttpStatus.NOT_FOUND);
    }

    return plainToInstance(CurrentUserResDto, currentUser, {
      excludeExtraneousValues: true,
    });
  }

  /** Split out from `getCurrentUser` — no `credentials`/`users`/`files` join, just the effective
   * permission set, for callers (the sidebar, route guards) that don't need the rest of the
   * profile. */
  async getCurrentPermissions(
    credentialId: string,
  ): Promise<CurrentPermissionsResDto> {
    const permissions =
      await this.permissionsService.getPermissionCodes(credentialId);

    return plainToInstance(
      CurrentPermissionsResDto,
      { permissions },
      { excludeExtraneousValues: true },
    );
  }

  /** Ghi `users` trước rồi `credentials` (có `userId` NOT NULL) trong cùng transaction; một user
   * không có credential là hợp lệ. Mọi kiểm tra read-only (phòng ban/chức vụ, trùng, quyền gán
   * role) chạy trước khi mở transaction. */
  async createUser(
    body: CreateUserReq,
    actorCredentialId: string,
    actorUserId: string,
  ): Promise<void> {
    // `credential` is a nested object, not a column on `users` — peel it off so the spread below
    // only carries real columns.
    const { credential, ...userFields } = body;

    await Promise.all([
      this.ensureDepartmentExists(body.departmentId),
      this.ensurePositionInDepartment(body.positionId, body.departmentId),
    ]);

    if (body.idNumber) {
      await this.validateIdNumberUniqueness(body.idNumber);
    }
    if (body.avatarFileId) {
      await this.filesService.linkFiles([body.avatarFileId]);
    }
    if (credential?.roleId) {
      await this.resolveRoleForAssignment(credential.roleId, actorCredentialId);
    }
    if (credential) {
      // Tuần tự, không Promise.all — trùng cả hai cùng lúc thì thứ tự báo lỗi phải xác định
      // (username trước), không phụ thuộc query nào chạy xong trước.
      await this.validateCredentialUsernameUniqueness(credential.username);
      await this.validateCredentialEmailUniqueness(credential.email);
    }

    await this.db.transaction(async (tx) => {
      const code = await generateDocumentCode(tx, DocumentType.USER);
      const [user] = await tx
        .insert(users)
        .values({
          ...userFields,
          code,
          status: body.status ?? UserStatus.WORKING,
          createdBy: actorUserId,
        })
        .returning({ id: users.id });

      if (credential) {
        await this.createCredential(tx, credential, user.id);
      }
    });
  }

  async updateUser(
    userId: string,
    body: UpdateUserReq,
    actorCredentialId: string,
  ): Promise<void> {
    const existing = await this.ensureUserExists(userId);

    // Re-validate the (department, position) pair whenever either side changes — including when
    // only one of the two is sent, against the other's *effective* value (the new one if sent,
    // else the user's current one). A department-only change without a matching new position
    // will always mismatch (E064) by design, since a position belongs to exactly one department.
    // Both are required UUIDs on the DTO, so a truthy check is equivalent to `!== undefined` here.
    if (body.departmentId || body.positionId) {
      if (body.departmentId) {
        await this.ensureDepartmentExists(body.departmentId);
      }
      await this.ensurePositionInDepartment(
        body.positionId ?? existing.positionId,
        body.departmentId ?? existing.departmentId,
      );
    }
    if (body.idNumber) {
      await this.validateIdNumberUniqueness(body.idNumber, userId);
    }
    if (body.avatarFileId) {
      await this.filesService.linkFiles([body.avatarFileId]);
    }

    // `credential` không có cột trên `users` — peel ra khỏi spread trước khi ghi hồ sơ. Không
    // gửi `credential` thì không đụng bảng `credentials` chút nào, nên user chưa có tài khoản
    // đăng nhập vẫn sửa được hồ sơ.
    const { credential, ...userFields } = body;

    const isResigning = body.status === UserStatus.RESIGNED;
    const linkedCredential =
      credential || isResigning
        ? await this.db.query.credentials.findFirst({
            where: { userId },
            columns: { id: true },
          })
        : null;

    if (credential) {
      await this.ensureCredentialChangeAllowed(
        credential,
        linkedCredential?.id,
        actorCredentialId,
      );
    }

    // Băm trước khi mở transaction để bcrypt không giữ khoá dòng `users` và connection.
    const newPasswordHash =
      linkedCredential && credential?.password
        ? await hash(credential.password, UsersService.PASSWORD_SALT_ROUNDS)
        : null;

    // Hồ sơ và credential ghi cùng một transaction: lỗi ở credential thì hồ sơ không bị sửa dở.
    await this.db.transaction(async (tx) => {
      // `updated_at` do `$onUpdate` của chính cột bump, không set tay.
      if (hasFields(userFields)) {
        await tx.update(users).set(userFields).where(eq(users.id, userId));
      }

      if (!credential) {
        return;
      }

      if (linkedCredential) {
        await tx
          .update(credentials)
          .set({
            username: credential.username,
            email: credential.email,
            roleId: credential.roleId,
            credentialEnabled: credential.credentialEnabled ?? undefined,
            ...(newPasswordHash ? { password: newPasswordHash } : {}),
          })
          .where(eq(credentials.id, linkedCredential.id));

        return;
      }

      // Nhánh này chỉ chạy khi `linkedCredential` là null — mật khẩu đã được đảm bảo tồn tại ở
      // kiểm tra E207 phía trên; destructure lại ở đây chỉ để TS thu hẹp kiểu `string | undefined`
      // về `string` mà không cần `!`.
      const { password, ...credentialFields } = credential;
      if (!password) {
        throw new AppException(ErrorCode.E207, HttpStatus.BAD_REQUEST);
      }
      await this.createCredential(
        tx,
        { ...credentialFields, password },
        userId,
      );
    });

    // Thu hồi sau khi commit để rollback không khóa phiên của một credential vẫn đang bật. Nhân sự
    // nghỉ việc cũng mất access token đang giữ ngay, không chờ hết hạn. Đổi mật khẩu cũng thu hồi:
    // mật khẩu cũ có thể đã lộ, phiên của người giữ nó không được sống tiếp.
    const mustRevokeSessions =
      credential?.credentialEnabled === false ||
      isResigning ||
      newPasswordHash !== null;

    if (linkedCredential && mustRevokeSessions) {
      await this.authService.revokeCredentialSessions(linkedCredential.id);
    }
  }

  /**
   * Kiểm tra mọi điều kiện trước khi cấp hoặc sửa tài khoản đăng nhập của một user.
   *
   * Rules:
   * - Chưa có credential thì đây là cấp mới: mật khẩu bắt buộc (E207). Sửa credential sẵn có thì
   *   bỏ trống mật khẩu là giữ mật khẩu cũ.
   * - Username kiểm trước email, tuần tự, để thứ tự báo lỗi xác định khi trùng cả hai.
   */
  private async ensureCredentialChangeAllowed(
    credential: UpdateCredentialReq,
    linkedCredentialId: string | undefined,
    actorCredentialId: string,
  ): Promise<void> {
    if (!linkedCredentialId && !credential.password) {
      throw new AppException(ErrorCode.E207, HttpStatus.BAD_REQUEST);
    }
    if (credential.roleId) {
      await this.resolveRoleForAssignment(credential.roleId, actorCredentialId);
    }
    await this.validateCredentialUsernameUniqueness(
      credential.username,
      linkedCredentialId,
    );
    await this.validateCredentialEmailUniqueness(
      credential.email,
      linkedCredentialId,
    );
  }

  /**
   * Assigns a role to a user. The role lives on the user's login `credential` (the JWT subject),
   * so the user must have a linked credential (E032).
   *
   * Rules:
   * - Privilege escalation guard: assigning a role that grants the god-mode `system:manage` code
   *   (e.g. the seeded ADMIN role) is only allowed if the actor already holds `system:manage` —
   *   otherwise a `roles:update` holder could grant themselves full control (E034).
   */
  async assignRole(
    userId: string,
    body: AssignRoleReq,
    actorCredentialId: string,
  ): Promise<void> {
    await this.ensureUserExists(userId);

    const linkedCredential = await this.ensureCredentialLinked(userId);

    await this.resolveRoleForAssignment(body.roleId, actorCredentialId);

    await this.db
      .update(credentials)
      .set({ roleId: body.roleId })
      .where(eq(credentials.id, linkedCredential.id));
  }

  /**
   * Every check that must pass before a role may be written onto a credential, in the order the
   * client sees them: the actor is allowed to manage roles at all (E033) → the role exists (E027)
   * → the actor isn't escalating their own privileges through it (E034).
   *
   * Shared by all three assignment paths (`POST /users`, `PATCH /users/:userId`,
   * `PATCH /users/:userId/role`) so none of them drift away from the others.
   */
  private async resolveRoleForAssignment(
    roleId: string,
    actorCredentialId: string,
  ): Promise<void> {
    const actorPermissions =
      await this.permissionsService.getPermissionCodes(actorCredentialId);

    this.ensureActorMayManageRoles(actorPermissions);
    const role = await this.ensureRoleExists(roleId);
    this.ensureActorMayAssign(role.permissions, actorPermissions);
  }

  /**
   * `POST /users` and `PATCH /users/:userId` are guarded by `users:create`/`users:update`, which
   * say nothing about roles.
   *
   * Rules:
   * - Assigning one through them needs `roles:update` checked here instead, and only when a
   *   `roleId` was actually sent. Without this, `users:create` alone would quietly become "may
   *   grant any role".
   * - `system:manage` passes, mirroring `PermissionsGuard` — otherwise a Super Admin would be
   *   blocked by this service despite passing every route guard.
   */
  private ensureActorMayManageRoles(actorPermissions: PermissionCode[]): void {
    const mayManage =
      actorPermissions.includes(SUPER_PERMISSION) ||
      actorPermissions.includes('roles:update');

    if (!mayManage) {
      throw new AppException(ErrorCode.E033, HttpStatus.FORBIDDEN);
    }
  }

  /** `users` không còn giữ `credentialId` — tra ngược qua `credentials.userId` (unique); ném E032
   * nếu user chưa có credential, vì mọi nơi gọi hàm này đều cần ghi thẳng xuống credential đó. */
  private async ensureCredentialLinked(
    userId: string,
  ): Promise<{ id: string }> {
    const credential = await this.db.query.credentials.findFirst({
      where: { userId },
      columns: { id: true },
    });

    if (!credential) {
      throw new AppException(ErrorCode.E032, HttpStatus.BAD_REQUEST);
    }

    return credential;
  }

  private ensureActorMayAssign(
    rolePermissions: PermissionCode[],
    actorPermissions: PermissionCode[],
  ): void {
    if (
      rolePermissions.includes(SUPER_PERMISSION) &&
      !actorPermissions.includes(SUPER_PERMISSION)
    ) {
      throw new AppException(ErrorCode.E034, HttpStatus.FORBIDDEN);
    }
  }

  private async ensureRoleExists(roleId: string) {
    const existing = await this.db.query.roles.findFirst({
      columns: { id: true, permissions: true },
      where: { id: roleId, deletedAt: { isNull: true } },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E027, HttpStatus.NOT_FOUND);
    }

    return existing;
  }

  /** Username/email uniqueness đã kiểm ở `createUser` trước khi mở transaction — đây chỉ còn lệnh
   * ghi. `roleId` cũng đã validate ở đó (`resolveRoleForAssignment`). Không cache để invalidate —
   * credential id còn mới tinh, `PermissionsService` chưa từng resolve nó. */
  private async createCredential(
    tx: DbTransaction,
    credential: CreateCredentialReq,
    userId: string,
  ): Promise<void> {
    const password = await hash(
      credential.password,
      UsersService.PASSWORD_SALT_ROUNDS,
    );

    await tx.insert(credentials).values({
      ...credential,
      userId,
      password,
      credentialEnabled: credential.credentialEnabled ?? true,
    });
  }

  async getUser(userId: string): Promise<UserResDto> {
    const user = await this.db.query.users.findFirst({
      where: { id: userId },
      with: {
        department: true,
        position: true,
        credential: { with: { role: true } },
        avatarFile: true,
      },
    });

    if (!user) {
      throw new AppException(ErrorCode.E012, HttpStatus.NOT_FOUND);
    }

    return plainToInstance(UserResDto, user, {
      excludeExtraneousValues: true,
    });
  }

  /** Bộ phận của một user, đọc trong transaction của nơi gọi (vd
   * `ProductionJobsService.startJob`) — `E012` nếu row `users` không còn (token còn hạn nhưng user
   * đã bị xoá mềm). */
  async getUserDepartmentId(
    tx: DbTransaction,
    userId: string,
  ): Promise<string> {
    const [user] = await tx
      .select({ departmentId: users.departmentId })
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .limit(1);

    if (!user) {
      throw new AppException(ErrorCode.E012, HttpStatus.NOT_FOUND);
    }

    return user.departmentId;
  }

  /** Returns the columns callers need right after — department/position, to compute the
   * "effective" pair on a partial update — instead of a second re-fetch. */
  private async ensureUserExists(userId: string): Promise<{
    id: string;
    departmentId: string;
    positionId: string;
  }> {
    const existing = await this.db.query.users.findFirst({
      columns: {
        id: true,
        departmentId: true,
        positionId: true,
      },
      where: { id: userId },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E012, HttpStatus.NOT_FOUND);
    }

    return existing;
  }

  private async ensureDepartmentExists(departmentId: string): Promise<void> {
    const existing = await this.db.query.departments.findFirst({
      columns: { id: true },
      where: { id: departmentId },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E014, HttpStatus.NOT_FOUND);
    }
  }

  /** A position must (a) exist (`E015`) and (b) belong to `departmentId` (`E064`) — a chức vụ is
   * always scoped to exactly one phòng ban. One query covers both checks. */
  private async ensurePositionInDepartment(
    positionId: string,
    departmentId: string,
  ): Promise<void> {
    const position = await this.db.query.positions.findFirst({
      columns: { id: true, departmentId: true },
      where: { id: positionId },
    });

    if (!position) {
      throw new AppException(ErrorCode.E015, HttpStatus.NOT_FOUND);
    }
    if (position.departmentId !== departmentId) {
      throw new AppException(ErrorCode.E064, HttpStatus.BAD_REQUEST);
    }
  }

  private async validateIdNumberUniqueness(
    idNumber: string,
    ignoredUserId?: string,
  ): Promise<void> {
    const existing = await this.db.query.users.findFirst({
      columns: { id: true },
      where: {
        idNumber,
        id: ignoredUserId ? { ne: ignoredUserId } : EmptyFilter,
      },
    });

    if (existing) {
      throw new AppException(ErrorCode.E013, HttpStatus.CONFLICT);
    }
  }

  private async validateCredentialUsernameUniqueness(
    username: string,
    ignoredCredentialId?: string,
  ): Promise<void> {
    const [existing] = await this.db
      .select({ id: credentials.id })
      .from(credentials)
      .where(
        and(
          eq(sql`lower(${credentials.username})`, username.toLowerCase()),
          ignoredCredentialId
            ? ne(credentials.id, ignoredCredentialId)
            : undefined,
        ),
      )
      .limit(1);

    if (existing) {
      throw new AppException(ErrorCode.E001, HttpStatus.CONFLICT);
    }
  }

  private async validateCredentialEmailUniqueness(
    email: string,
    ignoredCredentialId?: string,
  ): Promise<void> {
    const [existing] = await this.db
      .select({ id: credentials.id })
      .from(credentials)
      .where(
        and(
          eq(credentials.email, email),
          ignoredCredentialId
            ? ne(credentials.id, ignoredCredentialId)
            : undefined,
        ),
      )
      .limit(1);

    if (existing) {
      throw new AppException(ErrorCode.E003, HttpStatus.CONFLICT);
    }
  }
}
