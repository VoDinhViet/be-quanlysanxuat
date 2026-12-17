import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Patch,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { XLSX_MIME } from '../../common/utils/excel.js';
import { ReceiptStockKind } from '../../database/schemas/index.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import {
  updateDocumentFilesReqSchema,
  type UpdateDocumentFilesReq,
} from '../files/schemas/update-document-files.req.schema.js';
import { PurchaseChainNotesResDto } from '../purchase-notes/dto/purchase-chain-notes.res.dto.js';
import { PurchaseNotesService } from '../purchase-notes/purchase-notes.service.js';
import {
  createInventoryReceiptReqSchema,
  type CreateInventoryReceiptReq,
} from './schemas/create-inventory-receipt.req.schema.js';
import {
  exportInventoryReceiptsReqSchema,
  type ExportInventoryReceiptsReq,
} from './schemas/export-inventory-receipts.req.schema.js';
import {
  getInventoryReceiptStatusStatsReqSchema,
  type GetInventoryReceiptStatusStatsReq,
} from './schemas/get-inventory-receipt-status-stats.req.schema.js';
import {
  getInventoryReceiptsReqSchema,
  type GetInventoryReceiptsReq,
} from './schemas/get-inventory-receipts.req.schema.js';
import { InventoryReceiptStatusStatResDto } from './dto/inventory-receipt-status-stat.res.dto.js';
import { InventoryReceiptResDto } from './dto/inventory-receipt.res.dto.js';
import { PageInventoryReceiptResDto } from './dto/page-inventory-receipt.res.dto.js';
import {
  updateInventoryReceiptReqSchema,
  type UpdateInventoryReceiptReq,
} from './schemas/update-inventory-receipt.req.schema.js';
import { InventoryReceiptsSummaryService } from './inventory-receipts-summary.service.js';
import { InventoryReceiptsService } from './inventory-receipts.service.js';

@ApiTags('Inventory Receipts')
@Controller('inventory-receipts')
export class InventoryReceiptsController {
  constructor(
    private readonly inventoryReceiptsService: InventoryReceiptsService,
    private readonly purchaseNotesService: PurchaseNotesService,
    private readonly inventoryReceiptsSummaryService: InventoryReceiptsSummaryService,
  ) {}

  @Get()
  @Permissions('inventory:read')
  @ApiAuth({
    type: PageInventoryReceiptResDto,
    summary: 'List inventory receipts (phiếu nhập kho)',
    isPaginated: true,
  })
  getInventoryReceipts(
    @Query({ schema: getInventoryReceiptsReqSchema })
    query: GetInventoryReceiptsReq,
  ): Promise<OffsetPaginatedDto<PageInventoryReceiptResDto>> {
    return this.inventoryReceiptsService.getInventoryReceipts(
      query,
      ReceiptStockKind.MATERIAL,
    );
  }

  // Khai trước ':receiptId' để 'export' không bị bắt nhầm thành id — cùng lý do 'status-stats' bên dưới.
  @Get('export')
  @Permissions('inventory:read')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách phiếu nhập kho vật tư — cùng bộ lọc GET /inventory-receipts, không phân trang (tối đa 10.000 dòng, quá thì E336)',
    fileType: XLSX_MIME,
  })
  exportInventoryReceipts(
    @Query({ schema: exportInventoryReceiptsReqSchema })
    query: ExportInventoryReceiptsReq,
  ): Promise<StreamableFile> {
    return this.inventoryReceiptsService.exportInventoryReceipts(
      query,
      ReceiptStockKind.MATERIAL,
    );
  }

  // Khai trước ':receiptId' để 'status-stats' không bị bắt nhầm thành id.
  @Get('status-stats')
  @Permissions('inventory:read')
  @ApiAuth({
    type: InventoryReceiptStatusStatResDto,
    isArray: true,
    summary: 'Inventory receipt counts by receipt type and status',
  })
  getReceiptStatusStats(
    @Query({ schema: getInventoryReceiptStatusStatsReqSchema })
    query: GetInventoryReceiptStatusStatsReq,
  ): Promise<InventoryReceiptStatusStatResDto[]> {
    return this.inventoryReceiptsSummaryService.getReceiptStatusStats(
      query,
      ReceiptStockKind.MATERIAL,
    );
  }

  @Get(':receiptId')
  @Permissions('inventory:read')
  @ApiAuth({
    type: InventoryReceiptResDto,
    summary: 'Get inventory receipt detail',
  })
  getInventoryReceipt(
    @UUIDParam('receiptId') receiptId: string,
  ): Promise<InventoryReceiptResDto> {
    return this.inventoryReceiptsService.getInventoryReceipt(
      receiptId,
      ReceiptStockKind.MATERIAL,
    );
  }

  @Post()
  @Permissions('inventory:create')
  @ApiAuth({
    type: InventoryReceiptResDto,
    summary: 'Create an inventory receipt — always DRAFT, does not touch stock',
    statusCode: HttpStatus.CREATED,
  })
  createInventoryReceipt(
    @Body({ schema: createInventoryReceiptReqSchema })
    body: CreateInventoryReceiptReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<InventoryReceiptResDto> {
    return this.inventoryReceiptsService.createInventoryReceipt(
      body,
      payload.userId,
      ReceiptStockKind.MATERIAL,
    );
  }

  @Patch(':receiptId')
  @Permissions('inventory:update')
  @ApiAuth({
    type: InventoryReceiptResDto,
    summary: 'Update an inventory receipt — only while DRAFT',
  })
  updateInventoryReceipt(
    @UUIDParam('receiptId') receiptId: string,
    @Body({ schema: updateInventoryReceiptReqSchema })
    body: UpdateInventoryReceiptReq,
  ): Promise<InventoryReceiptResDto> {
    return this.inventoryReceiptsService.updateInventoryReceipt(
      receiptId,
      body,
      ReceiptStockKind.MATERIAL,
    );
  }

  @Patch(':receiptId/files')
  @Permissions('inventory:update')
  @ApiAuth({
    summary:
      'Thay danh sách ảnh/file đính kèm của phiếu nhập kho — mọi trạng thái trừ CANCELLED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateInventoryReceiptFiles(
    @UUIDParam('receiptId') receiptId: string,
    @Body({ schema: updateDocumentFilesReqSchema })
    body: UpdateDocumentFilesReq,
  ): Promise<void> {
    return this.inventoryReceiptsService.updateInventoryReceiptFiles(
      receiptId,
      body,
      ReceiptStockKind.MATERIAL,
    );
  }

  @Delete(':receiptId')
  @Permissions('inventory:delete')
  @ApiAuth({
    summary: 'Delete an inventory receipt — only while DRAFT',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteInventoryReceipt(
    @UUIDParam('receiptId') receiptId: string,
  ): Promise<void> {
    return this.inventoryReceiptsService.deleteInventoryReceipt(
      receiptId,
      ReceiptStockKind.MATERIAL,
    );
  }

  @Post(':receiptId/confirm')
  @Permissions('inventory:update')
  @ApiAuth({
    summary:
      'Confirm a DRAFT receipt — DRAFT → PENDING_RECEIPT/PENDING_IQC, sinh phiếu IQC nếu requiresIqc',
    statusCode: HttpStatus.NO_CONTENT,
  })
  confirmInventoryReceipt(
    @UUIDParam('receiptId') receiptId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.inventoryReceiptsService.confirmInventoryReceipt(
      receiptId,
      payload.userId,
      ReceiptStockKind.MATERIAL,
    );
  }

  @Post(':receiptId/post')
  @Permissions('inventory:update')
  @ApiAuth({
    summary:
      'Post a receipt — PENDING_RECEIPT, PENDING_IQC hoặc IQC_COMPLETED (mọi IQC đã COMPLETED) → POSTED, sinh bút toán + cập nhật tồn, sau đó phiếu bất biến',
    statusCode: HttpStatus.NO_CONTENT,
  })
  postInventoryReceipt(
    @UUIDParam('receiptId') receiptId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.inventoryReceiptsService.postInventoryReceipt(
      receiptId,
      payload.userId,
      ReceiptStockKind.MATERIAL,
    );
  }

  @Post(':receiptId/cancel')
  @Permissions('inventory:update')
  @ApiAuth({
    summary:
      'Huỷ phiếu nhập chưa ghi sổ — huỷ luôn các phiếu IQC sinh từ phiếu; phiếu đã ghi sổ không huỷ được (E289)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  cancelInventoryReceipt(
    @UUIDParam('receiptId') receiptId: string,
  ): Promise<void> {
    return this.inventoryReceiptsService.cancelInventoryReceipt(
      receiptId,
      ReceiptStockKind.MATERIAL,
    );
  }

  @Get(':receiptId/export-pdf')
  @Permissions('inventory:read')
  @ApiAuth({
    summary: 'Xuất PDF Phiếu nhập kho (BM 09-01)',
    fileType: 'application/pdf',
  })
  exportInventoryReceiptPdf(
    @UUIDParam('receiptId') receiptId: string,
  ): Promise<StreamableFile> {
    return this.inventoryReceiptsService.exportInventoryReceiptPdf(
      receiptId,
      ReceiptStockKind.MATERIAL,
    );
  }

  @Get(':receiptId/related-notes')
  @Permissions('inventory:read')
  @ApiAuth({
    type: PurchaseChainNotesResDto,
    summary:
      'Ghi chú gộp của toàn bộ chứng từ liên quan trong chuỗi mua hàng (ĐXMH/Báo giá/Đơn mua)',
  })
  getRelatedNotes(
    @UUIDParam('receiptId') receiptId: string,
  ): Promise<PurchaseChainNotesResDto> {
    return this.purchaseNotesService.getChainNotesFromReceipt(receiptId);
  }
}
