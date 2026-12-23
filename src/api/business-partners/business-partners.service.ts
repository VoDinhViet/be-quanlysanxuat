import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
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
import type { CreateBusinessPartnerReq } from './schemas/create-business-partner.req.schema.js';
import type { GetBusinessPartnerOptionsReq } from './schemas/get-business-partner-options.req.schema.js';
import type { GetBusinessPartnersReq } from './schemas/get-business-partners.req.schema.js';
import type { UpdateBusinessPartnerReq } from './schemas/update-business-partner.req.schema.js';
import { z } from 'zod';
import {
  businessPartnerOptionResSchema,
  type BusinessPartnerOptionRes,
} from './schemas/business-partner-option.res.schema.js';
import {
  businessPartnerResSchema,
  type BusinessPartnerRes,
} from './schemas/business-partner.res.schema.js';
import {
  pageBusinessPartnerResSchema,
  type PageBusinessPartnerRes,
} from './schemas/page-business-partner.res.schema.js';
import {
  partnerPersonResSchema,
  type PartnerPersonRes,
} from './schemas/partner-person.res.schema.js';

@Injectable()
export class BusinessPartnersService {
  private static readonly OPTIONS_LIMIT = 100;

  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getBusinessPartners(
    query: GetBusinessPartnersReq,
  ): Promise<OffsetPaginatedDto<PageBusinessPartnerRes>> {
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
      z.array(pageBusinessPartnerResSchema).parse(listedPartners),
      new OffsetPaginationDto(total, query),
    );
  }

  async getBusinessPartnerOptions(
    query: GetBusinessPartnerOptionsReq,
  ): Promise<BusinessPartnerOptionRes[]> {
    const keyword = query.q ? containsPattern(query.q) : undefined;

    const matchedPartners = await this.db.query.businessPartners.findMany({
      where: {
        deletedAt: { isNull: true },
        RAW: (table) =>
          keyword
            ? (or(
                unaccentILike(table.code, keyword),
                unaccentILike(table.name, keyword),
              ) ?? EmptyFilter)
            : EmptyFilter,
      },
      orderBy: { name: 'asc' },
      limit: BusinessPartnersService.OPTIONS_LIMIT,
    });

    return z.array(businessPartnerOptionResSchema).parse(matchedPartners);
  }

  async getBusinessPartner(partnerId: string): Promise<BusinessPartnerRes> {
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

    return businessPartnerResSchema.parse(partner);
  }

  async getPartnerPeople(partnerId: string): Promise<PartnerPersonRes[]> {
    await this.ensureBusinessPartnerExists(partnerId);

    const people = await this.db.query.partnerPeople.findMany({
      where: { partnerId },
      orderBy: { isPrimary: 'desc', createdAt: 'asc' },
    });

    return z.array(partnerPersonResSchema).parse(people);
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
        if (hasFields(partnerFields)) {
          await tx
            .update(businessPartners)
            .set(partnerFields)
            .where(eq(businessPartners.id, partnerId));
        }
      } catch (error) {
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

      await tx
        .update(orders)
        .set({ partnerPersonId: null })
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
