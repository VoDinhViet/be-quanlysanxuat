import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { and, count, eq, inArray, isNull, or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto';
import { hasFields } from '../../common/utils/object';
import { extractPostgresError } from '../../common/utils/postgres-error';
import { unaccentILike } from '../../common/utils/search';
import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import type { Database, DbTransaction } from '../../database/database.type';
import {
  clientContacts,
  clients,
  ClientSelect,
  orders,
  outboundOrders,
} from '../../database/schemas';
import { AppException } from '../../exceptions/app.exception';
import { ClientContactResDto } from './dto/client-contact.res.dto';
import { ClientOptionResDto } from './dto/client-option.res.dto';
import { ClientResDto } from './dto/client.res.dto';
import { CreateClientReqDto } from './dto/create-client.req.dto';
import { GetClientOptionsReqDto } from './dto/get-client-options.req.dto';
import { GetClientsReqDto } from './dto/get-clients.req.dto';
import { PageClientResDto } from './dto/page-client.res.dto';
import { UpdateClientReqDto } from './dto/update-client.req.dto';

@Injectable()
export class ClientsService {
  // `clients` grows via bulk-seeded/imported data (unlike the hand-curated units/countries/roles
  // catalogues), so the unpaginated options list needs a hard ceiling.
  private static readonly OPTIONS_LIMIT = 100;

  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  async getClients(
    reqDto: GetClientsReqDto,
  ): Promise<OffsetPaginatedDto<PageClientResDto>> {
    const keyword = reqDto.q ? `%${reqDto.q}%` : undefined;
    const filtersOf = (table: typeof clients) =>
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
                  .select({ id: clientContacts.clientId })
                  .from(clientContacts)
                  .where(unaccentILike(clientContacts.name, keyword)),
              ),
            )
          : undefined,
        reqDto.status ? eq(table.status, reqDto.status) : undefined,
        reqDto.clientGroupId
          ? eq(table.clientGroupId, reqDto.clientGroupId)
          : undefined,
      );

    const [listedClients, [{ total }]] = await Promise.all([
      this.db.query.clients.findMany({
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
        .from(clients)
        .where(filtersOf(clients)),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(PageClientResDto, listedClients, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, reqDto),
    );
  }

  async getClientOptions(
    reqDto: GetClientOptionsReqDto,
  ): Promise<ClientOptionResDto[]> {
    const keyword = reqDto.q ? `%${reqDto.q}%` : undefined;

    const matchedClients = await this.db.query.clients.findMany({
      where: {
        deletedAt: { isNull: true },
        // Narrower than `getClients`: only `code`/`name`, since those are the only fields this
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
      limit: ClientsService.OPTIONS_LIMIT,
    });

    return plainToInstance(ClientOptionResDto, matchedClients, {
      excludeExtraneousValues: true,
    });
  }

  async getClient(clientId: string): Promise<ClientResDto> {
    const client = await this.db.query.clients.findFirst({
      where: { id: clientId, deletedAt: { isNull: true } },
      with: {
        group: true,
        creatorBy: true,
        contacts: true,
      },
    });

    if (!client) {
      throw new AppException(ErrorCode.E009, HttpStatus.NOT_FOUND);
    }

    return plainToInstance(ClientResDto, client, {
      excludeExtraneousValues: true,
    });
  }

  async getClientContacts(clientId: string): Promise<ClientContactResDto[]> {
    await this.ensureClientExists(clientId);

    const contacts = await this.db.query.clientContacts.findMany({
      where: { clientId },
      // Primary contact first, then oldest first.
      orderBy: { isPrimary: 'desc', createdAt: 'asc' },
    });

    return plainToInstance(ClientContactResDto, contacts, {
      excludeExtraneousValues: true,
    });
  }

  async createClient(
    reqDto: CreateClientReqDto,
    userId: string,
  ): Promise<void> {
    await this.validateCodeUniqueness(reqDto.code);
    if (reqDto.taxCode) {
      await this.validateTaxCodeUniqueness(reqDto.taxCode);
    }
    await this.ensureClientGroupExists(reqDto.clientGroupId);

    // `contacts` lives in its own table, not a column on `clients` — peel it off so the rest of
    // the DTO spreads straight onto the row.
    const { contacts, ...clientFields } = reqDto;

    await this.db.transaction(async (tx) => {
      let client: ClientSelect;
      try {
        [client] = await tx
          .insert(clients)
          .values({
            ...clientFields,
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
        await this.replaceContacts(tx, client.id, contacts);
      }
    });
  }

  async updateClient(
    clientId: string,
    reqDto: UpdateClientReqDto,
  ): Promise<void> {
    await this.ensureClientExists(clientId);

    if (reqDto.code) {
      await this.validateCodeUniqueness(reqDto.code, clientId);
    }
    if (reqDto.taxCode) {
      await this.validateTaxCodeUniqueness(reqDto.taxCode, clientId);
    }
    if (reqDto.clientGroupId) {
      await this.ensureClientGroupExists(reqDto.clientGroupId);
    }

    const { contacts, ...clientFields } = reqDto;

    await this.db.transaction(async (tx) => {
      try {
        // `updated_at` is bumped by the column's own `$onUpdate`. Body chỉ có `contacts` thì không còn
        // cột nào để set.
        if (hasFields(clientFields)) {
          await tx
            .update(clients)
            .set(clientFields)
            .where(eq(clients.id, clientId));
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
        await this.replaceContacts(tx, clientId, contacts);
      }
    });
  }

  async deleteClient(clientId: string): Promise<void> {
    await this.ensureClientExists(clientId);
    await this.ensureClientNotInUse(clientId);

    await this.db
      .update(clients)
      .set({ deletedAt: new Date() })
      .where(eq(clients.id, clientId));
  }

  /** Chặn xoá khi còn `orders`/`outbound_orders` trỏ tới — cả hai FK là `restrict`, xoá mềm không
   * tự kích hoạt ràng buộc đó nên phải tự kiểm ở tầng service. Cố ý không lọc
   * `isNull(orders.deletedAt)`: đơn đã xoá mềm vẫn là dòng thật đang giữ FK. */
  private async ensureClientNotInUse(clientId: string): Promise<void> {
    const [[order], [outboundOrder]] = await Promise.all([
      this.db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.clientId, clientId))
        .limit(1),
      this.db
        .select({ id: outboundOrders.id })
        .from(outboundOrders)
        .where(eq(outboundOrders.clientId, clientId))
        .limit(1),
    ]);

    if (order || outboundOrder) {
      throw new AppException(ErrorCode.E246, HttpStatus.CONFLICT);
    }
  }

  private async replaceContacts(
    tx: DbTransaction,
    clientId: string,
    contacts: CreateClientReqDto['contacts'],
  ): Promise<void> {
    await tx
      .delete(clientContacts)
      .where(eq(clientContacts.clientId, clientId));

    if (contacts?.length) {
      await tx.insert(clientContacts).values(
        contacts.map((contact) => ({
          clientId,
          name: contact.name,
          position: contact.position,
          phoneNumber: contact.phoneNumber,
          email: contact.email,
          note: contact.note,
          isPrimary: contact.isPrimary ?? false,
        })),
      );
    }
  }

  private async ensureClientExists(clientId: string): Promise<void> {
    const client = await this.db.query.clients.findFirst({
      columns: { id: true },
      where: { id: clientId, deletedAt: { isNull: true } },
    });

    if (!client) {
      throw new AppException(ErrorCode.E009, HttpStatus.NOT_FOUND);
    }
  }

  private async validateCodeUniqueness(
    code: string,
    ignoredClientId?: string,
  ): Promise<void> {
    const duplicateClient = await this.db.query.clients.findFirst({
      columns: { id: true },
      where: {
        code,
        deletedAt: { isNull: true },
        id: ignoredClientId ? { ne: ignoredClientId } : EmptyFilter,
      },
    });

    if (duplicateClient) {
      throw new AppException(ErrorCode.E024, HttpStatus.CONFLICT);
    }
  }

  private async validateTaxCodeUniqueness(
    taxCode: string,
    ignoredClientId?: string,
  ): Promise<void> {
    const duplicateClient = await this.db.query.clients.findFirst({
      columns: { id: true },
      where: {
        taxCode,
        id: ignoredClientId ? { ne: ignoredClientId } : EmptyFilter,
      },
    });

    if (duplicateClient) {
      throw new AppException(ErrorCode.E025, HttpStatus.CONFLICT);
    }
  }

  private async ensureClientGroupExists(clientGroupId: string): Promise<void> {
    const clientGroup = await this.db.query.clientGroups.findFirst({
      columns: { id: true },
      where: { id: clientGroupId },
    });

    if (!clientGroup) {
      throw new AppException(ErrorCode.E026, HttpStatus.NOT_FOUND);
    }
  }
}
