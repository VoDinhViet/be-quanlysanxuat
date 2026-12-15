import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { and, eq } from 'drizzle-orm';

import { extractPostgresError } from '../../common/utils/postgres-error.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import type { Database } from '../../database/database.type.js';
import { itemUnits } from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { CreateItemUnitReqDto } from './dto/create-item-unit.req.dto.js';
import { ItemUnitResDto } from './dto/item-unit.res.dto.js';
import { UpdateItemUnitReqDto } from './dto/update-item-unit.req.dto.js';

/** Đơn vị phụ khai báo riêng theo từng item — thuần thông tin tham khảo, không module nào đọc lại để
 * tính toán. */
@Injectable()
export class ItemUnitsService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  async getItemUnits(itemId: string): Promise<ItemUnitResDto[]> {
    await this.ensureItemExists(itemId);

    const foundItemUnits = await this.db.query.itemUnits.findMany({
      where: { itemId },
      with: { unit: true },
      orderBy: { createdAt: 'asc' },
    });

    return foundItemUnits.map((itemUnit) =>
      plainToInstance(ItemUnitResDto, itemUnit, {
        excludeExtraneousValues: true,
      }),
    );
  }

  async createItemUnit(
    itemId: string,
    reqDto: CreateItemUnitReqDto,
  ): Promise<void> {
    const item = await this.ensureItemExists(itemId);
    await this.ensureUnitExists(reqDto.unitId);

    if (reqDto.unitId === item.unitId) {
      throw new AppException(ErrorCode.E263, HttpStatus.CONFLICT);
    }

    try {
      await this.db.insert(itemUnits).values({ itemId, ...reqDto });
    } catch (error) {
      if (extractPostgresError(error)?.code === '23505') {
        throw new AppException(ErrorCode.E263, HttpStatus.CONFLICT);
      }
      throw error;
    }
  }

  async updateItemUnit(
    itemId: string,
    unitId: string,
    reqDto: UpdateItemUnitReqDto,
  ): Promise<void> {
    await this.ensureItemExists(itemId);
    await this.ensureItemUnitExists(itemId, unitId);

    await this.db
      .update(itemUnits)
      .set(reqDto)
      .where(and(eq(itemUnits.itemId, itemId), eq(itemUnits.unitId, unitId)));
  }

  async deleteItemUnit(itemId: string, unitId: string): Promise<void> {
    await this.ensureItemExists(itemId);
    await this.ensureItemUnitExists(itemId, unitId);

    await this.db
      .delete(itemUnits)
      .where(and(eq(itemUnits.itemId, itemId), eq(itemUnits.unitId, unitId)));
  }

  private async ensureItemExists(itemId: string): Promise<{ unitId: string }> {
    const item = await this.db.query.items.findFirst({
      columns: { unitId: true },
      where: { id: itemId, deletedAt: { isNull: true } },
    });

    if (!item) {
      throw new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND);
    }

    return item;
  }

  /** Trùng check tồn tại với `UnitsService` — cố ý không inject qua DI để module này đứng độc lập,
   * cùng khuôn `RoutingsService.ensureOperationExists`. */
  private async ensureUnitExists(unitId: string): Promise<void> {
    const unit = await this.db.query.units.findFirst({
      columns: { id: true },
      where: { id: unitId },
    });

    if (!unit) {
      throw new AppException(ErrorCode.E011, HttpStatus.NOT_FOUND);
    }
  }

  private async ensureItemUnitExists(
    itemId: string,
    unitId: string,
  ): Promise<void> {
    const itemUnit = await this.db.query.itemUnits.findFirst({
      columns: { itemId: true },
      where: { itemId, unitId },
    });

    if (!itemUnit) {
      throw new AppException(ErrorCode.E262, HttpStatus.NOT_FOUND);
    }
  }
}
