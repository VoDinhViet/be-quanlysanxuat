import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import {
  createOutsourcingReceiptReqSchema,
  type CreateOutsourcingReceiptReq,
} from './schemas/create-outsourcing-receipt.req.schema.js';
import {
  getOutsourcingReceiptsReqSchema,
  type GetOutsourcingReceiptsReq,
} from './schemas/get-outsourcing-receipts.req.schema.js';
import {
  getPendingOrderItemsReqSchema,
  type GetPendingOrderItemsReq,
} from './schemas/get-pending-order-items.req.schema.js';
import { OutsourcingReceiptItemResDto } from './dto/outsourcing-receipt-item.res.dto.js';
import { OutsourcingReceiptResDto } from './dto/outsourcing-receipt.res.dto.js';
import { PageOutsourcingReceiptResDto } from './dto/page-outsourcing-receipt.res.dto.js';
import { PendingOrderItemResDto } from './dto/pending-order-item.res.dto.js';
import { OutsourcingReceiptPdfService } from './outsourcing-receipt-pdf.service.js';
import { OutsourcingReceiptsService } from './outsourcing-receipts.service.js';

@ApiTags('Outsourcing Receipts')
@Controller('outsourcing-receipts')
export class OutsourcingReceiptsController {
  constructor(
    private readonly outsourcingReceiptsService: OutsourcingReceiptsService,
    private readonly outsourcingReceiptPdfService: OutsourcingReceiptPdfService,
  ) {}

  @Get()
  @Permissions('outsourcing:read')
  @ApiAuth({
    type: PageOutsourcingReceiptResDto,
    summary: 'List phiếu nhận gia công ngoài (OS-IN)',
    isPaginated: true,
  })
  getOutsourcingReceipts(
    @Query({ schema: getOutsourcingReceiptsReqSchema })
    query: GetOutsourcingReceiptsReq,
  ): Promise<OffsetPaginatedDto<PageOutsourcingReceiptResDto>> {
    return this.outsourcingReceiptsService.getOutsourcingReceipts(query);
  }

  @Get('pending-order-items')
  @Permissions('outsourcing:read')
  @ApiAuth({
    type: PendingOrderItemResDto,
    summary:
      'Popup "chọn hàng cần nhận" — dòng OS-OUT thuộc phiếu POSTED còn SL chưa nhận hết',
    isPaginated: true,
  })
  getPendingOrderItems(
    @Query({ schema: getPendingOrderItemsReqSchema })
    query: GetPendingOrderItemsReq,
  ): Promise<OffsetPaginatedDto<PendingOrderItemResDto>> {
    return this.outsourcingReceiptsService.getPendingOrderItems(query);
  }

  @Get(':outsourcingReceiptId')
  @Permissions('outsourcing:read')
  @ApiAuth({
    type: OutsourcingReceiptResDto,
    summary: 'Chi tiết phiếu nhận gia công ngoài (OS-IN)',
  })
  getOutsourcingReceipt(
    @UUIDParam('outsourcingReceiptId') outsourcingReceiptId: string,
  ): Promise<OutsourcingReceiptResDto> {
    return this.outsourcingReceiptsService.getOutsourcingReceipt(
      outsourcingReceiptId,
    );
  }

  @Get(':outsourcingReceiptId/items')
  @Permissions('outsourcing:read')
  @ApiAuth({
    type: OutsourcingReceiptItemResDto,
    summary: 'Danh sách chi tiết dòng của phiếu nhận gia công ngoài (OS-IN)',
    isArray: true,
  })
  getReceiptItems(
    @UUIDParam('outsourcingReceiptId') outsourcingReceiptId: string,
  ): Promise<OutsourcingReceiptItemResDto[]> {
    return this.outsourcingReceiptsService.getReceiptItems(
      outsourcingReceiptId,
    );
  }

  @Get(':outsourcingReceiptId/export-pdf')
  @Permissions('outsourcing:read')
  @ApiAuth({
    summary: 'Xuất PDF Phiếu nhập gia công ngoài (BM 09-07)',
    fileType: 'application/pdf',
  })
  exportOutsourcingReceiptPdf(
    @UUIDParam('outsourcingReceiptId') outsourcingReceiptId: string,
  ): Promise<StreamableFile> {
    return this.outsourcingReceiptPdfService.exportOutsourcingReceiptPdf(
      outsourcingReceiptId,
    );
  }

  @Post()
  @Permissions('outsourcing:create')
  @ApiAuth({
    summary:
      'Lập phiếu nhận gia công ngoài (OS-IN), nhiều dòng, có thể gộp nhiều OS-OUT cùng NCC — POSTED ngay, không đụng tồn kho, sinh IQC nếu requiresIqc',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createOutsourcingReceipt(
    @Body({ schema: createOutsourcingReceiptReqSchema })
    body: CreateOutsourcingReceiptReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.outsourcingReceiptsService.createOutsourcingReceipt(
      body,
      payload.userId,
    );
  }

  @Post(':outsourcingReceiptId/cancel')
  @Permissions('outsourcing:update')
  @ApiAuth({
    summary: 'Huỷ phiếu nhận gia công ngoài — chặn nếu đã có IQC trỏ vào',
    statusCode: HttpStatus.NO_CONTENT,
  })
  cancelOutsourcingReceipt(
    @UUIDParam('outsourcingReceiptId') outsourcingReceiptId: string,
  ): Promise<void> {
    return this.outsourcingReceiptsService.cancelOutsourcingReceipt(
      outsourcingReceiptId,
    );
  }
}
