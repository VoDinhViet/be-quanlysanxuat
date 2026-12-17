import { Controller, Get, Query, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { XLSX_MIME } from '../../common/utils/excel.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import { PurchaseLedgerItemResDto } from './dto/purchase-ledger-item.res.dto.js';
import { PurchaseLedgerService } from './purchase-ledger.service.js';
import {
  exportPurchaseLedgerReqSchema,
  type ExportPurchaseLedgerReq,
} from './schemas/export-purchase-ledger.req.schema.js';
import {
  getPurchaseLedgerReqSchema,
  type GetPurchaseLedgerReq,
} from './schemas/get-purchase-ledger.req.schema.js';

@ApiTags('Purchase Ledger')
@Controller('purchase-ledger')
export class PurchaseLedgerController {
  constructor(private readonly purchaseLedgerService: PurchaseLedgerService) {}

  @Get()
  @Permissions('purchasing:read')
  @ApiAuth({
    type: PurchaseLedgerItemResDto,
    summary:
      'Sổ cái mua hàng — 1 dòng/1 dòng vật tư của đề xuất đã APPROVED, trạng thái tính lúc đọc',
    isPaginated: true,
  })
  getPurchaseLedgers(
    @Query({ schema: getPurchaseLedgerReqSchema })
    query: GetPurchaseLedgerReq,
  ): Promise<OffsetPaginatedDto<PurchaseLedgerItemResDto>> {
    return this.purchaseLedgerService.getPurchaseLedgers(query);
  }

  @Get('export')
  @Permissions('purchasing:read')
  @ApiAuth({
    summary:
      'Xuất Excel sổ cái mua hàng — cùng bộ lọc GET /purchase-ledger, không phân trang',
    fileType: XLSX_MIME,
  })
  exportPurchaseLedgers(
    @Query({ schema: exportPurchaseLedgerReqSchema })
    query: ExportPurchaseLedgerReq,
  ): Promise<StreamableFile> {
    return this.purchaseLedgerService.exportPurchaseLedgers(query);
  }
}
