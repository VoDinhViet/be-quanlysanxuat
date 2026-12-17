import { EmptyFilter } from 'drizzle-orm/relations';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { and, count, desc, eq, getTableColumns, or, sql } from 'drizzle-orm';

import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database } from '../../database/database.type.js';
import { departments, positions, users } from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import type { CreateDepartmentReq } from './schemas/create-department.req.schema.js';
import { DepartmentWithCountsResDto } from './dto/department-with-counts.res.dto.js';
import type { GetDepartmentsReq } from './schemas/get-departments.req.schema.js';
import type { UpdateDepartmentReq } from './schemas/update-department.req.schema.js';

@Injectable()
export class DepartmentsService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /**
   * Phòng ban kèm `positionCount` và `employeeCount`: LEFT JOIN hai subquery đếm theo phòng ban để
   * số đếm ra ngay trong một `.select()`, không cần round-trip riêng. Dựng lại mỗi lần gọi vì
   * subquery Drizzle chỉ dùng được một lần; mỗi route tự thêm `where`, `orderBy` và phân trang.
   */
  private departmentsWithCounts() {
    const positionCounts = this.db
      .select({
        departmentId: positions.departmentId,
        positionTotal: count().as('position_total'),
      })
      .from(positions)
      .groupBy(positions.departmentId)
      .as('department_position_count');
    const employeeCounts = this.db
      .select({
        departmentId: users.departmentId,
        employeeTotal: count().as('employee_total'),
      })
      .from(users)
      .groupBy(users.departmentId)
      .as('department_employee_count');

    return this.db
      .select({
        ...getTableColumns(departments),
        positionCount:
          sql<number>`coalesce(${positionCounts.positionTotal}, 0)`.mapWith(
            Number,
          ),
        employeeCount:
          sql<number>`coalesce(${employeeCounts.employeeTotal}, 0)`.mapWith(
            Number,
          ),
      })
      .from(departments)
      .leftJoin(positionCounts, eq(positionCounts.departmentId, departments.id))
      .leftJoin(
        employeeCounts,
        eq(employeeCounts.departmentId, departments.id),
      );
  }

  async getDepartments(
    query: GetDepartmentsReq,
  ): Promise<OffsetPaginatedDto<DepartmentWithCountsResDto>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const where = and(
      keyword
        ? or(
            unaccentILike(departments.code, keyword),
            unaccentILike(departments.name, keyword),
          )
        : undefined,
      query.isActive !== undefined
        ? eq(departments.isActive, query.isActive)
        : undefined,
    );

    const [listedDepartments, [{ total }]] = await Promise.all([
      this.departmentsWithCounts()
        .where(where)
        .orderBy(desc(departments.createdAt))
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db.select({ total: count() }).from(departments).where(where),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(DepartmentWithCountsResDto, listedDepartments, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, query),
    );
  }

  async getDepartment(
    departmentId: string,
  ): Promise<DepartmentWithCountsResDto> {
    const [department] = await this.departmentsWithCounts().where(
      eq(departments.id, departmentId),
    );

    if (!department) {
      throw new AppException(ErrorCode.E014, HttpStatus.NOT_FOUND);
    }

    return plainToInstance(DepartmentWithCountsResDto, department, {
      excludeExtraneousValues: true,
    });
  }

  async createDepartment(body: CreateDepartmentReq): Promise<void> {
    await this.validateDepartmentCodeUniqueness(body.code);

    await this.db.insert(departments).values(body);
  }

  async updateDepartment(
    departmentId: string,
    body: UpdateDepartmentReq,
  ): Promise<void> {
    await this.ensureDepartmentExists(departmentId);

    if (body.code) {
      await this.validateDepartmentCodeUniqueness(body.code, departmentId);
    }

    await this.db
      .update(departments)
      .set(body)
      .where(eq(departments.id, departmentId));
  }

  async deleteDepartment(departmentId: string): Promise<void> {
    await this.ensureDepartmentExists(departmentId);

    // Mọi bảng tham chiếu `departments.id` phải có mặt ở đây. `ncrs` và `purchase_requests` là
    // `restrict` (bỏ sót thì Postgres trả lỗi FK tiếng Anh thô); `inventory_requisitions` và
    // `inventory_issues` là `set null` (bỏ sót thì xoá thành công và âm thầm xoá trắng phòng ban
    // trên phiếu cũ).
    const departmentUsages = await Promise.all([
      this.db.query.positions.findFirst({
        columns: { id: true },
        where: { departmentId },
      }),
      this.db.query.users.findFirst({
        columns: { id: true },
        where: { departmentId },
      }),
      this.db.query.ncrs.findFirst({
        columns: { id: true },
        where: { departmentId },
      }),
      this.db.query.purchaseRequests.findFirst({
        columns: { id: true },
        where: { departmentId },
      }),
      this.db.query.inventoryRequisitions.findFirst({
        columns: { id: true },
        where: { departmentId },
      }),
      this.db.query.inventoryIssues.findFirst({
        columns: { id: true },
        where: { departmentId },
      }),
    ]);

    if (departmentUsages.some(Boolean)) {
      throw new AppException(ErrorCode.E267, HttpStatus.CONFLICT);
    }

    await this.db.delete(departments).where(eq(departments.id, departmentId));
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

  private async validateDepartmentCodeUniqueness(
    code: string,
    ignoredDepartmentId?: string,
  ): Promise<void> {
    const departmentWithSameCode = await this.db.query.departments.findFirst({
      columns: { id: true },
      where: {
        code,
        id: ignoredDepartmentId ? { ne: ignoredDepartmentId } : EmptyFilter,
      },
    });

    if (departmentWithSameCode) {
      throw new AppException(ErrorCode.E266, HttpStatus.CONFLICT);
    }
  }
}
