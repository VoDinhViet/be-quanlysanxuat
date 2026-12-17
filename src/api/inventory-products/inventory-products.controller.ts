import { Controller, Get, Query, StreamableFile } from '@nestjs/common';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import {
  type ExportInventoryProductsReq,
  exportInventoryProductsReqSchema,
} from './schemas/export-inventory-products.req.schema.js';
import {
  type GetInventoryProductsReq,
  getInventoryProductsReqSchema,
} from './schemas/get-inventory-products.req.schema.js';
import {
  type GetProductLedgerReq,
  getProductLedgerReqSchema,
} from './schemas/get-product-ledger.req.schema.js';
import { InventoryProductsService } from './inventory-products.service.js';
import type { InventoryProductRes } from './schemas/inventory-product.res.schema.js';
import type { ProductLedgerEntryRes } from './schemas/product-ledger-entry.res.schema.js';

@Controller('inventory-products')
export class InventoryProductsController {
  constructor(
    private readonly inventoryProductsService: InventoryProductsService,
  ) {}

  @Get()
  @Permissions('inventory:read')
  @ApiAuth({
    summary: 'Tồn kho thành phẩm (onHand/reserved/bomDemand/available/status)',
  })
  getInventoryProducts(
    @Query({ schema: getInventoryProductsReqSchema })
    query: GetInventoryProductsReq,
  ): Promise<OffsetPaginatedDto<InventoryProductRes>> {
    return this.inventoryProductsService.getInventoryProducts(query);
  }

  @Get('export')
  @Permissions('inventory:read')
  @ApiAuth({
    summary:
      'Xuất Excel tồn kho thành phẩm — cùng bộ lọc GET /inventory-products, không phân trang (tối đa 10.000 dòng, quá thì E336)',
  })
  exportInventoryProducts(
    @Query({ schema: exportInventoryProductsReqSchema })
    query: ExportInventoryProductsReq,
  ): Promise<StreamableFile> {
    return this.inventoryProductsService.exportInventoryProducts(query);
  }

  @Get(':itemId/ledger')
  @Permissions('inventory:read')
  @ApiAuth({
    summary:
      'Sổ cái (thẻ kho) của một thành phẩm — lịch sử giao dịch kèm tồn luỹ kế sau từng giao dịch',
  })
  getProductLedger(
    @UUIDParam('itemId') itemId: string,
    @Query({ schema: getProductLedgerReqSchema })
    query: GetProductLedgerReq,
  ): Promise<OffsetPaginatedDto<ProductLedgerEntryRes>> {
    return this.inventoryProductsService.getProductLedger(itemId, query);
  }
}
