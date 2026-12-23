import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  asc,
  eq,
  exists,
  getTableColumns,
  isNull,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';

import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  bomLines,
  businessPartners,
  files,
  items,
  ItemType,
  productOperations,
  SuppliedByParty,
  units,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { productTreeIdsQuery } from './product-structure.query.js';
import {
  bomLineResSchema,
  type BomLineRes,
} from './schemas/bom-line.res.schema.js';
import type { CreateBomLineReq } from './schemas/create-bom-line.req.schema.js';
import {
  productUsingItemResSchema,
  type ProductUsingItemRes,
} from './schemas/product-using-item.res.schema.js';
import type { UpdateBomLineReq } from './schemas/update-bom-line.req.schema.js';

@Injectable()
export class BomsService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getBomLines(productId: string): Promise<BomLineRes[]> {
    await this.ensureItemExists(productId);

    const childLines = alias(bomLines, 'child_line');
    const lines = await this.db
      .select({
        id: bomLines.id,
        type: items.type,
        itemId: bomLines.itemId,
        code: items.code,
        revision: items.revision,
        name: items.name,
        unit: getTableColumns(units),
        image: getTableColumns(files),
        quantity: bomLines.quantity,
        productOperationId: bomLines.productOperationId,
        suppliedBy: bomLines.suppliedBy,
        note: bomLines.note,
        hasBom: exists(
          this.db
            .select({ id: childLines.id })
            .from(childLines)
            .where(
              and(
                eq(childLines.productId, bomLines.itemId),
                isNull(childLines.deletedAt),
              ),
            ),
        ),
      })
      .from(bomLines)
      .innerJoin(items, eq(items.id, bomLines.itemId))
      .innerJoin(units, eq(units.id, items.unitId))
      .leftJoin(files, eq(files.id, items.imageFileId))
      .where(and(eq(bomLines.productId, productId), isNull(bomLines.deletedAt)))
      .orderBy(asc(bomLines.createdAt));

    return z.array(bomLineResSchema).parse(lines);
  }

  async getProductsUsingItem(itemId: string): Promise<ProductUsingItemRes[]> {
    await this.ensureItemExists(itemId);

    const products = await this.db
      .select({
        bomLineId: bomLines.id,
        productId: items.id,
        code: items.code,
        revision: items.revision,
        name: items.name,
        partner: {
          id: businessPartners.id,
          code: businessPartners.code,
          name: businessPartners.name,
        },
        quantity: bomLines.quantity,
      })
      .from(bomLines)
      .innerJoin(items, eq(items.id, bomLines.productId))
      .leftJoin(businessPartners, eq(businessPartners.id, items.partnerId))
      .where(
        and(
          eq(bomLines.itemId, itemId),
          isNull(bomLines.deletedAt),
          isNull(items.deletedAt),
        ),
      )
      .orderBy(asc(items.code), asc(items.revision));

    return z.array(productUsingItemResSchema).parse(products);
  }

  async createBomLine(
    productId: string,
    body: CreateBomLineReq,
    userId: string,
  ): Promise<void> {
    await this.ensureProductExists(productId);
    const item = await this.ensureItemExists(body.itemId);
    if (item.type === ItemType.FG) {
      this.ensureSubProductQuantityValid(body.quantity);
    }

    await this.db.transaction(async (tx) => {
      await this.lockProductOperation(tx, productId, body.productOperationId);
      if (item.type === ItemType.FG) {
        await this.ensureNoProductCycle(tx, productId, item.id);
      }

      const [createdLine] = await tx
        .insert(bomLines)
        .values({
          ...body,
          productId,
          suppliedBy:
            item.type === ItemType.SUPPLY
              ? (body.suppliedBy ?? SuppliedByParty.PURCHASED)
              : null,
          createdBy: userId,
        })
        .onConflictDoNothing()
        .returning({ id: bomLines.id });

      if (!createdLine) {
        throw new AppException(ErrorCode.E245, HttpStatus.CONFLICT);
      }
    });
  }

  async updateBomLine(
    productId: string,
    bomLineId: string,
    body: UpdateBomLineReq,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const line = await this.lockActiveBomLine(tx, productId, bomLineId);
      if (body.quantity !== undefined && line.itemType === ItemType.FG) {
        this.ensureSubProductQuantityValid(body.quantity);
      }
      if (body.productOperationId !== undefined) {
        await this.lockProductOperation(tx, productId, body.productOperationId);
        await this.validateBomLineUniqueness(tx, {
          productId,
          itemId: line.itemId,
          productOperationId: body.productOperationId,
          ignoredBomLineId: bomLineId,
        });
      }

      const changes =
        line.itemType === ItemType.FG
          ? { ...body, suppliedBy: undefined }
          : body;
      await tx.update(bomLines).set(changes).where(eq(bomLines.id, bomLineId));
    });
  }

  async deleteBomLine(
    productId: string,
    bomLineId: string,
    userId: string,
  ): Promise<void> {
    const [deletedLine] = await this.db
      .update(bomLines)
      .set({ deletedAt: new Date(), deletedBy: userId })
      .where(
        and(
          eq(bomLines.id, bomLineId),
          eq(bomLines.productId, productId),
          isNull(bomLines.deletedAt),
        ),
      )
      .returning({ id: bomLines.id });

    if (!deletedLine) {
      throw new AppException(ErrorCode.E050, HttpStatus.NOT_FOUND);
    }
  }

  async ensureItemExists(
    itemId: string,
  ): Promise<{ id: string; type: ItemType }> {
    const item = await this.db.query.items.findFirst({
      columns: { id: true, type: true },
      where: { id: itemId, deletedAt: { isNull: true } },
    });

    if (!item) {
      throw new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND);
    }

    return item;
  }

  async ensureProductExists(productId: string): Promise<void> {
    const product = await this.ensureItemExists(productId);

    if (product.type === ItemType.SUPPLY) {
      throw new AppException(ErrorCode.E111, HttpStatus.BAD_REQUEST);
    }
  }

  private ensureSubProductQuantityValid(quantity: number): void {
    if (!Number.isInteger(quantity)) {
      throw new AppException(ErrorCode.E055, HttpStatus.BAD_REQUEST);
    }
  }

  private async lockProductOperation(
    tx: DbTransaction,
    productId: string,
    productOperationId: string,
  ): Promise<void> {
    const [productOperation] = await tx
      .select({ id: productOperations.id })
      .from(productOperations)
      .where(
        and(
          eq(productOperations.id, productOperationId),
          eq(productOperations.productId, productId),
          isNull(productOperations.deletedAt),
        ),
      )
      .for('share');

    if (!productOperation) {
      throw new AppException(ErrorCode.E109, HttpStatus.NOT_FOUND);
    }
  }

  private async ensureNoProductCycle(
    tx: DbTransaction,
    productId: string,
    childProductId: string,
  ): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('bom_products'))`,
    );
    const [{ found }] = await tx.execute<{ found: boolean }>(
      sql`select ${productId}::uuid in ${productTreeIdsQuery([childProductId])} as found`,
    );

    if (found) {
      throw new AppException(ErrorCode.E371, HttpStatus.BAD_REQUEST);
    }
  }

  private async lockActiveBomLine(
    tx: DbTransaction,
    productId: string,
    bomLineId: string,
  ): Promise<{ itemId: string; itemType: ItemType }> {
    const [line] = await tx
      .select({ itemId: bomLines.itemId, itemType: items.type })
      .from(bomLines)
      .innerJoin(items, eq(items.id, bomLines.itemId))
      .where(
        and(
          eq(bomLines.id, bomLineId),
          eq(bomLines.productId, productId),
          isNull(bomLines.deletedAt),
        ),
      )
      .for('update', { of: bomLines });

    if (!line) {
      throw new AppException(ErrorCode.E050, HttpStatus.NOT_FOUND);
    }

    return line;
  }

  private async validateBomLineUniqueness(
    tx: DbTransaction,
    params: {
      productId: string;
      itemId: string;
      productOperationId: string;
      ignoredBomLineId: string;
    },
  ): Promise<void> {
    const duplicate = await tx.query.bomLines.findFirst({
      columns: { id: true },
      where: {
        productId: params.productId,
        itemId: params.itemId,
        productOperationId: params.productOperationId,
        id: { ne: params.ignoredBomLineId },
        deletedAt: { isNull: true },
      },
    });

    if (duplicate) {
      throw new AppException(ErrorCode.E245, HttpStatus.CONFLICT);
    }
  }
}
