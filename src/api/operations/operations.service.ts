import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import {
  and,
  asc,
  count,
  eq,
  getTableColumns,
  ilike,
  inArray,
  isNull,
  or,
} from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { hasFields } from '../../common/utils/object.js';
import { extractPostgresError } from '../../common/utils/postgres-error.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database } from '../../database/database.type.js';
import {
  bomOperations,
  credentials,
  departments,
  files,
  operationAssignments,
  operations,
  positions,
  roles,
  routingOperations,
  users,
  UserStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import type { CreateOperationReq } from './schemas/create-operation.req.schema.js';
import type { GetOperationAssignmentsReq } from './schemas/get-operation-assignments.req.schema.js';
import type { GetOperationOptionsReq } from './schemas/get-operation-options.req.schema.js';
import type { GetOperationsReq } from './schemas/get-operations.req.schema.js';
import { OperationRefResDto } from './dto/operation-ref.res.dto.js';
import { OperationResDto } from './dto/operation.res.dto.js';
import type { UpdateOperationAssignmentsReq } from './schemas/update-operation-assignments.req.schema.js';
import type { UpdateOperationReq } from './schemas/update-operation.req.schema.js';
import { z } from 'zod';
import {
  pageUserResSchema,
  type PageUserRes,
} from '../users/schemas/page-user.res.schema.js';

@Injectable()
export class OperationsService {
  private static readonly OPTIONS_LIMIT = 100;

  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getOperations(
    query: GetOperationsReq,
  ): Promise<OffsetPaginatedDto<OperationResDto>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const filtersOf = (table: typeof operations) =>
      and(
        isNull(table.deletedAt),
        keyword ? unaccentILike(table.name, keyword) : undefined,
        query.type ? eq(table.type, query.type) : undefined,
        query.status ? eq(table.status, query.status) : undefined,
      );

    const [listedOperations, [{ total }]] = await Promise.all([
      this.db.query.operations.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        // Alphabetical, because this list is rendered straight into a table.
        orderBy: { name: 'asc' },
        limit: query.limit,
        offset: getOffset(query),
        with: { creatorBy: true },
      }),
      this.db
        .select({ total: count() })
        .from(operations)
        .where(filtersOf(operations)),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(OperationResDto, listedOperations, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, query),
    );
  }

  /** Unpaginated picker source (BOM step / outsourcing combobox) — capped, alphabetical. */
  async getOperationOptions(
    query: GetOperationOptionsReq,
  ): Promise<OperationRefResDto[]> {
    const keyword = query.q ? containsPattern(query.q) : undefined;

    const matchedOperations = await this.db.query.operations.findMany({
      where: {
        deletedAt: { isNull: true },
        RAW: (table) =>
          keyword ? unaccentILike(table.name, keyword) : EmptyFilter,
        type: query.type || EmptyFilter,
        status: query.status || EmptyFilter,
      },
      orderBy: { name: 'asc' },
      limit: OperationsService.OPTIONS_LIMIT,
    });

    return plainToInstance(OperationRefResDto, matchedOperations, {
      excludeExtraneousValues: true,
    });
  }

  async getOperation(operationId: string): Promise<OperationResDto> {
    const operation = await this.db.query.operations.findFirst({
      where: { id: operationId, deletedAt: { isNull: true } },
      with: { creatorBy: true },
    });

    if (!operation) {
      throw new AppException(ErrorCode.E046, HttpStatus.NOT_FOUND);
    }

    return plainToInstance(OperationResDto, operation, {
      excludeExtraneousValues: true,
    });
  }

  async getOperationAssignments(
    operationId: string,
    query: GetOperationAssignmentsReq,
  ): Promise<OffsetPaginatedDto<PageUserRes>> {
    await this.ensureOperationExists(operationId);

    const keyword = query.q ? containsPattern(query.q) : undefined;
    // Same row shape and hidden-account rule as the staff list (`UsersService.getUsers`), so the
    // operation detail table can show the full profile columns.
    const filter = and(
      eq(operationAssignments.operationId, operationId),
      isNull(users.deletedAt),
      or(isNull(credentials.isProtected), eq(credentials.isProtected, false)),
      query.departmentId
        ? eq(users.departmentId, query.departmentId)
        : undefined,
      query.positionId ? eq(users.positionId, query.positionId) : undefined,
      keyword
        ? or(unaccentILike(users.fullName, keyword), ilike(users.code, keyword))
        : undefined,
    );

    const [assignedUsers, [{ total }]] = await Promise.all([
      this.db
        .select({
          ...getTableColumns(users),
          department: getTableColumns(departments),
          position: getTableColumns(positions),
          avatarFile: getTableColumns(files),
          email: credentials.email,
          role: getTableColumns(roles),
        })
        .from(operationAssignments)
        .innerJoin(users, eq(users.id, operationAssignments.userId))
        .innerJoin(departments, eq(departments.id, users.departmentId))
        .innerJoin(positions, eq(positions.id, users.positionId))
        .leftJoin(files, eq(files.id, users.avatarFileId))
        .leftJoin(credentials, eq(credentials.userId, users.id))
        .leftJoin(roles, eq(roles.id, credentials.roleId))
        .where(filter)
        .orderBy(asc(users.fullName))
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db
        .select({ total: count() })
        .from(operationAssignments)
        .innerJoin(users, eq(users.id, operationAssignments.userId))
        .leftJoin(credentials, eq(credentials.userId, users.id))
        .where(filter),
    ]);

    return new OffsetPaginatedDto(
      z.array(pageUserResSchema).parse(assignedUsers),
      new OffsetPaginationDto(total, query),
    );
  }

  /** Every assigned user id, unpaginated and unfiltered — the current selection the bulk-assign
   * dialog starts from (and what `PUT .../assignments` replaces), so it must not miss anyone the
   * paged list hides (e.g. a protected account). */
  async getOperationAssignmentIds(operationId: string): Promise<string[]> {
    await this.ensureOperationExists(operationId);

    const assignments = await this.db
      .select({ userId: operationAssignments.userId })
      .from(operationAssignments)
      .where(eq(operationAssignments.operationId, operationId));

    return assignments.map((assignment) => assignment.userId);
  }

  async createOperation(
    body: CreateOperationReq,
    userId: string,
  ): Promise<void> {
    await this.validateCodeUniqueness(body.code);

    try {
      await this.db.insert(operations).values({ ...body, createdBy: userId });
    } catch (error) {
      // Chốt chặn unique constraint cho race giữa 2 request cùng lúc cấp trùng số.
      if (extractPostgresError(error)?.code === '23505') {
        throw new AppException(ErrorCode.E047, HttpStatus.CONFLICT);
      }
      throw error;
    }
  }

  async updateOperation(
    operationId: string,
    body: UpdateOperationReq,
  ): Promise<void> {
    await this.ensureOperationExists(operationId);

    if (body.code) {
      await this.validateCodeUniqueness(body.code, operationId);
    }

    if (hasFields(body)) {
      try {
        await this.db
          .update(operations)
          .set(body)
          .where(eq(operations.id, operationId));
      } catch (error) {
        // Race giữa `validateCodeUniqueness` và `UPDATE`: unique constraint là chốt chặn cuối.
        if (extractPostgresError(error)?.code === '23505') {
          throw new AppException(ErrorCode.E047, HttpStatus.CONFLICT);
        }
        throw error;
      }
    }
  }

  async setOperationAssignments(
    operationId: string,
    body: UpdateOperationAssignmentsReq,
  ): Promise<void> {
    await this.ensureOperationExists(operationId);
    const userIds = [...new Set(body.userIds)];
    await this.ensureUsersAssignable(userIds);

    await this.db.transaction(async (tx) => {
      await tx
        .delete(operationAssignments)
        .where(eq(operationAssignments.operationId, operationId));

      if (userIds.length > 0) {
        await tx
          .insert(operationAssignments)
          .values(userIds.map((userId) => ({ operationId, userId })));
      }
    });
  }

  async deleteOperation(operationId: string): Promise<void> {
    await this.ensureOperationExists(operationId);
    await this.ensureOperationIsDeletable(operationId);

    await this.db
      .update(operations)
      .set({ deletedAt: new Date() })
      .where(eq(operations.id, operationId));
  }

  private async ensureOperationExists(operationId: string): Promise<void> {
    const operation = await this.db.query.operations.findFirst({
      columns: { id: true },
      where: { id: operationId, deletedAt: { isNull: true } },
    });

    if (!operation) {
      throw new AppException(ErrorCode.E046, HttpStatus.NOT_FOUND);
    }
  }

  private async validateCodeUniqueness(
    code: string,
    ignoredOperationId?: string,
  ): Promise<void> {
    // Không lọc `isNull(deletedAt)` — `code` là `unique()` trần trên cả bảng
    // (`.claude/rules/database.md`, Soft delete), một dòng đã xoá mềm vẫn giữ mã đó.
    const duplicateOperation = await this.db.query.operations.findFirst({
      columns: { id: true },
      where: {
        code,
        id: ignoredOperationId ? { ne: ignoredOperationId } : EmptyFilter,
      },
    });

    if (duplicateOperation) {
      throw new AppException(ErrorCode.E047, HttpStatus.CONFLICT);
    }
  }

  /** Chặn xoá khi còn `bom_operations` hoặc `routing_operations` đang hoạt động trỏ tới — FK là
   * `restrict`, xoá mềm không tự kích hoạt ràng buộc đó nên phải tự kiểm ở tầng service. */
  private async ensureOperationIsDeletable(operationId: string): Promise<void> {
    const [[bomOperation], [routingOperation]] = await Promise.all([
      this.db
        .select({ id: bomOperations.id })
        .from(bomOperations)
        .where(
          and(
            eq(bomOperations.operationId, operationId),
            isNull(bomOperations.deletedAt),
          ),
        )
        .limit(1),
      this.db
        .select({ id: routingOperations.id })
        .from(routingOperations)
        .where(
          and(
            eq(routingOperations.operationId, operationId),
            isNull(routingOperations.deletedAt),
          ),
        )
        .limit(1),
    ]);

    if (bomOperation || routingOperation) {
      throw new AppException(ErrorCode.E248, HttpStatus.CONFLICT);
    }
  }

  /** Mọi `userIds` phải là người đang làm việc (chưa nghỉ việc, chưa xoá mềm). */
  private async ensureUsersAssignable(userIds: string[]): Promise<void> {
    if (userIds.length === 0) {
      return;
    }

    const workingUsers = await this.db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          inArray(users.id, userIds),
          eq(users.status, UserStatus.WORKING),
          isNull(users.deletedAt),
        ),
      );

    if (workingUsers.length !== userIds.length) {
      throw new AppException(ErrorCode.E278, HttpStatus.BAD_REQUEST);
    }
  }
}
