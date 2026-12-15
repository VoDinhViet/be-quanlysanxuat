import { EmptyFilter } from 'drizzle-orm/relations';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { and, count, desc, eq, getTableColumns, or, sql } from 'drizzle-orm';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import type { Database } from '../../database/database.type.js';
import { departments, positions, users } from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { CreatePositionReqDto } from './dto/create-position.req.dto.js';
import { PositionResDto } from './dto/position.res.dto.js';
import { GetPositionsReqDto } from './dto/get-positions.req.dto.js';
import { UpdatePositionReqDto } from './dto/update-position.req.dto.js';

@Injectable()
export class PositionsService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  // Nhân sự theo chức vụ, gộp nhóm — LEFT JOIN vào `positions` để `employeeCount` ra ngay trong
  // cùng một `.select()`, cùng khuôn với `DepartmentsService.departmentsWithCounts`.
  private employeeCountSubquery() {
    return this.db
      .select({ positionId: users.positionId, total: count().as('total') })
      .from(users)
      .groupBy(users.positionId)
      .as('position_employee_count');
  }

  async getPositions(
    reqDto: GetPositionsReqDto,
  ): Promise<OffsetPaginatedDto<PositionResDto>> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;
    const where = and(
      keyword
        ? or(
            unaccentILike(positions.code, keyword),
            unaccentILike(positions.name, keyword),
          )
        : undefined,
      reqDto.departmentId
        ? eq(positions.departmentId, reqDto.departmentId)
        : undefined,
    );
    const orderBy = desc(positions.createdAt);

    const employeeCounts = this.employeeCountSubquery();

    const [listedPositions, [{ total }]] = await Promise.all([
      this.db
        .select({
          ...getTableColumns(positions),
          department: getTableColumns(departments),
          employeeCount:
            sql<number>`coalesce(${employeeCounts.total}, 0)`.mapWith(Number),
        })
        .from(positions)
        .innerJoin(departments, eq(departments.id, positions.departmentId))
        .leftJoin(employeeCounts, eq(employeeCounts.positionId, positions.id))
        .where(where)
        .orderBy(orderBy)
        .limit(reqDto.limit)
        .offset(reqDto.offset),
      this.db.select({ total: count() }).from(positions).where(where),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(PositionResDto, listedPositions, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, reqDto),
    );
  }

  async createPosition(reqDto: CreatePositionReqDto): Promise<void> {
    await this.ensureDepartmentExists(reqDto.departmentId);
    await this.validatePositionCodeUniqueness(reqDto.code);

    await this.db.insert(positions).values(reqDto);
  }

  async updatePosition(
    positionId: string,
    reqDto: UpdatePositionReqDto,
  ): Promise<void> {
    const position = await this.ensurePositionExists(positionId);

    if (reqDto.departmentId) {
      await this.ensureDepartmentExists(reqDto.departmentId);

      if (reqDto.departmentId !== position.departmentId) {
        await this.ensureDepartmentChangeAllowed(positionId);
      }
    }
    if (reqDto.code) {
      await this.validatePositionCodeUniqueness(reqDto.code, positionId);
    }

    await this.db
      .update(positions)
      .set(reqDto)
      .where(eq(positions.id, positionId));
  }

  async deletePosition(positionId: string): Promise<void> {
    await this.ensurePositionExists(positionId);

    const assignedUser = await this.db.query.users.findFirst({
      columns: { id: true },
      where: { positionId },
    });

    if (assignedUser) {
      throw new AppException(ErrorCode.E269, HttpStatus.CONFLICT);
    }

    await this.db.delete(positions).where(eq(positions.id, positionId));
  }

  private async ensurePositionExists(positionId: string) {
    const position = await this.db.query.positions.findFirst({
      where: { id: positionId },
    });

    if (!position) {
      throw new AppException(ErrorCode.E015, HttpStatus.NOT_FOUND);
    }

    return position;
  }

  private async ensureDepartmentExists(departmentId: string): Promise<void> {
    const department = await this.db.query.departments.findFirst({
      columns: { id: true },
      where: { id: departmentId },
    });

    if (!department) {
      throw new AppException(ErrorCode.E014, HttpStatus.NOT_FOUND);
    }
  }

  /**
   * `users.positionId` phải thuộc đúng `users.departmentId` của người đó (xem `positions.ts`), nên
   * chỉ đổi phòng ban của chức vụ khi chưa ai giữ chức vụ này.
   */
  private async ensureDepartmentChangeAllowed(
    positionId: string,
  ): Promise<void> {
    const assignedUser = await this.db.query.users.findFirst({
      columns: { id: true },
      where: { positionId },
    });

    if (assignedUser) {
      throw new AppException(ErrorCode.E337, HttpStatus.CONFLICT);
    }
  }

  private async validatePositionCodeUniqueness(
    code: string,
    ignoredPositionId?: string,
  ): Promise<void> {
    const positionWithSameCode = await this.db.query.positions.findFirst({
      columns: { id: true },
      where: {
        code,
        id: ignoredPositionId ? { ne: ignoredPositionId } : EmptyFilter,
      },
    });

    if (positionWithSameCode) {
      throw new AppException(ErrorCode.E268, HttpStatus.CONFLICT);
    }
  }
}
