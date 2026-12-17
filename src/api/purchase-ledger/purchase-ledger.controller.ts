import { Controller, Get, Query, StreamableFile } from '@nestjs/common';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import { PurchaseLedgerService } from './purchase-ledger.service.js';
import {
  exportPurchaseLedgerReqSchema,
  type ExportPurchaseLedgerReq,
} from './schemas/export-purchase-ledger.req.schema.js';
import {
  getPurchaseLedgerReqSchema,
  type GetPurchaseLedgerReq,
} from './schemas/get-purchase-ledger.req.schema.js';
import type { PurchaseLedgerItemRes } from './schemas/purchase-ledger-item.res.schema.js';

@Controller('purchase-ledger')
export class PurchaseLedgerController {
  constructor(private readonly purchaseLedgerService: PurchaseLedgerService) {}

  @Get()
  @Permissions('purchasing:read')
  @ApiAuth({
    summary:
      'Sổ cái mua hàng — 1 dòng/1 dòng vật tư của đề xuất đã APPROVED, trạng thái tính lúc đọc',
  })
  getPurchaseLedgers(
    @Query({ schema: getPurchaseLedgerReqSchema })
    query: GetPurchaseLedgerReq,
  ): Promise<OffsetPaginatedDto<PurchaseLedgerItemRes>> {
    return this.purchaseLedgerService.getPurchaseLedgers(query);
  }

  @Get('export')
  @Permissions('purchasing:read')
  @ApiAuth({
    summary:
      'Xuất Excel sổ cái mua hàng — cùng bộ lọc GET /purchase-ledger, không phân trang',
  })
  exportPurchaseLedgers(
    @Query({ schema: exportPurchaseLedgerReqSchema })
    query: ExportPurchaseLedgerReq,
  ): Promise<StreamableFile> {
    return this.purchaseLedgerService.exportPurchaseLedgers(query);
  }
}
