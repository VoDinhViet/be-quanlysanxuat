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

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import {
  createInventoryRequisitionReqSchema,
  type CreateInventoryRequisitionReq,
} from './schemas/create-inventory-requisition.req.schema.js';
import {
  getInventoryRequisitionsReqSchema,
  type GetInventoryRequisitionsReq,
} from './schemas/get-inventory-requisitions.req.schema.js';
import {
  getRequisitionLinesReqSchema,
  type GetRequisitionLinesReq,
} from './schemas/get-requisition-lines.req.schema.js';
import { InventoryRequisitionResDto } from './dto/inventory-requisition.res.dto.js';
import { PageInventoryRequisitionResDto } from './dto/page-inventory-requisition.res.dto.js';
import {
  rejectInventoryRequisitionReqSchema,
  type RejectInventoryRequisitionReq,
} from './schemas/reject-inventory-requisition.req.schema.js';
import { RequisitionLineResDto } from './dto/requisition-line.res.dto.js';
import {
  updateInventoryRequisitionReqSchema,
  type UpdateInventoryRequisitionReq,
} from './schemas/update-inventory-requisition.req.schema.js';
import { InventoryRequisitionLinesService } from './inventory-requisition-lines.service.js';
import { InventoryRequisitionPdfService } from './inventory-requisition-pdf.service.js';
import { InventoryRequisitionsService } from './inventory-requisitions.service.js';

@ApiTags('Inventory Requisitions')
@Controller('inventory-requisitions')
export class InventoryRequisitionsController {
  constructor(
    private readonly inventoryRequisitionsService: InventoryRequisitionsService,
    private readonly requisitionLinesService: InventoryRequisitionLinesService,
    private readonly requisitionPdfService: InventoryRequisitionPdfService,
  ) {}

  @Get()
  @Permissions('inventory-requisitions:read')
  @ApiAuth({
    type: PageInventoryRequisitionResDto,
    summary: 'List phiếu lãnh vật tư',
    isPaginated: true,
  })
  getInventoryRequisitions(
    @Query({ schema: getInventoryRequisitionsReqSchema })
    query: GetInventoryRequisitionsReq,
  ): Promise<OffsetPaginatedDto<PageInventoryRequisitionResDto>> {
    return this.inventoryRequisitionsService.getInventoryRequisitions(query);
  }

  @Get('lines')
  @Permissions('inventory-requisitions:read')
  @ApiAuth({
    type: RequisitionLineResDto,
    summary:
      'Popup chọn vật tư — dùng chung "+ Lãnh từ LSX"/"+ Lãnh thủ công", kèm SL BOM/Đã lãnh/Tồn/' +
      'Đã giữ/Có thể lãnh/Khả dụng/SL lãnh gợi ý. `productionJobId` optional: có thì khoanh vùng ' +
      'theo định mức BOM của Job (SL BOM/Đã lãnh/SL lãnh gợi ý mới khác null), không có thì mọi ' +
      'SUPPLY tại kho',
    isPaginated: true,
  })
  getRequisitionLines(
    @Query({ schema: getRequisitionLinesReqSchema })
    query: GetRequisitionLinesReq,
  ): Promise<OffsetPaginatedDto<RequisitionLineResDto>> {
    return this.requisitionLinesService.getRequisitionPickerLines(query);
  }

  @Get(':requisitionId')
  @Permissions('inventory-requisitions:read')
  @ApiAuth({
    type: InventoryRequisitionResDto,
    summary: 'Chi tiết phiếu lãnh vật tư',
  })
  getInventoryRequisition(
    @UUIDParam('requisitionId') requisitionId: string,
  ): Promise<InventoryRequisitionResDto> {
    return this.inventoryRequisitionsService.getInventoryRequisition(
      requisitionId,
    );
  }

  @Get(':requisitionId/export-pdf')
  @Permissions('inventory-requisitions:read')
  @ApiAuth({
    summary: 'Xuất PDF Phiếu lãnh vật tư (BM 09-06)',
    fileType: 'application/pdf',
  })
  exportInventoryRequisitionPdf(
    @UUIDParam('requisitionId') requisitionId: string,
  ): Promise<StreamableFile> {
    return this.requisitionPdfService.exportInventoryRequisitionPdf(
      requisitionId,
    );
  }

  @Post()
  @Permissions('inventory-requisitions:create')
  @ApiAuth({
    summary: 'Lập phiếu lãnh vật tư — luôn DRAFT, không đụng tồn kho',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createInventoryRequisition(
    @Body({ schema: createInventoryRequisitionReqSchema })
    body: CreateInventoryRequisitionReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.inventoryRequisitionsService.createInventoryRequisition(
      body,
      payload.userId,
    );
  }

  @Patch(':requisitionId')
  @Permissions('inventory-requisitions:update')
  @ApiAuth({
    summary:
      'Sửa phiếu — chỉ khi DRAFT/REJECTED (REJECTED tự về DRAFT), items bắt buộc gửi lại toàn bộ',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateInventoryRequisition(
    @UUIDParam('requisitionId') requisitionId: string,
    @Body({ schema: updateInventoryRequisitionReqSchema })
    body: UpdateInventoryRequisitionReq,
  ): Promise<void> {
    return this.inventoryRequisitionsService.updateInventoryRequisition(
      requisitionId,
      body,
    );
  }

  @Delete(':requisitionId')
  @Permissions('inventory-requisitions:delete')
  @ApiAuth({
    summary: 'Xoá phiếu — chỉ khi DRAFT',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteInventoryRequisition(
    @UUIDParam('requisitionId') requisitionId: string,
  ): Promise<void> {
    return this.inventoryRequisitionsService.deleteInventoryRequisition(
      requisitionId,
    );
  }

  @Post(':requisitionId/send')
  @Permissions('inventory-requisitions:update')
  @ApiAuth({
    summary: 'Gửi duyệt — DRAFT/REJECTED → PENDING_APPROVAL',
    statusCode: HttpStatus.NO_CONTENT,
  })
  sendInventoryRequisition(
    @UUIDParam('requisitionId') requisitionId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.inventoryRequisitionsService.sendInventoryRequisition(
      requisitionId,
      payload.userId,
    );
  }

  @Post(':requisitionId/approve')
  @Permissions('inventory-requisitions:approve')
  @ApiAuth({
    summary:
      'Duyệt — PENDING_APPROVAL → APPROVED, chốt giữ hàng, tự sinh phiếu xuất kho DRAFT ' +
      '(kho post ở /inventory-issues mới trừ tồn)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  approveInventoryRequisition(
    @UUIDParam('requisitionId') requisitionId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.inventoryRequisitionsService.approveInventoryRequisition(
      requisitionId,
      payload.userId,
    );
  }

  @Post(':requisitionId/reject')
  @Permissions('inventory-requisitions:approve')
  @ApiAuth({
    summary: 'Từ chối — PENDING_APPROVAL → REJECTED, lý do bắt buộc',
    statusCode: HttpStatus.NO_CONTENT,
  })
  rejectInventoryRequisition(
    @UUIDParam('requisitionId') requisitionId: string,
    @Body({ schema: rejectInventoryRequisitionReqSchema })
    body: RejectInventoryRequisitionReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.inventoryRequisitionsService.rejectInventoryRequisition(
      requisitionId,
      body,
      payload.userId,
    );
  }

  @Post(':requisitionId/cancel')
  @Permissions('inventory-requisitions:update')
  @ApiAuth({
    summary:
      'Huỷ — DRAFT/PENDING_APPROVAL/APPROVED/REJECTED → CANCELLED, không đảo được từ ISSUED. Huỷ từ ' +
      'APPROVED kéo theo huỷ luôn phiếu xuất kho DRAFT đã tự sinh lúc duyệt',
    statusCode: HttpStatus.NO_CONTENT,
  })
  cancelInventoryRequisition(
    @UUIDParam('requisitionId') requisitionId: string,
  ): Promise<void> {
    return this.inventoryRequisitionsService.cancelInventoryRequisition(
      requisitionId,
    );
  }
}
