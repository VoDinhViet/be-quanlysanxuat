import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { eq, or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { hasFields } from '../../common/utils/object.js';
import { extractPostgresError } from '../../common/utils/postgres-error.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database } from '../../database/database.type.js';
import {
  items,
  outsourcingOrderItems,
  productionJobUnits,
  units,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import type { CreateUnitReq } from './schemas/create-unit.req.schema.js';
import type { GetUnitsReq } from './schemas/get-units.req.schema.js';
import { UnitResDto } from './dto/unit.res.dto.js';
import type { UpdateUnitReq } from './schemas/update-unit.req.schema.js';

@Injectable()
export class UnitsService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getUnits(query: GetUnitsReq): Promise<UnitResDto[]> {
    const keyword = query.q ? containsPattern(query.q) : undefined;

    const foundUnits = await this.db.query.units.findMany({
      where: {
        RAW: (table) =>
          keyword
            ? (or(
                unaccentILike(table.code, keyword),
                unaccentILike(table.name, keyword),
              ) ?? EmptyFilter)
            : EmptyFilter,
        type: query.type || EmptyFilter,
        status: query.status || EmptyFilter,
      },
      // Sắp theo tên vì danh sách này đổ thẳng vào dropdown.
      orderBy: { name: 'asc' },
    });

    return plainToInstance(UnitResDto, foundUnits, {
      excludeExtraneousValues: true,
    });
  }

  async getUnit(unitId: string): Promise<UnitResDto> {
    const unit = await this.db.query.units.findFirst({
      where: { id: unitId },
    });

    if (!unit) {
      throw new AppException(ErrorCode.E011, HttpStatus.NOT_FOUND);
    }

    return plainToInstance(UnitResDto, unit, {
      excludeExtraneousValues: true,
    });
  }

  async createUnit(body: CreateUnitReq): Promise<void> {
    await this.validateCodeUniqueness(body.code);

    try {
      await this.db.insert(units).values(body);
    } catch (error) {
      // Bắt xung đột unique code nếu có race condition
      if (extractPostgresError(error)?.code === '23505') {
        throw new AppException(ErrorCode.E241, HttpStatus.CONFLICT);
      }
      throw error;
    }
  }

  async updateUnit(unitId: string, body: UpdateUnitReq): Promise<void> {
    await this.ensureUnitExists(unitId);

    if (body.code) {
      await this.validateCodeUniqueness(body.code, unitId);
    }

    // `updated_at` được bump bởi `$onUpdate` của cột.
    if (hasFields(body)) {
      try {
        await this.db.update(units).set(body).where(eq(units.id, unitId));
      } catch (error) {
        // Race giữa `validateCodeUniqueness` và `UPDATE`: unique constraint là chốt chặn cuối.
        if (extractPostgresError(error)?.code === '23505') {
          throw new AppException(ErrorCode.E241, HttpStatus.CONFLICT);
        }
        throw error;
      }
    }
  }

  async deleteUnit(unitId: string): Promise<void> {
    await this.ensureUnitExists(unitId);
    await this.ensureUnitNotInUse(unitId);

    try {
      await this.db.delete(units).where(eq(units.id, unitId));
    } catch (error) {
      // `ensureUnitNotInUse` chỉ kiểm vài bảng; FK `restrict` ở các bảng còn lại cũng phải ra 409,
      // không phải 500. Postgres 18 báo `23001`, bản cũ hơn báo `23503`.
      const postgresCode = extractPostgresError(error)?.code;
      if (postgresCode === '23001' || postgresCode === '23503') {
        throw new AppException(ErrorCode.E242, HttpStatus.CONFLICT);
      }
      throw error;
    }
  }

  async ensureUnitExists(unitId: string): Promise<void> {
    const unit = await this.db.query.units.findFirst({
      columns: { id: true },
      where: { id: unitId },
    });

    if (!unit) {
      throw new AppException(ErrorCode.E011, HttpStatus.NOT_FOUND);
    }
  }

  private async validateCodeUniqueness(
    code: string,
    ignoredUnitId?: string,
  ): Promise<void> {
    const duplicateUnit = await this.db.query.units.findFirst({
      columns: { id: true },
      where: {
        code,
        id: ignoredUnitId ? { ne: ignoredUnitId } : EmptyFilter,
      },
    });

    if (duplicateUnit) {
      throw new AppException(ErrorCode.E241, HttpStatus.CONFLICT);
    }
  }

  /** Kiểm trực tiếp các bảng có `unitId` FK `restrict` (`items`, `production_job_units`,
   * `outsourcing_order_items`), không lọc
   * `isNull(items.deletedAt)` — item xoá mềm vẫn giữ FK nên DB vẫn chặn xoá; lọc sẽ biến 409 sạch
   * ở đây thành lỗi FK constraint thô (500). */
  private async ensureUnitNotInUse(unitId: string): Promise<void> {
    const [[usedInItem], [usedInProductionJobUnit], [usedInOutsourcingLine]] =
      await Promise.all([
        this.db
          .select({ id: items.id })
          .from(items)
          .where(eq(items.unitId, unitId))
          .limit(1),
        this.db
          .select({ id: productionJobUnits.id })
          .from(productionJobUnits)
          .where(eq(productionJobUnits.unitId, unitId))
          .limit(1),
        this.db
          .select({ id: outsourcingOrderItems.id })
          .from(outsourcingOrderItems)
          .where(eq(outsourcingOrderItems.unitId, unitId))
          .limit(1),
      ]);

    if (usedInItem || usedInProductionJobUnit || usedInOutsourcingLine) {
      throw new AppException(ErrorCode.E242, HttpStatus.CONFLICT);
    }
  }
}
