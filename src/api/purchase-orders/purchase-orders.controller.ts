import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Patch,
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
import { PurchaseChainNotesResDto } from '../purchase-notes/dto/purchase-chain-notes.res.dto.js';
import { PurchaseNotesService } from '../purchase-notes/purchase-notes.service.js';
import {
  cancelPurchaseOrderReqSchema,
  type CancelPurchaseOrderReq,
} from './schemas/cancel-purchase-order.req.schema.js';
import {
  closePurchaseOrderReqSchema,
  type ClosePurchaseOrderReq,
} from './schemas/close-purchase-order.req.schema.js';
import {
  getOverduePurchaseOrdersReqSchema,
  type GetOverduePurchaseOrdersReq,
} from './schemas/get-overdue-purchase-orders.req.schema.js';
import {
  getPurchaseOrderSupplierValueSummaryReqSchema,
  type GetPurchaseOrderSupplierValueSummaryReq,
} from './schemas/get-purchase-order-supplier-value-summary.req.schema.js';
import {
  getPurchaseOrdersReqSchema,
  type GetPurchaseOrdersReq,
} from './schemas/get-purchase-orders.req.schema.js';
import { OverduePurchaseOrderResDto } from './dto/overdue-purchase-order.res.dto.js';
import { PagePurchaseOrderResDto } from './dto/page-purchase-order.res.dto.js';
import { PurchaseOrderResDto } from './dto/purchase-order.res.dto.js';
import { PurchaseOrderSupplierValueResDto } from './dto/purchase-order-supplier-value.res.dto.js';
import {
  updatePurchaseOrderAdvancePaymentReqSchema,
  type UpdatePurchaseOrderAdvancePaymentReq,
} from './schemas/update-purchase-order-advance-payment.req.schema.js';
import {
  updatePurchaseOrderItemReqSchema,
  type UpdatePurchaseOrderItemReq,
} from './schemas/update-purchase-order-item.req.schema.js';
import {
  updatePurchaseOrderReqSchema,
  type UpdatePurchaseOrderReq,
} from './schemas/update-purchase-order.req.schema.js';
import { PurchaseOrderPdfService } from './purchase-order-pdf.service.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';
import { PurchaseOrdersSummaryService } from './purchase-orders-summary.service.js';

@ApiTags('Purchase Orders')
@Controller('purchase-orders')
export class PurchaseOrdersController {
  constructor(
    private readonly purchaseOrdersService: PurchaseOrdersService,
    private readonly purchaseNotesService: PurchaseNotesService,
    private readonly purchaseOrderPdfService: PurchaseOrderPdfService,
    private readonly purchaseOrdersSummaryService: PurchaseOrdersSummaryService,
  ) {}

  @Get()
  @Permissions('purchasing:read')
  @ApiAuth({
    type: PagePurchaseOrderResDto,
    summary: 'List đơn mua (PO)',
    isPaginated: true,
  })
  getPurchaseOrders(
    @Query({ schema: getPurchaseOrdersReqSchema }) query: GetPurchaseOrdersReq,
  ): Promise<OffsetPaginatedDto<PagePurchaseOrderResDto>> {
    return this.purchaseOrdersService.getPurchaseOrders(query);
  }

  // Khai trước ':purchaseOrderId' để 'supplier-value-summary' và 'overdue' không bị bắt nhầm thành id.
  @Get('supplier-value-summary')
  @Permissions('purchasing:read')
  @ApiAuth({
    type: PurchaseOrderSupplierValueResDto,
    isArray: true,
    summary:
      'Purchase order (DMH) value and count per supplier for one status, optionally within an order date range',
  })
  getPurchaseOrderSupplierValueSummary(
    @Query({ schema: getPurchaseOrderSupplierValueSummaryReqSchema })
    query: GetPurchaseOrderSupplierValueSummaryReq,
  ): Promise<PurchaseOrderSupplierValueResDto[]> {
    return this.purchaseOrdersSummaryService.getSupplierValueSummary(query);
  }

  @Get('overdue')
  @Permissions('purchasing:read')
  @ApiAuth({
    type: OverduePurchaseOrderResDto,
    isArray: true,
    summary:
      'Ordered purchase orders (DMH) past the expected date and not fully received, most overdue first',
  })
  getOverduePurchaseOrders(
    @Query({ schema: getOverduePurchaseOrdersReqSchema })
    query: GetOverduePurchaseOrdersReq,
  ): Promise<OverduePurchaseOrderResDto[]> {
    return this.purchaseOrdersSummaryService.getOverduePurchaseOrders(query);
  }

  @Get(':purchaseOrderId')
  @Permissions('purchasing:read')
  @ApiAuth({
    type: PurchaseOrderResDto,
    summary: 'Chi tiết đơn mua (PO)',
  })
  getPurchaseOrder(
    @UUIDParam('purchaseOrderId') purchaseOrderId: string,
  ): Promise<PurchaseOrderResDto> {
    return this.purchaseOrdersService.getPurchaseOrder(purchaseOrderId);
  }

  @Patch(':purchaseOrderId')
  @Permissions('purchasing:update')
  @ApiAuth({
    summary:
      'Sửa người phụ trách/điều khoản TT/kho nhập/ngày giao/ghi chú — chỉ khi PENDING_CONFIRMATION',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updatePurchaseOrder(
    @UUIDParam('purchaseOrderId') purchaseOrderId: string,
    @Body({ schema: updatePurchaseOrderReqSchema })
    body: UpdatePurchaseOrderReq,
  ): Promise<void> {
    return this.purchaseOrdersService.updatePurchaseOrder(
      purchaseOrderId,
      body,
    );
  }

  @Patch(':purchaseOrderId/advance-payment')
  @Permissions('purchasing:update')
  @ApiAuth({
    summary:
      'Ghi nhận tiền tạm ứng/thanh toán trước cho NCC — sửa được ở PENDING_CONFIRMATION/ORDERED tới khi YCTT đã chi (E284) hoặc đã gửi kế toán (E317); không vượt tổng tiền PO (E312), PO đã huỷ thì chặn (E313). YCTT đang DRAFT/REJECTED tự cập nhật số đề nghị chi',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updatePurchaseOrderAdvancePayment(
    @UUIDParam('purchaseOrderId') purchaseOrderId: string,
    @Body({ schema: updatePurchaseOrderAdvancePaymentReqSchema })
    body: UpdatePurchaseOrderAdvancePaymentReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.purchaseOrdersService.updatePurchaseOrderAdvancePayment(
      purchaseOrderId,
      body,
      payload.userId,
    );
  }

  @Patch(':purchaseOrderId/items/:purchaseOrderItemId')
  @Permissions('purchasing:update')
  @ApiAuth({
    summary:
      'Sửa SL đặt/đơn giá/lý do điều chỉnh SL một dòng — chỉ khi PENDING_CONFIRMATION',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updatePurchaseOrderItem(
    @UUIDParam('purchaseOrderId') purchaseOrderId: string,
    @UUIDParam('purchaseOrderItemId') purchaseOrderItemId: string,
    @Body({ schema: updatePurchaseOrderItemReqSchema })
    body: UpdatePurchaseOrderItemReq,
  ): Promise<void> {
    return this.purchaseOrdersService.updatePurchaseOrderItem(
      purchaseOrderId,
      purchaseOrderItemId,
      body,
    );
  }

  @Post(':purchaseOrderId/confirm')
  @Permissions('purchasing:update')
  @ApiAuth({
    summary: 'Xác nhận đặt hàng — PENDING_CONFIRMATION → ORDERED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  confirmPurchaseOrder(
    @UUIDParam('purchaseOrderId') purchaseOrderId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.purchaseOrdersService.confirmPurchaseOrder(
      purchaseOrderId,
      payload.userId,
    );
  }

  @Post(':purchaseOrderId/cancel')
  @Permissions('purchasing:approve')
  @ApiAuth({
    summary:
      'Huỷ PO — PENDING_CONFIRMATION/ORDERED → CANCELLED, lý do bắt buộc. `reopenQuotation: true` thì mở lại RFQ sinh ra PO (APPROVED → DRAFT, xoá PO chờ xác nhận khác của RFQ) để sửa giá và duyệt lại; chặn nếu RFQ còn PO ORDERED khác (E133). Không mở lại mà PO này là PO hoạt động cuối cùng của RFQ APPROVED thì RFQ cũng chuyển CANCELLED để nhả SL đã báo giá',
    statusCode: HttpStatus.NO_CONTENT,
  })
  cancelPurchaseOrder(
    @UUIDParam('purchaseOrderId') purchaseOrderId: string,
    @Body({ schema: cancelPurchaseOrderReqSchema })
    body: CancelPurchaseOrderReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.purchaseOrdersService.cancelPurchaseOrder(
      purchaseOrderId,
      body,
      payload.userId,
    );
  }

  @Post(':purchaseOrderId/close')
  @Permissions('purchasing:approve')
  @ApiAuth({
    summary:
      'Đóng sớm PO nhận một phần — hạ SL từng dòng về số đã nhập, bỏ dòng chưa nhận, sinh YCTT theo số đã nhập. Chặn khi còn phiếu nhập chưa ghi sổ (E285) hoặc không có gì để đóng (E286); lý do bắt buộc',
    statusCode: HttpStatus.NO_CONTENT,
  })
  closePurchaseOrder(
    @UUIDParam('purchaseOrderId') purchaseOrderId: string,
    @Body({ schema: closePurchaseOrderReqSchema }) body: ClosePurchaseOrderReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.purchaseOrdersService.closePurchaseOrder(
      purchaseOrderId,
      body,
      payload.userId,
    );
  }

  @Get(':purchaseOrderId/export-pdf')
  @Permissions('purchasing:read')
  @ApiAuth({
    summary: 'Xuất PDF Đơn đặt hàng (BM 05-04)',
    fileType: 'application/pdf',
  })
  exportPurchaseOrderPdf(
    @UUIDParam('purchaseOrderId') purchaseOrderId: string,
  ): Promise<StreamableFile> {
    return this.purchaseOrderPdfService.exportPurchaseOrderPdf(purchaseOrderId);
  }

  @Get(':purchaseOrderId/related-notes')
  @Permissions('purchasing:read')
  @ApiAuth({
    type: PurchaseChainNotesResDto,
    summary:
      'Ghi chú gộp của toàn bộ chứng từ liên quan trong chuỗi mua hàng (ĐXMH/Báo giá/Kho)',
  })
  getRelatedNotes(
    @UUIDParam('purchaseOrderId') purchaseOrderId: string,
  ): Promise<PurchaseChainNotesResDto> {
    return this.purchaseNotesService.getChainNotesFromOrder(purchaseOrderId);
  }
}
