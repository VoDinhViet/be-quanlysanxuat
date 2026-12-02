import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { eq, or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { hasFields } from '../../common/utils/object';
import { extractPostgresError } from '../../common/utils/postgres-error';
import { unaccentILike, containsPattern } from '../../common/utils/search';
import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import type { Database } from '../../database/database.type';
import { itemCategories, items } from '../../database/schemas';
import { AppException } from '../../exceptions/app.exception';
import { CreateItemCategoryReqDto } from './dto/create-item-category.req.dto';
import { GetItemCategoriesReqDto } from './dto/get-item-categories.req.dto';
import { ItemCategoryResDto } from './dto/item-category.res.dto';
import { UpdateItemCategoryReqDto } from './dto/update-item-category.req.dto';

@Injectable()
export class ItemCategoriesService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  async getItemCategories(
    reqDto: GetItemCategoriesReqDto,
  ): Promise<ItemCategoryResDto[]> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;

    const foundItemCategories = await this.db.query.itemCategories.findMany({
      where: {
        RAW: (table) =>
          keyword
            ? (or(
                unaccentILike(table.code, keyword),
                unaccentILike(table.name, keyword),
              ) ?? EmptyFilter)
            : EmptyFilter,
      },
      // Sắp theo tên vì danh sách này đổ thẳng vào dropdown.
      orderBy: { name: 'asc' },
    });

    return plainToInstance(ItemCategoryResDto, foundItemCategories, {
      excludeExtraneousValues: true,
    });
  }

  async getItemCategory(itemCategoryId: string): Promise<ItemCategoryResDto> {
    const itemCategory = await this.db.query.itemCategories.findFirst({
      where: { id: itemCategoryId },
    });

    if (!itemCategory) {
      throw new AppException(ErrorCode.E323, HttpStatus.NOT_FOUND);
    }

    return plainToInstance(ItemCategoryResDto, itemCategory, {
      excludeExtraneousValues: true,
    });
  }

  async createItemCategory(reqDto: CreateItemCategoryReqDto): Promise<void> {
    await this.validateCodeUniqueness(reqDto.code);

    try {
      await this.db.insert(itemCategories).values(reqDto);
    } catch (error) {
      if (extractPostgresError(error)?.code === '23505') {
        throw new AppException(ErrorCode.E324, HttpStatus.CONFLICT);
      }
      throw error;
    }
  }

  async updateItemCategory(
    itemCategoryId: string,
    reqDto: UpdateItemCategoryReqDto,
  ): Promise<void> {
    await this.ensureItemCategoryExists(itemCategoryId);

    if (reqDto.code) {
      await this.validateCodeUniqueness(reqDto.code, itemCategoryId);
    }

    // `updated_at` được bump bởi `$onUpdate` của cột.
    if (hasFields(reqDto)) {
      try {
        await this.db
          .update(itemCategories)
          .set(reqDto)
          .where(eq(itemCategories.id, itemCategoryId));
      } catch (error) {
        if (extractPostgresError(error)?.code === '23505') {
          throw new AppException(ErrorCode.E324, HttpStatus.CONFLICT);
        }
        throw error;
      }
    }
  }

  async deleteItemCategory(itemCategoryId: string): Promise<void> {
    await this.ensureItemCategoryExists(itemCategoryId);
    await this.ensureItemCategoryNotInUse(itemCategoryId);

    try {
      await this.db
        .delete(itemCategories)
        .where(eq(itemCategories.id, itemCategoryId));
    } catch (error) {
      // Một vật tư vừa gắn nhóm này giữa lúc kiểm tra và `DELETE`.
      if (extractPostgresError(error)?.code === '23503') {
        throw new AppException(ErrorCode.E325, HttpStatus.CONFLICT);
      }
      throw error;
    }
  }

  async ensureItemCategoryExists(itemCategoryId: string): Promise<void> {
    const itemCategory = await this.db.query.itemCategories.findFirst({
      columns: { id: true },
      where: { id: itemCategoryId },
    });

    if (!itemCategory) {
      throw new AppException(ErrorCode.E323, HttpStatus.NOT_FOUND);
    }
  }

  private async validateCodeUniqueness(
    code: string,
    ignoredItemCategoryId?: string,
  ): Promise<void> {
    const duplicateItemCategory = await this.db.query.itemCategories.findFirst({
      columns: { id: true },
      where: {
        code,
        id: ignoredItemCategoryId ? { ne: ignoredItemCategoryId } : EmptyFilter,
      },
    });

    if (duplicateItemCategory) {
      throw new AppException(ErrorCode.E324, HttpStatus.CONFLICT);
    }
  }

  /** Không lọc `isNull(items.deletedAt)` — item xoá mềm vẫn giữ FK `restrict` nên DB vẫn chặn
   * xoá; lọc sẽ biến 409 sạch ở đây thành lỗi FK constraint thô (500). */
  private async ensureItemCategoryNotInUse(
    itemCategoryId: string,
  ): Promise<void> {
    const [usedInItem] = await this.db
      .select({ id: items.id })
      .from(items)
      .where(eq(items.itemCategoryId, itemCategoryId))
      .limit(1);

    if (usedInItem) {
      throw new AppException(ErrorCode.E325, HttpStatus.CONFLICT);
    }
  }
}
