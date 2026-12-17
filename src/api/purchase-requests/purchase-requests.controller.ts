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
import { PurchaseChainNotesResDto } from '../purchase-notes/dto/purchase-chain-notes.res.dto.js';
import { PurchaseNotesService } from '../purchase-notes/purchase-notes.service.js';
import { CreatePurchaseRequestItemsReqDto } from './dto/create-purchase-request-items.req.dto.js';
import { CreatePurchaseRequestReqDto } from './dto/create-purchase-request.req.dto.js';
import { ArchivePurchaseRequestReqDto } from './dto/archive-purchase-request.req.dto.js';
import { GetPurchaseRequestsReqDto } from './dto/get-purchase-requests.req.dto.js';
import { GetStuckPurchaseRequestsReqDto } from './dto/get-stuck-purchase-requests.req.dto.js';
import { PagePurchaseRequestResDto } from './dto/page-purchase-request.res.dto.js';
import { PurchaseRequestResDto } from './dto/purchase-request.res.dto.js';
import { RejectPurchaseRequestReqDto } from './dto/reject-purchase-request.req.dto.js';
import { StuckPurchaseRequestResDto } from './dto/stuck-purchase-request.res.dto.js';
import { UpdatePurchaseRequestItemReqDto } from './dto/update-purchase-request-item.req.dto.js';
import { UpdatePurchaseRequestItemPurchasableReqDto } from './dto/update-purchase-request-item-purchasable.req.dto.js';
import { UpdatePurchaseRequestNeededDateReqDto } from './dto/update-purchase-request-needed-date.req.dto.js';
import { UpdatePurchaseRequestNoteReqDto } from './dto/update-purchase-request-note.req.dto.js';
import { PurchaseRequestsArchiveService } from './purchase-requests.archive.service.js';
import { PurchaseRequestsService } from './purchase-requests.service.js';
import { PurchaseRequestsSummaryService } from './purchase-requests-summary.service.js';

@ApiTags('Purchase Requests')
@Controller('purchase-requests')
export class PurchaseRequestsController {
  constructor(
    private readonly purchaseRequestsService: PurchaseRequestsService,
    private readonly purchaseRequestsArchiveService: PurchaseRequestsArchiveService,
    private readonly purchaseNotesService: PurchaseNotesService,
    private readonly purchaseRequestsSummaryService: PurchaseRequestsSummaryService,
  ) {}

  @Get()
  @Permissions('purchase-requests:read')
  @ApiAuth({
    type: PagePurchaseRequestResDto,
    summary: 'List purchase requests',
    isPaginated: true,
  })
  getPurchaseRequests(
    @Query() reqDto: GetPurchaseRequestsReqDto,
  ): Promise<OffsetPaginatedDto<PagePurchaseRequestResDto>> {
    return this.purchaseRequestsService.getPurchaseRequests(reqDto);
  }

  // Khai trước ':purchaseRequestId' để 'stuck' không bị bắt nhầm thành id.
  @Get('stuck')
  @Permissions('purchase-requests:read')
  @ApiAuth({
    type: StuckPurchaseRequestResDto,
    isArray: true,
    summary:
      'Approved purchase requests that still have lines not yet on any purchase order (DMH), earliest needed date first',
  })
  getStuckPurchaseRequests(
    @Query() reqDto: GetStuckPurchaseRequestsReqDto,
  ): Promise<StuckPurchaseRequestResDto[]> {
    return this.purchaseRequestsSummaryService.getStuckPurchaseRequests(reqDto);
  }

  @Get(':purchaseRequestId')
  @Permissions('purchase-requests:read')
  @ApiAuth({
    type: PurchaseRequestResDto,
    summary: 'Get purchase request detail',
  })
  getPurchaseRequest(
    @UUIDParam('purchaseRequestId') purchaseRequestId: string,
  ): Promise<PurchaseRequestResDto> {
    return this.purchaseRequestsService.getPurchaseRequest(purchaseRequestId);
  }

  @Post()
  @Permissions('purchase-requests:create')
  @ApiAuth({
    summary:
      'Lập đề xuất mua hàng tay — luôn DRAFT, không gắn LSX/Job, mọi dòng phải là vật tư SUPPLY',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createPurchaseRequest(
    @Body() reqDto: CreatePurchaseRequestReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.purchaseRequestsService.createPurchaseRequest(
      reqDto,
      payload.userId,
    );
  }

  @Delete(':purchaseRequestId')
  @Permissions('purchase-requests:delete')
  @ApiAuth({
    summary:
      'Xoá cả đề xuất — chỉ khi DRAFT/REJECTED, xoá luôn mọi dòng vật tư, không khôi phục được',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deletePurchaseRequest(
    @UUIDParam('purchaseRequestId') purchaseRequestId: string,
  ): Promise<void> {
    return this.purchaseRequestsService.deletePurchaseRequest(
      purchaseRequestId,
    );
  }

  @Post(':purchaseRequestId/send')
  @Permissions('purchase-requests:update')
  @ApiAuth({
    summary:
      'Gửi duyệt — DRAFT/REJECTED → PENDING_APPROVAL (REJECTED = gửi duyệt lại)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  sendPurchaseRequest(
    @UUIDParam('purchaseRequestId') purchaseRequestId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.purchaseRequestsService.sendPurchaseRequest(
      purchaseRequestId,
      payload.userId,
    );
  }

  @Post(':purchaseRequestId/approve')
  @Permissions('purchase-requests:approve')
  @ApiAuth({
    summary: 'Duyệt — PENDING_APPROVAL → APPROVED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  approvePurchaseRequest(
    @UUIDParam('purchaseRequestId') purchaseRequestId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.purchaseRequestsService.approvePurchaseRequest(
      purchaseRequestId,
      payload.userId,
    );
  }

  @Post(':purchaseRequestId/reject')
  @Permissions('purchase-requests:approve')
  @ApiAuth({
    summary:
      'Từ chối — PENDING_APPROVAL → REJECTED, lý do bắt buộc. Sửa/xoá dòng vật tư sau đó tự đưa về DRAFT',
    statusCode: HttpStatus.NO_CONTENT,
  })
  rejectPurchaseRequest(
    @UUIDParam('purchaseRequestId') purchaseRequestId: string,
    @Body() reqDto: RejectPurchaseRequestReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.purchaseRequestsService.rejectPurchaseRequest(
      purchaseRequestId,
      reqDto,
      payload.userId,
    );
  }

  @Post(':purchaseRequestId/archive')
  @Permissions('purchase-requests:approve')
  @ApiAuth({
    summary:
      'Lưu trữ đề xuất (Nháp, Từ chối hoặc Đã duyệt không còn dòng trong báo giá/đơn đặt hàng mở), lý do bắt buộc. Đề xuất Đã duyệt: dòng chưa xong bị đánh "Không mua"',
    statusCode: HttpStatus.NO_CONTENT,
  })
  archivePurchaseRequest(
    @UUIDParam('purchaseRequestId') purchaseRequestId: string,
    @Body() reqDto: ArchivePurchaseRequestReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.purchaseRequestsArchiveService.archivePurchaseRequest(
      purchaseRequestId,
      reqDto,
      payload.userId,
    );
  }

  @Post(':purchaseRequestId/unarchive')
  @Permissions('purchase-requests:approve')
  @ApiAuth({
    summary: 'Bỏ lưu trữ đề xuất; dòng đã "Không mua" giữ nguyên',
    statusCode: HttpStatus.NO_CONTENT,
  })
  unarchivePurchaseRequest(
    @UUIDParam('purchaseRequestId') purchaseRequestId: string,
  ): Promise<void> {
    return this.purchaseRequestsArchiveService.unarchivePurchaseRequest(
      purchaseRequestId,
    );
  }

  @Post(':purchaseRequestId/items')
  @Permissions('purchase-requests:update')
  @ApiAuth({
    summary:
      'Thêm dòng vật tư vào đề xuất — chỉ khi DRAFT/REJECTED (REJECTED tự về DRAFT), chỉ vật tư SUPPLY, không trùng dòng đã có',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createPurchaseRequestItems(
    @UUIDParam('purchaseRequestId') purchaseRequestId: string,
    @Body() reqDto: CreatePurchaseRequestItemsReqDto,
  ): Promise<void> {
    return this.purchaseRequestsService.createPurchaseRequestItems(
      purchaseRequestId,
      reqDto,
    );
  }

  @Patch(':purchaseRequestId/items/:purchaseRequestItemId')
  @Permissions('purchase-requests:update')
  @ApiAuth({
    summary:
      'Update SL đề xuất/note của một dòng vật tư — chỉ khi DRAFT/REJECTED (REJECTED tự về DRAFT)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updatePurchaseRequestItem(
    @UUIDParam('purchaseRequestId') purchaseRequestId: string,
    @UUIDParam('purchaseRequestItemId') purchaseRequestItemId: string,
    @Body() reqDto: UpdatePurchaseRequestItemReqDto,
  ): Promise<void> {
    return this.purchaseRequestsService.updatePurchaseRequestItem(
      purchaseRequestId,
      purchaseRequestItemId,
      reqDto,
    );
  }

  @Delete(':purchaseRequestId/items/:purchaseRequestItemId')
  @Permissions('purchase-requests:update')
  @ApiAuth({
    summary:
      'Xoá một dòng vật tư — chỉ khi DRAFT/REJECTED (REJECTED tự về DRAFT), phải còn ≥ 1 dòng sau khi xoá',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deletePurchaseRequestItem(
    @UUIDParam('purchaseRequestId') purchaseRequestId: string,
    @UUIDParam('purchaseRequestItemId') purchaseRequestItemId: string,
  ): Promise<void> {
    return this.purchaseRequestsService.deletePurchaseRequestItem(
      purchaseRequestId,
      purchaseRequestItemId,
    );
  }

  @Patch(':purchaseRequestId/items/:purchaseRequestItemId/purchasable')
  @Permissions('purchase-requests:update')
  @ApiAuth({
    summary:
      'Đánh dấu mua / không mua của một dòng vật tư — dùng cho các trạng thái sau khi duyệt',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updatePurchaseRequestItemPurchasable(
    @UUIDParam('purchaseRequestId') purchaseRequestId: string,
    @UUIDParam('purchaseRequestItemId') purchaseRequestItemId: string,
    @Body() reqDto: UpdatePurchaseRequestItemPurchasableReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.purchaseRequestsService.updatePurchaseRequestItemPurchasable(
      purchaseRequestId,
      purchaseRequestItemId,
      reqDto,
      payload.userId,
    );
  }

  @Patch(':purchaseRequestId/note')
  @Permissions('purchase-requests:update')
  @ApiAuth({
    summary: 'Update ghi chú chung của phiếu — sửa được ở mọi trạng thái',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updatePurchaseRequestNote(
    @UUIDParam('purchaseRequestId') purchaseRequestId: string,
    @Body() reqDto: UpdatePurchaseRequestNoteReqDto,
  ): Promise<void> {
    return this.purchaseRequestsService.updatePurchaseRequestNote(
      purchaseRequestId,
      reqDto,
    );
  }

  @Patch(':purchaseRequestId/needed-date')
  @Permissions('purchase-requests:update')
  @ApiAuth({
    summary:
      'Sửa ngày cần của phiếu — chỉ khi Nháp/Bị từ chối (đề xuất tự sinh từ Job mặc định ngày cần = ngày tạo)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updatePurchaseRequestNeededDate(
    @UUIDParam('purchaseRequestId') purchaseRequestId: string,
    @Body() reqDto: UpdatePurchaseRequestNeededDateReqDto,
  ): Promise<void> {
    return this.purchaseRequestsService.updatePurchaseRequestNeededDate(
      purchaseRequestId,
      reqDto,
    );
  }

  @Get(':purchaseRequestId/export-pdf')
  @Permissions('purchase-requests:read')
  @ApiAuth({
    summary: 'Xuất PDF Đề xuất mua hàng (BM 09-03)',
    fileType: 'application/pdf',
  })
  exportPurchaseRequestPdf(
    @UUIDParam('purchaseRequestId') purchaseRequestId: string,
  ): Promise<StreamableFile> {
    return this.purchaseRequestsService.exportPurchaseRequestPdf(
      purchaseRequestId,
    );
  }

  @Get(':purchaseRequestId/related-notes')
  @Permissions('purchase-requests:read')
  @ApiAuth({
    type: PurchaseChainNotesResDto,
    summary:
      'Ghi chú gộp của toàn bộ chứng từ liên quan trong chuỗi mua hàng (Báo giá/Đơn mua/Kho)',
  })
  getRelatedNotes(
    @UUIDParam('purchaseRequestId') purchaseRequestId: string,
  ): Promise<PurchaseChainNotesResDto> {
    return this.purchaseNotesService.getChainNotesFromRequest(
      purchaseRequestId,
    );
  }
}
