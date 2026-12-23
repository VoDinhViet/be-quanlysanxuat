import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { hash } from 'bcryptjs';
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
import {
  buildXlsxBuffer,
  XLSX_MIME,
  ensureExportWithinLimit,
  EXPORT_ROW_LIMIT,
} from '../../common/utils/excel.js';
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
import type { ExportUsersReq } from './schemas/export-users.req.schema.js';
import type { GetUsersReq } from './schemas/get-users.req.schema.js';
import type { GetUserOptionsReq } from './schemas/get-user-options.req.schema.js';
import type { UpdateCredentialReq } from './schemas/update-credential.req.schema.js';
import type { UpdateUserReq } from './schemas/update-user.req.schema.js';
import { USER_EXPORT_COLUMNS } from './users.export.js';
import { containsPattern, unaccentILike } from '../../common/utils/search.js';
import { z } from 'zod';
import {
  currentPermissionsResSchema,
  type CurrentPermissionsRes,
} from './schemas/current-permissions.res.schema.js';
import {
  currentUserResSchema,
  type CurrentUserRes,
} from './schemas/current-user.res.schema.js';
import {
  pageUserResSchema,
  type PageUserRes,
} from './schemas/page-user.res.schema.js';
import {
  type UserRefRes,
  userRefResSchema,
} from './schemas/user-ref.res.schema.js';
import { type UserRes, userResSchema } from './schemas/user.res.schema.js';

@Injectable()
export class UsersService {
  private static readonly PASSWORD_SALT_ROUNDS = 10;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly authService: AuthService,
    private readonly permissionsService: PermissionsService,
    private readonly filesService: FilesService,
  ) {}

  async getUsers(query: GetUsersReq): Promise<OffsetPaginatedDto<PageUserRes>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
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
      z.array(pageUserResSchema).parse(entities),
      new OffsetPaginationDto(total, query),
    );
  }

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
      .limit(EXPORT_ROW_LIMIT + 1);
    ensureExportWithinLimit(exportedUsers.length);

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

  async getUserOptions(query: GetUserOptionsReq): Promise<UserRefRes[]> {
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

    return z.array(userRefResSchema).parse(entities);
  }

  async getCurrentUser(credentialId: string): Promise<CurrentUserRes> {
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

    return currentUserResSchema.parse(currentUser);
  }

  async getCurrentPermissions(
    credentialId: string,
  ): Promise<CurrentPermissionsRes> {
    const permissions =
      await this.permissionsService.getPermissionCodes(credentialId);

    return currentPermissionsResSchema.parse({ permissions });
  }

  async createUser(
    body: CreateUserReq,
    actorCredentialId: string,
    actorUserId: string,
  ): Promise<void> {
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

    const newPasswordHash =
      linkedCredential && credential?.password
        ? await hash(credential.password, UsersService.PASSWORD_SALT_ROUNDS)
        : null;

    await this.db.transaction(async (tx) => {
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

    const mustRevokeSessions =
      credential?.credentialEnabled === false ||
      isResigning ||
      newPasswordHash !== null;

    if (linkedCredential && mustRevokeSessions) {
      await this.authService.revokeCredentialSessions(linkedCredential.id);
    }
  }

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

  private ensureActorMayManageRoles(actorPermissions: PermissionCode[]): void {
    const mayManage =
      actorPermissions.includes(SUPER_PERMISSION) ||
      actorPermissions.includes('roles:update');

    if (!mayManage) {
      throw new AppException(ErrorCode.E033, HttpStatus.FORBIDDEN);
    }
  }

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

  async getUser(userId: string): Promise<UserRes> {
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

    return userResSchema.parse(user);
  }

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
