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
  createFinishedGoodsReceiptReqSchema,
  type CreateFinishedGoodsReceiptReq,
} from './schemas/create-finished-goods-receipt.req.schema.js';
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
import { PageInventoryReceiptItemResDto } from './dto/page-inventory-receipt-item.res.dto.js';
import { PageInventoryReceiptResDto } from './dto/page-inventory-receipt.res.dto.js';
import {
  postFinishedGoodsReceiptReqSchema,
  type PostFinishedGoodsReceiptReq,
} from './schemas/post-finished-goods-receipt.req.schema.js';
import {
  updateFinishedGoodsReceiptReqSchema,
  type UpdateFinishedGoodsReceiptReq,
} from './schemas/update-finished-goods-receipt.req.schema.js';
import { InventoryReceiptsSummaryService } from './inventory-receipts-summary.service.js';
import { InventoryReceiptsService } from './inventory-receipts.service.js';

@ApiTags('Finished Goods Receipts')
@Controller('finished-goods-receipts')
export class FinishedGoodsReceiptsController {
  constructor(
    private readonly inventoryReceiptsService: InventoryReceiptsService,
    private readonly inventoryReceiptsSummaryService: InventoryReceiptsSummaryService,
  ) {}

  @Get()
  @Permissions('finished-goods-receipts:read')
  @ApiAuth({
    type: PageInventoryReceiptResDto,
    summary: 'List finished-goods receipts (phiếu nhập kho thành phẩm)',
    isPaginated: true,
  })
  getFinishedGoodsReceipts(
    @Query({ schema: getInventoryReceiptsReqSchema })
    query: GetInventoryReceiptsReq,
  ): Promise<OffsetPaginatedDto<PageInventoryReceiptResDto>> {
    return this.inventoryReceiptsService.getInventoryReceipts(
      query,
      ReceiptStockKind.FINISHED_GOODS,
    );
  }

  // Khai trước ':receiptId' để 'status-stats' không bị bắt nhầm thành id.
  @Get('status-stats')
  @Permissions('finished-goods-receipts:read')
  @ApiAuth({
    type: InventoryReceiptStatusStatResDto,
    isArray: true,
    summary: 'Finished-goods receipt counts by receipt type and status',
  })
  getFinishedGoodsReceiptStatusStats(
    @Query({ schema: getInventoryReceiptStatusStatsReqSchema })
    query: GetInventoryReceiptStatusStatsReq,
  ): Promise<InventoryReceiptStatusStatResDto[]> {
    return this.inventoryReceiptsSummaryService.getReceiptStatusStats(
      query,
      ReceiptStockKind.FINISHED_GOODS,
    );
  }

  @Get(':receiptId')
  @Permissions('finished-goods-receipts:read')
  @ApiAuth({
    type: InventoryReceiptResDto,
    summary: 'Get finished-goods receipt detail',
  })
  getFinishedGoodsReceipt(
    @UUIDParam('receiptId') receiptId: string,
  ): Promise<InventoryReceiptResDto> {
    return this.inventoryReceiptsService.getInventoryReceipt(
      receiptId,
      ReceiptStockKind.FINISHED_GOODS,
    );
  }

  @Get(':receiptId/items')
  @Permissions('finished-goods-receipts:read')
  @ApiAuth({
    type: PageInventoryReceiptItemResDto,
    summary: 'List the lines of a finished-goods receipt (paginated)',
    isPaginated: true,
  })
  getFinishedGoodsReceiptItems(
    @UUIDParam('receiptId') receiptId: string,
    @Query({ schema: pageOptionsSchema }) query: PageOptions,
  ): Promise<OffsetPaginatedDto<PageInventoryReceiptItemResDto>> {
    return this.inventoryReceiptsService.getFinishedGoodsReceiptItems(
      receiptId,
      query,
    );
  }

  @Post()
  @Permissions('finished-goods-receipts:create')
  @ApiAuth({
    type: InventoryReceiptResDto,
    summary:
      'Create a manual finished-goods receipt (nhập từ khác) — always DRAFT, no IQC, does not touch stock',
    statusCode: HttpStatus.CREATED,
  })
  createFinishedGoodsReceipt(
    @Body({ schema: createFinishedGoodsReceiptReqSchema })
    body: CreateFinishedGoodsReceiptReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<InventoryReceiptResDto> {
    return this.inventoryReceiptsService.createInventoryReceipt(
      {
        ...body,
        receiptType: InventoryReceiptType.OTHER,
      },
      payload.userId,
      ReceiptStockKind.FINISHED_GOODS,
    );
  }

  @Patch(':receiptId')
  @Permissions('finished-goods-receipts:update')
  @ApiAuth({
    type: InventoryReceiptResDto,
    summary: 'Update a finished-goods receipt — only while DRAFT',
  })
  updateFinishedGoodsReceipt(
    @UUIDParam('receiptId') receiptId: string,
    @Body({ schema: updateFinishedGoodsReceiptReqSchema })
    body: UpdateFinishedGoodsReceiptReq,
  ): Promise<InventoryReceiptResDto> {
    return this.inventoryReceiptsService.updateInventoryReceipt(
      receiptId,
      body,
      ReceiptStockKind.FINISHED_GOODS,
    );
  }

  @Patch(':receiptId/files')
  @Permissions('finished-goods-receipts:update')
  @ApiAuth({
    summary:
      'Thay danh sách ảnh/file đính kèm của phiếu nhập thành phẩm — mọi trạng thái trừ CANCELLED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateFinishedGoodsReceiptFiles(
    @UUIDParam('receiptId') receiptId: string,
    @Body({ schema: updateDocumentFilesReqSchema })
    body: UpdateDocumentFilesReq,
  ): Promise<void> {
    return this.inventoryReceiptsService.updateInventoryReceiptFiles(
      receiptId,
      body,
      ReceiptStockKind.FINISHED_GOODS,
    );
  }

  @Delete(':receiptId')
  @Permissions('finished-goods-receipts:delete')
  @ApiAuth({
    summary: 'Delete a finished-goods receipt — only while DRAFT',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteFinishedGoodsReceipt(
    @UUIDParam('receiptId') receiptId: string,
  ): Promise<void> {
    return this.inventoryReceiptsService.deleteInventoryReceipt(
      receiptId,
      ReceiptStockKind.FINISHED_GOODS,
    );
  }

  @Post(':receiptId/confirm')
  @Permissions('finished-goods-receipts:update')
  @ApiAuth({
    summary: 'Confirm a DRAFT finished-goods receipt — DRAFT → PENDING_RECEIPT',
    statusCode: HttpStatus.NO_CONTENT,
  })
  confirmFinishedGoodsReceipt(
    @UUIDParam('receiptId') receiptId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.inventoryReceiptsService.confirmInventoryReceipt(
      receiptId,
      payload.userId,
      ReceiptStockKind.FINISHED_GOODS,
    );
  }

  @Post(':receiptId/post')
  @Permissions('finished-goods-receipts:update')
  @ApiAuth({
    summary:
      'Post a finished-goods receipt — PENDING_RECEIPT → POSTED, sinh bút toán + cập nhật tồn, sau đó phiếu bất biến; phiếu PRODUCTION nhận SL thực đếm (thiếu → tự sinh NCR, E332/E333)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  postFinishedGoodsReceipt(
    @UUIDParam('receiptId') receiptId: string,
    @Body({ schema: postFinishedGoodsReceiptReqSchema })
    body: PostFinishedGoodsReceiptReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.inventoryReceiptsService.postInventoryReceipt(
      receiptId,
      payload.userId,
      ReceiptStockKind.FINISHED_GOODS,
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
  cancelFinishedGoodsReceipt(
    @UUIDParam('receiptId') receiptId: string,
  ): Promise<void> {
    return this.inventoryReceiptsService.cancelInventoryReceipt(
      receiptId,
      ReceiptStockKind.FINISHED_GOODS,
    );
  }

  @Get(':receiptId/export-pdf')
  @Permissions('finished-goods-receipts:read')
  @ApiAuth({
    summary: 'Xuất PDF Phiếu nhập kho thành phẩm (BM 09-01)',
    fileType: 'application/pdf',
  })
  exportFinishedGoodsReceiptPdf(
    @UUIDParam('receiptId') receiptId: string,
  ): Promise<StreamableFile> {
    return this.inventoryReceiptsService.exportInventoryReceiptPdf(
      receiptId,
      ReceiptStockKind.FINISHED_GOODS,
    );
  }
}
