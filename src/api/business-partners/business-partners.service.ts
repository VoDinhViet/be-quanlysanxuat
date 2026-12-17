import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { and, count, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { hasFields } from '../../common/utils/object.js';
import { extractPostgresError } from '../../common/utils/postgres-error.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  partnerPeople,
  businessPartners,
  BusinessPartnerSelect,
  orders,
  outboundOrders,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { PartnerPersonResDto } from './dto/partner-person.res.dto.js';
import { BusinessPartnerOptionResDto } from './dto/business-partner-option.res.dto.js';
import { BusinessPartnerResDto } from './dto/business-partner.res.dto.js';
import type { CreateBusinessPartnerReq } from './schemas/create-business-partner.req.schema.js';
import type { GetBusinessPartnerOptionsReq } from './schemas/get-business-partner-options.req.schema.js';
import type { GetBusinessPartnersReq } from './schemas/get-business-partners.req.schema.js';
import { PageBusinessPartnerResDto } from './dto/page-business-partner.res.dto.js';
import type { UpdateBusinessPartnerReq } from './schemas/update-business-partner.req.schema.js';

@Injectable()
export class BusinessPartnersService {
  // `businessPartners` grows via bulk-seeded/imported data (unlike the hand-curated units/countries/roles
  // catalogues), so the unpaginated options list needs a hard ceiling.
  private static readonly OPTIONS_LIMIT = 100;

  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getBusinessPartners(
    query: GetBusinessPartnersReq,
  ): Promise<OffsetPaginatedDto<PageBusinessPartnerResDto>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const filtersOf = (table: typeof businessPartners) =>
      and(
        isNull(table.deletedAt),
        keyword
          ? or(
              unaccentILike(table.code, keyword),
              unaccentILike(table.name, keyword),
              unaccentILike(table.taxCode, keyword),
              unaccentILike(table.email, keyword),
              unaccentILike(table.phoneNumber, keyword),
              inArray(
                table.id,
                this.db
                  .select({ id: partnerPeople.partnerId })
                  .from(partnerPeople)
                  .where(unaccentILike(partnerPeople.name, keyword)),
              ),
            )
          : undefined,
        query.status ? eq(table.status, query.status) : undefined,
        query.partnerGroupId
          ? eq(table.partnerGroupId, query.partnerGroupId)
          : undefined,
      );

    const [listedPartners, [{ total }]] = await Promise.all([
      this.db.query.businessPartners.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: query.limit,
        offset: getOffset(query),
        orderBy: { createdAt: 'desc' },
        with: {
          group: true,
          creatorBy: true,
          people: true,
        },
      }),
      this.db
        .select({ total: count() })
        .from(businessPartners)
        .where(filtersOf(businessPartners)),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(PageBusinessPartnerResDto, listedPartners, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, query),
    );
  }

  async getBusinessPartnerOptions(
    query: GetBusinessPartnerOptionsReq,
  ): Promise<BusinessPartnerOptionResDto[]> {
    const keyword = query.q ? containsPattern(query.q) : undefined;

    const matchedPartners = await this.db.query.businessPartners.findMany({
      where: {
        deletedAt: { isNull: true },
        // Narrower than `getBusinessPartners`: only `code`/`name`, since those are the only fields this
        // DTO exposes — matching on taxCode/email/person name would look like a wrong result.
        RAW: (table) =>
          keyword
            ? (or(
                unaccentILike(table.code, keyword),
                unaccentILike(table.name, keyword),
              ) ?? EmptyFilter)
            : EmptyFilter,
      },
      // Alphabetical, because this list is rendered straight into a dropdown.
      orderBy: { name: 'asc' },
      limit: BusinessPartnersService.OPTIONS_LIMIT,
    });

    return plainToInstance(BusinessPartnerOptionResDto, matchedPartners, {
      excludeExtraneousValues: true,
    });
  }

  async getBusinessPartner(partnerId: string): Promise<BusinessPartnerResDto> {
    const partner = await this.db.query.businessPartners.findFirst({
      where: { id: partnerId, deletedAt: { isNull: true } },
      with: {
        group: true,
        creatorBy: true,
        people: true,
      },
    });

    if (!partner) {
      throw new AppException(ErrorCode.E009, HttpStatus.NOT_FOUND);
    }

    return plainToInstance(BusinessPartnerResDto, partner, {
      excludeExtraneousValues: true,
    });
  }

  async getPartnerPeople(partnerId: string): Promise<PartnerPersonResDto[]> {
    await this.ensureBusinessPartnerExists(partnerId);

    const people = await this.db.query.partnerPeople.findMany({
      where: { partnerId },
      // Primary person first, then oldest first.
      orderBy: { isPrimary: 'desc', createdAt: 'asc' },
    });

    return plainToInstance(PartnerPersonResDto, people, {
      excludeExtraneousValues: true,
    });
  }

  async createBusinessPartner(
    body: CreateBusinessPartnerReq,
    userId: string,
  ): Promise<void> {
    await this.validateCodeUniqueness(body.code);
    if (body.taxCode) {
      await this.validateTaxCodeUniqueness(body.taxCode);
    }
    await this.ensurePartnerGroupExists(body.partnerGroupId);

    // `people` lives in its own table, not a column on `businessPartners` — peel it off so the rest of
    // the DTO spreads straight onto the row.
    const { people, ...partnerFields } = body;

    await this.db.transaction(async (tx) => {
      let partner: BusinessPartnerSelect;
      try {
        [partner] = await tx
          .insert(businessPartners)
          .values({
            ...partnerFields,
            createdBy: userId,
          })
          .returning();
      } catch (error) {
        // Mã client tự gửi vẫn còn TOCTOU giữa `validateCodeUniqueness` và `INSERT` — bắt ở đây
        // thay vì để lỗi Postgres thô 500 lọt ra ngoài.
        if (extractPostgresError(error)?.code === '23505') {
          throw new AppException(ErrorCode.E024, HttpStatus.CONFLICT);
        }
        throw error;
      }

      if (people?.length) {
        await this.replacePartnerPeople(tx, partner.id, people);
      }
    });
  }

  async updateBusinessPartner(
    partnerId: string,
    body: UpdateBusinessPartnerReq,
  ): Promise<void> {
    await this.ensureBusinessPartnerExists(partnerId);

    if (body.code) {
      await this.validateCodeUniqueness(body.code, partnerId);
    }
    if (body.taxCode) {
      await this.validateTaxCodeUniqueness(body.taxCode, partnerId);
    }
    if (body.partnerGroupId) {
      await this.ensurePartnerGroupExists(body.partnerGroupId);
    }

    const { people, ...partnerFields } = body;

    await this.db.transaction(async (tx) => {
      try {
        // `updated_at` is bumped by the column's own `$onUpdate`. Body chỉ có `people` thì không còn
        // cột nào để set.
        if (hasFields(partnerFields)) {
          await tx
            .update(businessPartners)
            .set(partnerFields)
            .where(eq(businessPartners.id, partnerId));
        }
      } catch (error) {
        // Mã client tự gửi vẫn còn TOCTOU giữa `validateCodeUniqueness` và `UPDATE` — bắt ở đây
        // thay vì để lỗi Postgres thô 500 lọt ra ngoài.
        if (extractPostgresError(error)?.code === '23505') {
          throw new AppException(ErrorCode.E024, HttpStatus.CONFLICT);
        }
        throw error;
      }

      if (people) {
        await this.replacePartnerPeople(tx, partnerId, people);
      }
    });
  }

  async deleteBusinessPartner(partnerId: string): Promise<void> {
    await this.ensureBusinessPartnerExists(partnerId);
    await this.ensureBusinessPartnerNotInUse(partnerId);

    await this.db
      .update(businessPartners)
      .set({ deletedAt: new Date() })
      .where(eq(businessPartners.id, partnerId));
  }

  /** Chặn xoá khi còn `orders`/`outbound_orders` trỏ tới — cả hai FK là `restrict`, xoá mềm không
   * tự kích hoạt ràng buộc đó nên phải tự kiểm ở tầng service. Cố ý không lọc
   * `isNull(orders.deletedAt)`: đơn đã xoá mềm vẫn là dòng thật đang giữ FK. */
  private async ensureBusinessPartnerNotInUse(
    partnerId: string,
  ): Promise<void> {
    const [[order], [outboundOrder]] = await Promise.all([
      this.db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.partnerId, partnerId))
        .limit(1),
      this.db
        .select({ id: outboundOrders.id })
        .from(outboundOrders)
        .where(eq(outboundOrders.partnerId, partnerId))
        .limit(1),
    ]);

    if (order || outboundOrder) {
      throw new AppException(ErrorCode.E246, HttpStatus.CONFLICT);
    }
  }

  /** Dòng gửi kèm `id` được sửa tại chỗ để đơn hàng đang trỏ tới không mất người liên hệ.
   *
   * Rules:
   * - Chỉ xoá dòng không còn trong danh sách; dòng đang được đơn dùng thì chặn (`E355`).
   * - `id` không thuộc khách này coi như dòng mới.
   * - Danh sách là toàn bộ liên hệ: field bỏ trống được ghi `null`, không giữ giá trị cũ. */
  private async replacePartnerPeople(
    tx: DbTransaction,
    partnerId: string,
    people: CreateBusinessPartnerReq['people'] = [],
  ): Promise<void> {
    const storedPartnerPeople = await tx.query.partnerPeople.findMany({
      columns: { id: true },
      where: { partnerId },
    });
    const storedPartnerPersonIds = storedPartnerPeople.map(
      (person) => person.id,
    );
    const sentPartnerPersonIds = new Set(people.map((person) => person.id));
    const removedPartnerPersonIds = storedPartnerPersonIds.filter(
      (personId) => !sentPartnerPersonIds.has(personId),
    );

    if (removedPartnerPersonIds.length) {
      const orderUsingRemovedPartnerPerson = await tx.query.orders.findFirst({
        columns: { id: true },
        where: {
          partnerPersonId: { in: removedPartnerPersonIds },
          deletedAt: { isNull: true },
        },
      });

      if (orderUsingRemovedPartnerPerson) {
        throw new AppException(ErrorCode.E355, HttpStatus.CONFLICT);
      }

      // Đơn đã xoá mềm không còn hiển thị, không được giữ người liên hệ lại mãi qua FK `restrict`.
      await tx
        .update(orders)
        .set({ partnerPersonId: null })
        // Đơn còn sống được gán liên hệ sau lần kiểm trên thì để FK chặn, không gỡ âm thầm.
        .where(
          and(
            inArray(orders.partnerPersonId, removedPartnerPersonIds),
            isNotNull(orders.deletedAt),
          ),
        );

      await tx
        .delete(partnerPeople)
        .where(inArray(partnerPeople.id, removedPartnerPersonIds));
    }

    const newPartnerPeople: (typeof partnerPeople.$inferInsert)[] = [];
    for (const person of people) {
      const values = {
        partnerId,
        name: person.name,
        position: person.position ?? null,
        phoneNumber: person.phoneNumber ?? null,
        email: person.email ?? null,
        note: person.note ?? null,
        isPrimary: person.isPrimary ?? false,
      };

      if (person.id && storedPartnerPersonIds.includes(person.id)) {
        await tx
          .update(partnerPeople)
          .set(values)
          .where(eq(partnerPeople.id, person.id));
      } else {
        newPartnerPeople.push(values);
      }
    }

    if (newPartnerPeople.length) {
      await tx.insert(partnerPeople).values(newPartnerPeople);
    }
  }

  private async ensureBusinessPartnerExists(partnerId: string): Promise<void> {
    const partner = await this.db.query.businessPartners.findFirst({
      columns: { id: true },
      where: { id: partnerId, deletedAt: { isNull: true } },
    });

    if (!partner) {
      throw new AppException(ErrorCode.E009, HttpStatus.NOT_FOUND);
    }
  }

  private async validateCodeUniqueness(
    code: string,
    ignoredPartnerId?: string,
  ): Promise<void> {
    const duplicatePartner = await this.db.query.businessPartners.findFirst({
      columns: { id: true },
      where: {
        code,
        deletedAt: { isNull: true },
        id: ignoredPartnerId ? { ne: ignoredPartnerId } : EmptyFilter,
      },
    });

    if (duplicatePartner) {
      throw new AppException(ErrorCode.E024, HttpStatus.CONFLICT);
    }
  }

  private async validateTaxCodeUniqueness(
    taxCode: string,
    ignoredPartnerId?: string,
  ): Promise<void> {
    const duplicatePartner = await this.db.query.businessPartners.findFirst({
      columns: { id: true },
      where: {
        taxCode,
        id: ignoredPartnerId ? { ne: ignoredPartnerId } : EmptyFilter,
      },
    });

    if (duplicatePartner) {
      throw new AppException(ErrorCode.E025, HttpStatus.CONFLICT);
    }
  }

  private async ensurePartnerGroupExists(
    partnerGroupId: string,
  ): Promise<void> {
    const partnerGroup = await this.db.query.partnerGroups.findFirst({
      columns: { id: true },
      where: { id: partnerGroupId },
    });

    if (!partnerGroup) {
      throw new AppException(ErrorCode.E026, HttpStatus.NOT_FOUND);
    }
  }
}
