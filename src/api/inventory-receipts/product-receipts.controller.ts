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

import {
  pageOptionsSchema,
  type PageOptions,
} from '../../common/schemas/page-options.schema.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import {
  InventoryReceiptType,
  ReceiptStockKind,
} from '../../database/schemas/index.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import {
  updateDocumentFilesReqSchema,
  type UpdateDocumentFilesReq,
} from '../files/schemas/update-document-files.req.schema.js';
import {
  createProductReceiptReqSchema,
  type CreateProductReceiptReq,
} from './schemas/create-product-receipt.req.schema.js';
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
  postProductReceiptReqSchema,
  type PostProductReceiptReq,
} from './schemas/post-product-receipt.req.schema.js';
import {
  updateProductReceiptReqSchema,
  type UpdateProductReceiptReq,
} from './schemas/update-product-receipt.req.schema.js';
import { InventoryReceiptsSummaryService } from './inventory-receipts-summary.service.js';
import { InventoryReceiptsService } from './inventory-receipts.service.js';
import type { InventoryReceiptStatusStatRes } from './schemas/inventory-receipt-status-stat.res.schema.js';
import type { InventoryReceiptRes } from './schemas/inventory-receipt.res.schema.js';
import type { PageInventoryReceiptItemRes } from './schemas/page-inventory-receipt-item.res.schema.js';
import type { PageInventoryReceiptRes } from './schemas/page-inventory-receipt.res.schema.js';

@Controller('finished-goods-receipts')
export class ProductReceiptsController {
  constructor(
    private readonly inventoryReceiptsService: InventoryReceiptsService,
    private readonly inventoryReceiptsSummaryService: InventoryReceiptsSummaryService,
  ) {}

  @Get()
  @Permissions('finished-goods-receipts:read')
  @ApiAuth({
    summary: 'List finished-goods receipts (phiếu nhập kho thành phẩm)',
  })
  getProductReceipts(
    @Query({ schema: getInventoryReceiptsReqSchema })
    query: GetInventoryReceiptsReq,
  ): Promise<OffsetPaginatedDto<PageInventoryReceiptRes>> {
    return this.inventoryReceiptsService.getInventoryReceipts(
      query,
      ReceiptStockKind.PRODUCT,
    );
  }

  @Get('export')
  @Permissions('finished-goods-receipts:read')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách phiếu nhập kho thành phẩm — cùng bộ lọc GET /finished-goods-receipts, không phân trang (tối đa 10.000 dòng, quá thì E336)',
  })
  exportProductReceipts(
    @Query({ schema: exportInventoryReceiptsReqSchema })
    query: ExportInventoryReceiptsReq,
  ): Promise<StreamableFile> {
    return this.inventoryReceiptsService.exportInventoryReceipts(
      query,
      ReceiptStockKind.PRODUCT,
    );
  }

  @Get('status-stats')
  @Permissions('finished-goods-receipts:read')
  @ApiAuth({
    summary: 'Finished-goods receipt counts by receipt type and status',
  })
  getProductReceiptStatusStats(
    @Query({ schema: getInventoryReceiptStatusStatsReqSchema })
    query: GetInventoryReceiptStatusStatsReq,
  ): Promise<InventoryReceiptStatusStatRes[]> {
    return this.inventoryReceiptsSummaryService.getReceiptStatusStats(
      query,
      ReceiptStockKind.PRODUCT,
    );
  }

  @Get(':receiptId')
  @Permissions('finished-goods-receipts:read')
  @ApiAuth({ summary: 'Get finished-goods receipt detail' })
  getProductReceipt(
    @UUIDParam('receiptId') receiptId: string,
  ): Promise<InventoryReceiptRes> {
    return this.inventoryReceiptsService.getInventoryReceipt(
      receiptId,
      ReceiptStockKind.PRODUCT,
    );
  }

  @Get(':receiptId/items')
  @Permissions('finished-goods-receipts:read')
  @ApiAuth({
    summary: 'List the lines of a finished-goods receipt (paginated)',
  })
  getProductReceiptItems(
    @UUIDParam('receiptId') receiptId: string,
    @Query({ schema: pageOptionsSchema }) query: PageOptions,
  ): Promise<OffsetPaginatedDto<PageInventoryReceiptItemRes>> {
    return this.inventoryReceiptsService.getProductReceiptItems(
      receiptId,
      query,
    );
  }

  @Post()
  @Permissions('finished-goods-receipts:create')
  @ApiAuth({
    summary:
      'Create a manual finished-goods receipt (nhập từ khác) — always DRAFT, no IQC, does not touch stock',
    statusCode: HttpStatus.CREATED,
  })
  createProductReceipt(
    @Body({ schema: createProductReceiptReqSchema })
    body: CreateProductReceiptReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<InventoryReceiptRes> {
    return this.inventoryReceiptsService.createInventoryReceipt(
      {
        ...body,
        receiptType: InventoryReceiptType.OTHER,
      },
      payload.userId,
      ReceiptStockKind.PRODUCT,
    );
  }

  @Patch(':receiptId')
  @Permissions('finished-goods-receipts:update')
  @ApiAuth({ summary: 'Update a finished-goods receipt — only while DRAFT' })
  updateProductReceipt(
    @UUIDParam('receiptId') receiptId: string,
    @Body({ schema: updateProductReceiptReqSchema })
    body: UpdateProductReceiptReq,
  ): Promise<InventoryReceiptRes> {
    return this.inventoryReceiptsService.updateInventoryReceipt(
      receiptId,
      body,
      ReceiptStockKind.PRODUCT,
    );
  }

  @Patch(':receiptId/files')
  @Permissions('finished-goods-receipts:update')
  @ApiAuth({
    summary:
      'Thay danh sách ảnh/file đính kèm của phiếu nhập thành phẩm — mọi trạng thái trừ CANCELLED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateProductReceiptFiles(
    @UUIDParam('receiptId') receiptId: string,
    @Body({ schema: updateDocumentFilesReqSchema })
    body: UpdateDocumentFilesReq,
  ): Promise<void> {
    return this.inventoryReceiptsService.updateInventoryReceiptFiles(
      receiptId,
      body,
      ReceiptStockKind.PRODUCT,
    );
  }

  @Delete(':receiptId')
  @Permissions('finished-goods-receipts:delete')
  @ApiAuth({
    summary: 'Delete a finished-goods receipt — only while DRAFT',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteProductReceipt(
    @UUIDParam('receiptId') receiptId: string,
  ): Promise<void> {
    return this.inventoryReceiptsService.deleteInventoryReceipt(
      receiptId,
      ReceiptStockKind.PRODUCT,
    );
  }

  @Post(':receiptId/confirm')
  @Permissions('finished-goods-receipts:update')
  @ApiAuth({
    summary: 'Confirm a DRAFT finished-goods receipt — DRAFT → PENDING_RECEIPT',
    statusCode: HttpStatus.NO_CONTENT,
  })
  confirmProductReceipt(
    @UUIDParam('receiptId') receiptId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.inventoryReceiptsService.confirmInventoryReceipt(
      receiptId,
      payload.userId,
      ReceiptStockKind.PRODUCT,
    );
  }

  @Post(':receiptId/post')
  @Permissions('finished-goods-receipts:update')
  @ApiAuth({
    summary:
      'Post a finished-goods receipt — PENDING_RECEIPT → POSTED, sinh bút toán + cập nhật tồn, sau đó phiếu bất biến; phiếu PRODUCTION nhận SL thực đếm (thiếu → tự sinh NCR, E332/E333)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  postProductReceipt(
    @UUIDParam('receiptId') receiptId: string,
    @Body({ schema: postProductReceiptReqSchema })
    body: PostProductReceiptReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.inventoryReceiptsService.postInventoryReceipt(
      receiptId,
      payload.userId,
      ReceiptStockKind.PRODUCT,
      body.lines,
    );
  }

  @Post(':receiptId/cancel')
  @Permissions('finished-goods-receipts:update')
  @ApiAuth({
    summary:
      'Huỷ phiếu nhập thành phẩm chưa ghi sổ; phiếu đã ghi sổ không huỷ được (E289)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  cancelProductReceipt(
    @UUIDParam('receiptId') receiptId: string,
  ): Promise<void> {
    return this.inventoryReceiptsService.cancelInventoryReceipt(
      receiptId,
      ReceiptStockKind.PRODUCT,
    );
  }

  @Get(':receiptId/export-pdf')
  @Permissions('finished-goods-receipts:read')
  @ApiAuth({ summary: 'Xuất PDF Phiếu nhập kho thành phẩm (BM 09-01)' })
  exportProductReceiptPdf(
    @UUIDParam('receiptId') receiptId: string,
  ): Promise<StreamableFile> {
    return this.inventoryReceiptsService.exportInventoryReceiptPdf(
      receiptId,
      ReceiptStockKind.PRODUCT,
    );
  }
}
