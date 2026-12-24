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
import {
  updateInventoryReceiptReqSchema,
  type UpdateInventoryReceiptReq,
} from './schemas/update-inventory-receipt.req.schema.js';
import {
  correctReceiptItemReqSchema,
  type CorrectReceiptItemReq,
} from './schemas/correct-receipt-item.req.schema.js';
import {
  getReceivablePurchaseOrdersReqSchema,
  type GetReceivablePurchaseOrdersReq,
} from './schemas/get-receivable-purchase-orders.req.schema.js';
import type {
  PageReceivablePurchaseOrderRes,
  ReceivablePurchaseOrderRes,
} from './schemas/receivable-purchase-order.res.schema.js';
import { ReceivablePurchaseOrdersService } from './receivable-purchase-orders.service.js';
import { InventoryReceiptCorrectionsService } from './inventory-receipt-corrections.service.js';
import { InventoryReceiptsSummaryService } from './inventory-receipts-summary.service.js';
import { InventoryReceiptsService } from './inventory-receipts.service.js';
import type { PurchaseChainNotesRes } from '../purchase-notes/schemas/purchase-chain-notes.res.schema.js';
import type { InventoryReceiptStatusStatRes } from './schemas/inventory-receipt-status-stat.res.schema.js';
import type { InventoryReceiptRes } from './schemas/inventory-receipt.res.schema.js';
import type { PageInventoryReceiptRes } from './schemas/page-inventory-receipt.res.schema.js';

@Controller('inventory-receipts')
export class InventoryReceiptsController {
  constructor(
    private readonly inventoryReceiptsService: InventoryReceiptsService,
    private readonly purchaseNotesService: PurchaseNotesService,
    private readonly inventoryReceiptsSummaryService: InventoryReceiptsSummaryService,
    private readonly inventoryReceiptCorrectionsService: InventoryReceiptCorrectionsService,
    private readonly receivablePurchaseOrdersService: ReceivablePurchaseOrdersService,
  ) {}

  @Get()
  @Permissions('inventory:read')
  @ApiAuth({ summary: 'List inventory receipts (phiếu nhập kho)' })
  getInventoryReceipts(
    @Query({ schema: getInventoryReceiptsReqSchema })
    query: GetInventoryReceiptsReq,
  ): Promise<OffsetPaginatedDto<PageInventoryReceiptRes>> {
    return this.inventoryReceiptsService.getInventoryReceipts(
      query,
      ReceiptStockKind.MATERIAL,
    );
  }

  @Get('export')
  @Permissions('inventory:read')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách phiếu nhập kho vật tư — cùng bộ lọc GET /inventory-receipts, không phân trang (tối đa 10.000 dòng, quá thì E336)',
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

  @Get('status-stats')
  @Permissions('inventory:read')
  @ApiAuth({ summary: 'Inventory receipt counts by receipt type and status' })
  getReceiptStatusStats(
    @Query({ schema: getInventoryReceiptStatusStatsReqSchema })
    query: GetInventoryReceiptStatusStatsReq,
  ): Promise<InventoryReceiptStatusStatRes[]> {
    return this.inventoryReceiptsSummaryService.getReceiptStatusStats(
      query,
      ReceiptStockKind.MATERIAL,
    );
  }

  @Get('receivable-purchase-orders')
  @Permissions('inventory:read')
  @ApiAuth({
    summary:
      'Đơn mua đã đặt hàng và còn vật tư chưa nhập — không kèm giá, dùng khi lập phiếu nhập',
  })
  getReceivablePurchaseOrders(
    @Query({ schema: getReceivablePurchaseOrdersReqSchema })
    query: GetReceivablePurchaseOrdersReq,
  ): Promise<OffsetPaginatedDto<PageReceivablePurchaseOrderRes>> {
    return this.receivablePurchaseOrdersService.getReceivablePurchaseOrders(
      query,
    );
  }

  @Get('receivable-purchase-orders/:purchaseOrderId')
  @Permissions('inventory:read')
  @ApiAuth({ summary: 'Chi tiết đơn mua để lập phiếu nhập — không kèm giá' })
  getReceivablePurchaseOrder(
    @UUIDParam('purchaseOrderId') purchaseOrderId: string,
  ): Promise<ReceivablePurchaseOrderRes> {
    return this.receivablePurchaseOrdersService.getReceivablePurchaseOrder(
      purchaseOrderId,
    );
  }

  @Get(':receiptId')
  @Permissions('inventory:read')
  @ApiAuth({ summary: 'Get inventory receipt detail' })
  getInventoryReceipt(
    @UUIDParam('receiptId') receiptId: string,
  ): Promise<InventoryReceiptRes> {
    return this.inventoryReceiptsService.getInventoryReceipt(
      receiptId,
      ReceiptStockKind.MATERIAL,
    );
  }

  @Post()
  @Permissions('inventory:create')
  @ApiAuth({
    summary: 'Create an inventory receipt — always DRAFT, does not touch stock',
    statusCode: HttpStatus.CREATED,
  })
  createInventoryReceipt(
    @Body({ schema: createInventoryReceiptReqSchema })
    body: CreateInventoryReceiptReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<InventoryReceiptRes> {
    return this.inventoryReceiptsService.createInventoryReceipt(
      body,
      payload.userId,
      ReceiptStockKind.MATERIAL,
    );
  }

  @Patch(':receiptId')
  @Permissions('inventory:update')
  @ApiAuth({ summary: 'Update an inventory receipt — only while DRAFT' })
  updateInventoryReceipt(
    @UUIDParam('receiptId') receiptId: string,
    @Body({ schema: updateInventoryReceiptReqSchema })
    body: UpdateInventoryReceiptReq,
  ): Promise<InventoryReceiptRes> {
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

  @Post(':receiptId/items/:itemId/corrections')
  @Permissions('inventory:update')
  @ApiAuth({
    summary:
      'Điều chỉnh SL nhập trên dòng phiếu mua đã ghi sổ — ghi sổ kho phần chênh, trừ vào YCTT; chặn khi dòng đang trong YCTT chờ duyệt (E391)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  correctReceiptItem(
    @UUIDParam('receiptId') receiptId: string,
    @UUIDParam('itemId') itemId: string,
    @Body({ schema: correctReceiptItemReqSchema })
    body: CorrectReceiptItemReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.inventoryReceiptCorrectionsService.correctReceiptItem(
      receiptId,
      itemId,
      body,
      payload.userId,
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
  @ApiAuth({ summary: 'Xuất PDF Phiếu nhập kho (BM 09-01)' })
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
    summary:
      'Ghi chú gộp của toàn bộ chứng từ liên quan trong chuỗi mua hàng (ĐXMH/Báo giá/Đơn mua)',
  })
  getRelatedNotes(
    @UUIDParam('receiptId') receiptId: string,
  ): Promise<PurchaseChainNotesRes> {
    return this.purchaseNotesService.getChainNotesFromReceipt(receiptId);
  }
}
