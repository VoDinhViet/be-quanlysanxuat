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
import { InventoryProductResDto } from './dto/inventory-product.res.dto.js';
import { ProductLedgerEntryResDto } from './dto/product-ledger-entry.res.dto.js';
import { InventoryProductsService } from './inventory-products.service.js';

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
  ): Promise<OffsetPaginatedDto<InventoryProductResDto>> {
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
  ): Promise<OffsetPaginatedDto<ProductLedgerEntryResDto>> {
    return this.inventoryProductsService.getProductLedger(itemId, query);
  }
}
