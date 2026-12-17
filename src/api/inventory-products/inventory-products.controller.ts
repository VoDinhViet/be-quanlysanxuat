import { Controller, Get, Query, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { XLSX_MIME } from '../../common/utils/excel.js';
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

@ApiTags('Inventory Products')
@Controller('inventory-products')
export class InventoryProductsController {
  constructor(
    private readonly inventoryProductsService: InventoryProductsService,
  ) {}

  @Get()
  @Permissions('inventory:read')
  @ApiAuth({
    type: InventoryProductResDto,
    summary: 'Tồn kho thành phẩm (onHand/reserved/bomDemand/available/status)',
    isPaginated: true,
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
    fileType: XLSX_MIME,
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
    type: ProductLedgerEntryResDto,
    summary:
      'Sổ cái (thẻ kho) của một thành phẩm — lịch sử giao dịch kèm tồn luỹ kế sau từng giao dịch',
    isPaginated: true,
  })
  getProductLedger(
    @UUIDParam('itemId') itemId: string,
    @Query({ schema: getProductLedgerReqSchema })
    query: GetProductLedgerReq,
  ): Promise<OffsetPaginatedDto<ProductLedgerEntryResDto>> {
    return this.inventoryProductsService.getProductLedger(itemId, query);
  }
}
