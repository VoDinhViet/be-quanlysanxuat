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
import { XLSX_MIME } from '../../common/utils/excel.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import {
  confirmIqcReqSchema,
  type ConfirmIqcReq,
} from './schemas/confirm-iqc.req.schema.js';
import {
  createIqcReqSchema,
  type CreateIqcReq,
} from './schemas/create-iqc.req.schema.js';
import {
  exportIqcReqSchema,
  type ExportIqcReq,
} from './schemas/export-iqc.req.schema.js';
import {
  getIqcInspectionRateReqSchema,
  type GetIqcInspectionRateReq,
} from './schemas/get-iqc-inspection-rate.req.schema.js';
import {
  getIqcSupplierFailRateReqSchema,
  type GetIqcSupplierFailRateReq,
} from './schemas/get-iqc-supplier-fail-rate.req.schema.js';
import {
  getIqcsReqSchema,
  type GetIqcsReq,
} from './schemas/get-iqcs.req.schema.js';
import {
  getOpenIqcFailuresReqSchema,
  type GetOpenIqcFailuresReq,
} from './schemas/get-open-iqc-failures.req.schema.js';
import { IqcResDto } from './dto/iqc.res.dto.js';
import { IqcInspectionRateResDto } from './dto/iqc-inspection-rate.res.dto.js';
import { IqcStatsResDto } from './dto/iqc-stats.res.dto.js';
import { IqcSupplierFailRateResDto } from './dto/iqc-supplier-fail-rate.res.dto.js';
import { OpenIqcFailureResDto } from './dto/open-iqc-failure.res.dto.js';
import { PageIqcResDto } from './dto/page-iqc.res.dto.js';
import {
  updateIqcReqSchema,
  type UpdateIqcReq,
} from './schemas/update-iqc.req.schema.js';
import { IqcService } from './iqc.service.js';
import { IqcSummaryService } from './iqc-summary.service.js';

@ApiTags('IQC')
@Controller('iqc')
export class IqcController {
  constructor(
    private readonly iqcService: IqcService,
    private readonly iqcSummaryService: IqcSummaryService,
  ) {}

  @Get()
  @Permissions('iqc:read')
  @ApiAuth({
    type: PageIqcResDto,
    summary: 'List phiếu IQC',
    isPaginated: true,
  })
  getIqcs(
    @Query({ schema: getIqcsReqSchema }) query: GetIqcsReq,
  ): Promise<OffsetPaginatedDto<PageIqcResDto>> {
    return this.iqcService.getIqcs(query);
  }

  // Khai trước ':iqcId' để 'stats' không bị bắt nhầm thành id — cùng khuôn `orders.controller.ts`.
  @Get('stats')
  @Permissions('iqc:read')
  @ApiAuth({
    type: IqcStatsResDto,
    summary:
      'Thống kê IQC (tổng / chưa kiểm / PASS / FAIL / chờ xử lý / chờ trả NCC / hoàn thành)',
  })
  getIqcStats(): Promise<IqcStatsResDto> {
    return this.iqcService.getIqcStats();
  }

  // Ba route thống kê dưới đây khai trước ':iqcId' để không bị bắt nhầm thành id.
  @Get('inspection-rate')
  @Permissions('iqc:read')
  @ApiAuth({
    type: IqcInspectionRateResDto,
    isArray: true,
    summary:
      'Completed IQC inspections by result (pass, fail), grouped by result, day or supplier',
  })
  getIqcInspectionRate(
    @Query({ schema: getIqcInspectionRateReqSchema })
    query: GetIqcInspectionRateReq,
  ): Promise<IqcInspectionRateResDto[]> {
    return this.iqcSummaryService.getInspectionRate(query);
  }

  @Get('supplier-fail-rate')
  @Permissions('iqc:read')
  @ApiAuth({
    type: IqcSupplierFailRateResDto,
    isArray: true,
    summary:
      'IQC fail rate per supplier, only suppliers with at least one failure, highest rate first',
  })
  getIqcSupplierFailRate(
    @Query({ schema: getIqcSupplierFailRateReqSchema })
    query: GetIqcSupplierFailRateReq,
  ): Promise<IqcSupplierFailRateResDto[]> {
    return this.iqcSummaryService.getSupplierFailRate(query);
  }

  @Get('open-failures')
  @Permissions('iqc:read')
  @ApiAuth({
    type: OpenIqcFailureResDto,
    isArray: true,
    summary:
      'Failed IQC inspections still open (not completed, or completed without a disposition), oldest first',
  })
  getOpenIqcFailures(
    @Query({ schema: getOpenIqcFailuresReqSchema })
    query: GetOpenIqcFailuresReq,
  ): Promise<OpenIqcFailureResDto[]> {
    return this.iqcSummaryService.getOpenIqcFailures(query);
  }

  // Khai trước ':iqcId' để 'export' không bị bắt nhầm thành id — cùng lý do 'stats' ở trên.
  @Get('export')
  @Permissions('iqc:read')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách IQC — cùng bộ lọc GET /iqc, không phân trang',
    fileType: XLSX_MIME,
  })
  exportIqc(
    @Query({ schema: exportIqcReqSchema }) query: ExportIqcReq,
  ): Promise<StreamableFile> {
    return this.iqcService.exportIqc(query);
  }

  @Get(':iqcId')
  @Permissions('iqc:read')
  @ApiAuth({
    type: IqcResDto,
    summary: 'Chi tiết phiếu IQC',
  })
  getIqc(@UUIDParam('iqcId') iqcId: string): Promise<IqcResDto> {
    return this.iqcService.getIqc(iqcId);
  }

  @Post()
  @Permissions('iqc:create')
  @ApiAuth({
    summary: 'Tạo phiếu IQC',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createIqc(
    @Body({ schema: createIqcReqSchema }) body: CreateIqcReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.iqcService.createIqc(body, payload.userId);
  }

  @Post(':iqcId/confirm')
  @Permissions('iqc:update')
  @ApiAuth({
    summary:
      'Lưu kết quả kiểm QC (nút "Lưu" duy nhất của trang chi tiết IQC) — QC tự chọn PASS/FAIL, ' +
      'ghi đè toàn bộ quyết định mỗi lần gọi, gọi lại được nhiều lần trừ khi đã WAITING_RETURN hoặc COMPLETED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  confirmIqc(
    @UUIDParam('iqcId') iqcId: string,
    @Body({ schema: confirmIqcReqSchema }) body: ConfirmIqcReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.iqcService.confirmIqc(iqcId, body, payload.userId);
  }

  @Patch(':iqcId')
  @Permissions('iqc:update')
  @ApiAuth({
    summary:
      'Sửa lại thông tin ngữ cảnh (tiêu chuẩn kiểm/người kiểm tra/ngày kiểm tra/dụng cụ đo) — chỉ khi đã confirm',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateIqc(
    @UUIDParam('iqcId') iqcId: string,
    @Body({ schema: updateIqcReqSchema }) body: UpdateIqcReq,
  ): Promise<void> {
    return this.iqcService.updateIqc(iqcId, body);
  }

  @Delete(':iqcId')
  @Permissions('iqc:delete')
  @ApiAuth({
    summary: 'Xoá phiếu IQC — chỉ khi còn NOT_INSPECTED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteIqc(@UUIDParam('iqcId') iqcId: string): Promise<void> {
    return this.iqcService.deleteIqc(iqcId);
  }
}
