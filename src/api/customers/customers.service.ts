import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { and, count, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { hasFields } from '../../common/utils/object.js';
import { extractPostgresError } from '../../common/utils/postgres-error.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  customerContacts,
  customers,
  CustomerSelect,
  orders,
  outboundOrders,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { CustomerContactResDto } from './dto/customer-contact.res.dto.js';
import { CustomerOptionResDto } from './dto/customer-option.res.dto.js';
import { CustomerResDto } from './dto/customer.res.dto.js';
import { CreateCustomerReqDto } from './dto/create-customer.req.dto.js';
import { GetCustomerOptionsReqDto } from './dto/get-customer-options.req.dto.js';
import { GetCustomersReqDto } from './dto/get-customers.req.dto.js';
import { PageCustomerResDto } from './dto/page-customer.res.dto.js';
import { UpdateCustomerReqDto } from './dto/update-customer.req.dto.js';

@Injectable()
export class CustomersService {
  // `customers` grows via bulk-seeded/imported data (unlike the hand-curated units/countries/roles
  // catalogues), so the unpaginated options list needs a hard ceiling.
  private static readonly OPTIONS_LIMIT = 100;

  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  async getCustomers(
    reqDto: GetCustomersReqDto,
  ): Promise<OffsetPaginatedDto<PageCustomerResDto>> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;
    const filtersOf = (table: typeof customers) =>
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
                  .select({ id: customerContacts.customerId })
                  .from(customerContacts)
                  .where(unaccentILike(customerContacts.name, keyword)),
              ),
            )
          : undefined,
        reqDto.status ? eq(table.status, reqDto.status) : undefined,
        reqDto.customerGroupId
          ? eq(table.customerGroupId, reqDto.customerGroupId)
          : undefined,
      );

    const [listedCustomers, [{ total }]] = await Promise.all([
      this.db.query.customers.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: reqDto.limit,
        offset: reqDto.offset,
        orderBy: { createdAt: 'desc' },
        with: {
          group: true,
          creatorBy: true,
          contacts: true,
        },
      }),
      this.db
        .select({ total: count() })
        .from(customers)
        .where(filtersOf(customers)),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(PageCustomerResDto, listedCustomers, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, reqDto),
    );
  }

  async getCustomerOptions(
    reqDto: GetCustomerOptionsReqDto,
  ): Promise<CustomerOptionResDto[]> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;

    const matchedCustomers = await this.db.query.customers.findMany({
      where: {
        deletedAt: { isNull: true },
        // Narrower than `getCustomers`: only `code`/`name`, since those are the only fields this
        // DTO exposes — matching on taxCode/email/contact name would look like a wrong result.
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
      limit: CustomersService.OPTIONS_LIMIT,
    });

    return plainToInstance(CustomerOptionResDto, matchedCustomers, {
      excludeExtraneousValues: true,
    });
  }

  async getCustomer(customerId: string): Promise<CustomerResDto> {
    const customer = await this.db.query.customers.findFirst({
      where: { id: customerId, deletedAt: { isNull: true } },
      with: {
        group: true,
        creatorBy: true,
        contacts: true,
      },
    });

    if (!customer) {
      throw new AppException(ErrorCode.E009, HttpStatus.NOT_FOUND);
    }

    return plainToInstance(CustomerResDto, customer, {
      excludeExtraneousValues: true,
    });
  }

  async getCustomerContacts(
    customerId: string,
  ): Promise<CustomerContactResDto[]> {
    await this.ensureCustomerExists(customerId);

    const contacts = await this.db.query.customerContacts.findMany({
      where: { customerId },
      // Primary contact first, then oldest first.
      orderBy: { isPrimary: 'desc', createdAt: 'asc' },
    });

    return plainToInstance(CustomerContactResDto, contacts, {
      excludeExtraneousValues: true,
    });
  }

  async createCustomer(
    reqDto: CreateCustomerReqDto,
    userId: string,
  ): Promise<void> {
    await this.validateCodeUniqueness(reqDto.code);
    if (reqDto.taxCode) {
      await this.validateTaxCodeUniqueness(reqDto.taxCode);
    }
    await this.ensureCustomerGroupExists(reqDto.customerGroupId);

    // `contacts` lives in its own table, not a column on `customers` — peel it off so the rest of
    // the DTO spreads straight onto the row.
    const { contacts, ...customerFields } = reqDto;

    await this.db.transaction(async (tx) => {
      let customer: CustomerSelect;
      try {
        [customer] = await tx
          .insert(customers)
          .values({
            ...customerFields,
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

      if (contacts?.length) {
        await this.replaceContacts(tx, customer.id, contacts);
      }
    });
  }

  async updateCustomer(
    customerId: string,
    reqDto: UpdateCustomerReqDto,
  ): Promise<void> {
    await this.ensureCustomerExists(customerId);

    if (reqDto.code) {
      await this.validateCodeUniqueness(reqDto.code, customerId);
    }
    if (reqDto.taxCode) {
      await this.validateTaxCodeUniqueness(reqDto.taxCode, customerId);
    }
    if (reqDto.customerGroupId) {
      await this.ensureCustomerGroupExists(reqDto.customerGroupId);
    }

    const { contacts, ...customerFields } = reqDto;

    await this.db.transaction(async (tx) => {
      try {
        // `updated_at` is bumped by the column's own `$onUpdate`. Body chỉ có `contacts` thì không còn
        // cột nào để set.
        if (hasFields(customerFields)) {
          await tx
            .update(customers)
            .set(customerFields)
            .where(eq(customers.id, customerId));
        }
      } catch (error) {
        // Mã client tự gửi vẫn còn TOCTOU giữa `validateCodeUniqueness` và `UPDATE` — bắt ở đây
        // thay vì để lỗi Postgres thô 500 lọt ra ngoài.
        if (extractPostgresError(error)?.code === '23505') {
          throw new AppException(ErrorCode.E024, HttpStatus.CONFLICT);
        }
        throw error;
      }

      if (contacts) {
        await this.replaceContacts(tx, customerId, contacts);
      }
    });
  }

  async deleteCustomer(customerId: string): Promise<void> {
    await this.ensureCustomerExists(customerId);
    await this.ensureCustomerNotInUse(customerId);

    await this.db
      .update(customers)
      .set({ deletedAt: new Date() })
      .where(eq(customers.id, customerId));
  }

  /** Chặn xoá khi còn `orders`/`outbound_orders` trỏ tới — cả hai FK là `restrict`, xoá mềm không
   * tự kích hoạt ràng buộc đó nên phải tự kiểm ở tầng service. Cố ý không lọc
   * `isNull(orders.deletedAt)`: đơn đã xoá mềm vẫn là dòng thật đang giữ FK. */
  private async ensureCustomerNotInUse(customerId: string): Promise<void> {
    const [[order], [outboundOrder]] = await Promise.all([
      this.db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.customerId, customerId))
        .limit(1),
      this.db
        .select({ id: outboundOrders.id })
        .from(outboundOrders)
        .where(eq(outboundOrders.customerId, customerId))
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
  private async replaceContacts(
    tx: DbTransaction,
    customerId: string,
    contacts: CreateCustomerReqDto['contacts'] = [],
  ): Promise<void> {
    const storedContacts = await tx.query.customerContacts.findMany({
      columns: { id: true },
      where: { customerId },
    });
    const storedContactIds = storedContacts.map((contact) => contact.id);
    const sentContactIds = new Set(contacts.map((contact) => contact.id));
    const removedContactIds = storedContactIds.filter(
      (contactId) => !sentContactIds.has(contactId),
    );

    if (removedContactIds.length) {
      const orderWithRemovedContact = await tx.query.orders.findFirst({
        columns: { id: true },
        where: {
          customerContactId: { in: removedContactIds },
          deletedAt: { isNull: true },
        },
      });

      if (orderWithRemovedContact) {
        throw new AppException(ErrorCode.E355, HttpStatus.CONFLICT);
      }

      // Đơn đã xoá mềm không còn hiển thị, không được giữ người liên hệ lại mãi qua FK `restrict`.
      await tx
        .update(orders)
        .set({ customerContactId: null })
        // Đơn còn sống được gán liên hệ sau lần kiểm trên thì để FK chặn, không gỡ âm thầm.
        .where(
          and(
            inArray(orders.customerContactId, removedContactIds),
            isNotNull(orders.deletedAt),
          ),
        );

      await tx
        .delete(customerContacts)
        .where(inArray(customerContacts.id, removedContactIds));
    }

    const newContacts: (typeof customerContacts.$inferInsert)[] = [];
    for (const contact of contacts) {
      const values = {
        customerId,
        name: contact.name,
        position: contact.position ?? null,
        phoneNumber: contact.phoneNumber ?? null,
        email: contact.email ?? null,
        note: contact.note ?? null,
        isPrimary: contact.isPrimary ?? false,
      };

      if (contact.id && storedContactIds.includes(contact.id)) {
        await tx
          .update(customerContacts)
          .set(values)
          .where(eq(customerContacts.id, contact.id));
      } else {
        newContacts.push(values);
      }
    }

    if (newContacts.length) {
      await tx.insert(customerContacts).values(newContacts);
    }
  }

  private async ensureCustomerExists(customerId: string): Promise<void> {
    const customer = await this.db.query.customers.findFirst({
      columns: { id: true },
      where: { id: customerId, deletedAt: { isNull: true } },
    });

    if (!customer) {
      throw new AppException(ErrorCode.E009, HttpStatus.NOT_FOUND);
    }
  }

  private async validateCodeUniqueness(
    code: string,
    ignoredCustomerId?: string,
  ): Promise<void> {
    const duplicateCustomer = await this.db.query.customers.findFirst({
      columns: { id: true },
      where: {
        code,
        deletedAt: { isNull: true },
        id: ignoredCustomerId ? { ne: ignoredCustomerId } : EmptyFilter,
      },
    });

    if (duplicateCustomer) {
      throw new AppException(ErrorCode.E024, HttpStatus.CONFLICT);
    }
  }

  private async validateTaxCodeUniqueness(
    taxCode: string,
    ignoredCustomerId?: string,
  ): Promise<void> {
    const duplicateCustomer = await this.db.query.customers.findFirst({
      columns: { id: true },
      where: {
        taxCode,
        id: ignoredCustomerId ? { ne: ignoredCustomerId } : EmptyFilter,
      },
    });

    if (duplicateCustomer) {
      throw new AppException(ErrorCode.E025, HttpStatus.CONFLICT);
    }
  }

  private async ensureCustomerGroupExists(
    customerGroupId: string,
  ): Promise<void> {
    const customerGroup = await this.db.query.customerGroups.findFirst({
      columns: { id: true },
      where: { id: customerGroupId },
    });

    if (!customerGroup) {
      throw new AppException(ErrorCode.E026, HttpStatus.NOT_FOUND);
    }
  }
}
