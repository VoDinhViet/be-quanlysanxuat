import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Delete,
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
import { OperationAccessService } from '../operations/operation-access.service.js';
import { OqcService } from '../oqc/oqc.service.js';
import { RequestJobOqcReqDto } from '../oqc/dto/request-job-oqc.req.dto.js';
import { ExportProductionJobsPlanReqDto } from './dto/export-production-jobs-plan.req.dto.js';
import { CreateProductionJobIssuesReqDto } from './dto/create-production-job-issues.req.dto.js';
import { UpdateProductionJobIssueReqDto } from './dto/update-production-job-issue.req.dto.js';
import { CreateProductionJobNoteReqDto } from './dto/create-production-job-note.req.dto.js';
import { GetLateProductionJobOperationsReqDto } from './dto/get-late-production-job-operations.req.dto.js';
import { GetProductionJobBomReqDto } from './dto/get-production-job-bom.req.dto.js';
import { GetProductionJobItemSummaryReqDto } from './dto/get-production-job-item-summary.req.dto.js';
import { GetProductionJobLogsReqDto } from './dto/get-production-job-logs.req.dto.js';
import { GetProductionJobNotesReqDto } from './dto/get-production-job-notes.req.dto.js';
import { GetProductionJobOperationsReqDto } from './dto/get-production-job-operations.req.dto.js';
import { GetProductionJobOperationTypeStatsReqDto } from './dto/get-production-job-operation-type-stats.req.dto.js';
import { GetProductionJobStatsReqDto } from './dto/get-production-job-stats.req.dto.js';
import { GetProductionJobsReqDto } from './dto/get-production-jobs.req.dto.js';
import { LateProductionJobOperationResDto } from './dto/late-production-job-operation.res.dto.js';
import { ProductionJobBomItemResDto } from './dto/production-job-bom-operation.res.dto.js';
import { ProductionJobPlanOperationResDto } from './dto/production-job-plan-operation.res.dto.js';
import { ProductionJobDetailResDto } from './dto/production-job-detail.res.dto.js';
import { ProductionJobIssueResDto } from './dto/production-job-issue.res.dto.js';
import { ProductionJobItemSummaryResDto } from './dto/production-job-item-summary.res.dto.js';
import { ProductionJobLogResDto } from './dto/production-job-log.res.dto.js';
import { ProductionJobNoteResDto } from './dto/production-job-note.res.dto.js';
import { ProductionJobOperationTypeStatResDto } from './dto/production-job-operation-type-stat.res.dto.js';
import { ProductionJobStatsResDto } from './dto/production-job-stats.res.dto.js';
import { ProductionJobResDto } from './dto/production-job.res.dto.js';
import { UpdateProductionJobOperationDueDateReqDto } from './dto/update-production-job-operation-due-date.req.dto.js';
import { UpdateProductionJobOperationsPlanReqDto } from './dto/update-production-job-operations-plan.req.dto.js';
import { ProductionJobPdfService } from './production-job-pdf.service.js';
import { ProductionJobsSummaryService } from './production-jobs-summary.service.js';
import { ProductionJobsService } from './production-jobs.service.js';

@ApiTags('Production Jobs')
@Controller('production-jobs')
export class ProductionJobsController {
  constructor(
    private readonly productionJobsService: ProductionJobsService,
    private readonly productionJobsSummaryService: ProductionJobsSummaryService,
    private readonly productionJobPdfService: ProductionJobPdfService,
    private readonly oqcService: OqcService,
    private readonly operationAccess: OperationAccessService,
  ) {}

  @Get()
  @Permissions('production:read')
  @ApiAuth({
    type: ProductionJobResDto,
    summary:
      '"Quản lý sản xuất" — list issued Job, one row per FG product per LSX',
    isPaginated: true,
  })
  getProductionJobs(
    @Query() reqDto: GetProductionJobsReqDto,
  ): Promise<OffsetPaginatedDto<ProductionJobResDto>> {
    return this.productionJobsService.getProductionJobs(reqDto);
  }

  // Khai trước ':jobId' để 'stats' không bị bắt nhầm thành id.
  @Get('stats')
  @Permissions('production:read')
  @ApiAuth({
    type: ProductionJobStatsResDto,
    summary:
      'Đếm Job theo trạng thái, cùng bộ lọc với danh sách (trừ trạng thái)',
  })
  getProductionJobStats(
    @Query() reqDto: GetProductionJobStatsReqDto,
  ): Promise<ProductionJobStatsResDto> {
    return this.productionJobsService.getProductionJobStats(reqDto);
  }

  // Khai trước ':jobId' để 'item-summary', 'late-operations' và 'operation-type-stats' không bị
  // bắt nhầm thành id.
  @Get('item-summary')
  @Permissions('production:read')
  @ApiAuth({
    type: ProductionJobItemSummaryResDto,
    isArray: true,
    summary: 'JOB counts per item, filtered by status (default COMPLETED)',
  })
  getProductionJobItemSummary(
    @Query() reqDto: GetProductionJobItemSummaryReqDto,
  ): Promise<ProductionJobItemSummaryResDto[]> {
    return this.productionJobsSummaryService.getItemSummary(reqDto);
  }

  @Get('late-operations')
  @Permissions('production:read')
  @ApiAuth({
    type: LateProductionJobOperationResDto,
    isArray: true,
    summary:
      'Overdue unfinished JOB operations with order and JOB, optionally without recent progress reports',
  })
  getLateProductionJobOperations(
    @Query() reqDto: GetLateProductionJobOperationsReqDto,
  ): Promise<LateProductionJobOperationResDto[]> {
    return this.productionJobsSummaryService.getLateOperations(reqDto);
  }

  @Get('operation-type-stats')
  @Permissions('production:read')
  @ApiAuth({
    type: ProductionJobOperationTypeStatResDto,
    isArray: true,
    summary: 'JOB operation counts by type (OUTSOURCE = outsourced operations)',
  })
  getProductionJobOperationTypeStats(
    @Query() reqDto: GetProductionJobOperationTypeStatsReqDto,
  ): Promise<ProductionJobOperationTypeStatResDto[]> {
    return this.productionJobsSummaryService.getOperationTypeStats(reqDto);
  }

  // Khai trước ':jobId' để không bị nuốt thành param đó.
  @Get('export-plan-pdf')
  @Permissions('production:read')
  @ApiAuth({
    summary: 'Xuất PDF Kế hoạch sản xuất (BM 08-01) cho các Job đã chọn',
    fileType: 'application/pdf',
  })
  exportProductionPlanPdf(
    @Query() reqDto: ExportProductionJobsPlanReqDto,
  ): Promise<StreamableFile> {
    return this.productionJobsService.exportProductionPlanPdf(reqDto);
  }

  @Get(':jobId')
  @Permissions('production:read')
  @ApiAuth({
    type: ProductionJobDetailResDto,
    summary: 'Get one Job',
  })
  getProductionJob(
    @UUIDParam('jobId') jobId: string,
  ): Promise<ProductionJobDetailResDto> {
    return this.productionJobsService.getProductionJob(jobId);
  }

  @Get(':jobId/export-pdf')
  @Permissions('production:read')
  @ApiAuth({
    summary: 'Xuất PDF Lệnh sản xuất theo Job (BM 08-05)',
    fileType: 'application/pdf',
  })
  exportProductionJobPdf(
    @UUIDParam('jobId') jobId: string,
  ): Promise<StreamableFile> {
    return this.productionJobPdfService.exportProductionJobPdf(jobId);
  }

  @Get(':jobId/bom')
  @Permissions('production:read')
  @ApiAuth({
    type: ProductionJobIssueResDto,
    summary: 'Nhu cầu vật tư của Job',
    isPaginated: true,
  })
  getProductionJobBom(
    @UUIDParam('jobId') jobId: string,
    @Query() reqDto: GetProductionJobBomReqDto,
  ): Promise<OffsetPaginatedDto<ProductionJobIssueResDto>> {
    return this.productionJobsService.getProductionJobBom(jobId, reqDto);
  }

  @Get(':jobId/operations')
  @Permissions('production:read')
  @ApiAuth({
    type: ProductionJobBomItemResDto,
    isArray: true,
    summary:
      'Công đoạn as-used của Job (INHOUSE + OUTSOURCE), nhóm theo BOM item — dùng để lấy ' +
      'jobOperationId cho POST /production-execution/operations/:jobOperationId/reports. ' +
      '`operationId` query optional lọc chỉ trả BOM item nào chứa đúng công đoạn đó ' +
      '(màn "Thực hiện sản xuất")',
  })
  async getProductionJobOperations(
    @UUIDParam('jobId') jobId: string,
    @Query() reqDto: GetProductionJobOperationsReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<ProductionJobBomItemResDto[]> {
    // Có `operationId` = đang xem từ màn "Thực hiện sản xuất" → chỉ công đoạn được phân công.
    if (reqDto.operationId) {
      await this.operationAccess.assertCanAccess(payload, reqDto.operationId);
    }

    return this.productionJobsService.getProductionJobOperations(
      jobId,
      reqDto.operationId,
    );
  }

  @Get(':jobId/notes')
  @Permissions('production:read')
  @ApiAuth({
    type: ProductionJobNoteResDto,
    summary: 'Ghi chú của Job — trao đổi tự do, không phải log thao tác',
    isPaginated: true,
  })
  getProductionJobNotes(
    @UUIDParam('jobId') jobId: string,
    @Query() reqDto: GetProductionJobNotesReqDto,
  ): Promise<OffsetPaginatedDto<ProductionJobNoteResDto>> {
    return this.productionJobsService.getProductionJobNotes(jobId, reqDto);
  }

  @Get(':jobId/logs')
  @Permissions('production:read')
  @ApiAuth({
    type: ProductionJobLogResDto,
    summary:
      'Lịch sử thao tác của Job — thời gian, người thực hiện, hành động, nội dung',
    isPaginated: true,
  })
  getProductionJobLogs(
    @UUIDParam('jobId') jobId: string,
    @Query() reqDto: GetProductionJobLogsReqDto,
  ): Promise<OffsetPaginatedDto<ProductionJobLogResDto>> {
    return this.productionJobsService.getProductionJobLogs(jobId, reqDto);
  }

  @Post(':jobId/notes')
  @Permissions('production:update')
  @ApiAuth({
    summary: 'Đăng một ghi chú cho Job',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createProductionJobNote(
    @UUIDParam('jobId') jobId: string,
    @Body() reqDto: CreateProductionJobNoteReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productionJobsService.createProductionJobNote(
      jobId,
      reqDto,
      payload.userId,
    );
  }

  @Post(':jobId/bom')
  @Permissions('production:update')
  @ApiAuth({
    summary:
      'Thêm một hoặc nhiều vật tư riêng cho Job — chỉ Job PENDING, không đổi sản phẩm gốc',
    statusCode: HttpStatus.NO_CONTENT,
  })
  addIssues(
    @UUIDParam('jobId') jobId: string,
    @Body() reqDto: CreateProductionJobIssuesReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productionJobsService.addIssues(jobId, reqDto, payload.userId);
  }

  @Patch(':jobId/bom/:issueId')
  @Permissions('production:update')
  @ApiAuth({
    summary: 'Sửa số lượng một vật tư của Job — chỉ Job PENDING',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateIssue(
    @UUIDParam('jobId') jobId: string,
    @UUIDParam('issueId') issueId: string,
    @Body() reqDto: UpdateProductionJobIssueReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productionJobsService.updateIssue(
      jobId,
      issueId,
      reqDto,
      payload.userId,
    );
  }

  @Delete(':jobId/bom/:issueId')
  @Permissions('production:update')
  @ApiAuth({
    summary: 'Xoá một vật tư khỏi Job — chỉ Job PENDING',
    statusCode: HttpStatus.NO_CONTENT,
  })
  removeIssue(
    @UUIDParam('jobId') jobId: string,
    @UUIDParam('issueId') issueId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productionJobsService.removeIssue(
      jobId,
      issueId,
      payload.userId,
    );
  }

  @Post(':jobId/snapshot')
  @Permissions('production:update')
  @ApiAuth({
    summary:
      'Tải lại BOM/công đoạn/vật tư từ sản phẩm gốc — chỉ Job PENDING, ghi đè snapshot hiện có',
    statusCode: HttpStatus.NO_CONTENT,
  })
  reloadSnapshot(@UUIDParam('jobId') jobId: string): Promise<void> {
    return this.productionJobsService.reloadSnapshot(jobId);
  }

  @Post(':jobId/start')
  @Permissions('production:update')
  @ApiAuth({
    summary:
      'Xác nhận kế hoạch — PENDING → IN_PROGRESS: dùng snapshot BOM/vật tư/công đoạn của Job, tự tạo đề xuất mua vật tư thiếu. Sau bước này POST /production-execution/operations/:jobOperationId/reports mở ngay',
    statusCode: HttpStatus.NO_CONTENT,
  })
  startJob(
    @UUIDParam('jobId') jobId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productionJobsService.startJob(jobId, payload.userId);
  }

  @Get(':jobId/operations/plan')
  @Permissions('production:read')
  @ApiAuth({
    type: ProductionJobPlanOperationResDto,
    isArray: true,
    summary:
      'Lấy danh sách các nhóm công đoạn trong Job để lập kế hoạch sản xuất',
  })
  getProductionJobPlanOperations(
    @UUIDParam('jobId') jobId: string,
  ): Promise<ProductionJobPlanOperationResDto[]> {
    return this.productionJobsService.getProductionJobPlanOperations(jobId);
  }

  @Patch(':jobId/operations/plan')
  @Permissions('production:update')
  @ApiAuth({
    summary:
      'Lập kế hoạch / cập nhật hàng loạt hạn cần hoàn thành của các công đoạn trong Job — chỉ khi Job IN_PROGRESS',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateProductionJobOperationsPlan(
    @UUIDParam('jobId') jobId: string,
    @Body() reqDto: UpdateProductionJobOperationsPlanReqDto,
  ): Promise<void> {
    return this.productionJobsService.updateProductionJobOperationsPlan(
      jobId,
      reqDto,
    );
  }

  @Patch(':jobId/operations/:jobOperationId/due-date')
  @Permissions('production:update')
  @ApiAuth({
    summary:
      'Đặt/sửa hạn cần hoàn thành của một công đoạn trong Job — chỉ khi Job IN_PROGRESS',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateProductionJobOperationDueDate(
    @UUIDParam('jobId') jobId: string,
    @UUIDParam('jobOperationId') jobOperationId: string,
    @Body() reqDto: UpdateProductionJobOperationDueDateReqDto,
  ): Promise<void> {
    return this.productionJobsService.updateProductionJobOperationDueDate(
      jobId,
      jobOperationId,
      reqDto,
    );
  }

  @Post(':jobId/qc')
  @Permissions('oqc:create')
  @ApiAuth({
    summary:
      'Yêu cầu OQC thành phẩm theo lô — SL (mặc định toàn bộ phần đã hoàn thành ở công đoạn cuối ' +
      'mà chưa xin kiểm), không cần chờ cả Job xong; Job phải có node Cấp 0',
    statusCode: HttpStatus.NO_CONTENT,
  })
  requestJobQc(
    @UUIDParam('jobId') jobId: string,
    @Body() reqDto: RequestJobOqcReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.oqcService.createOqcForJob(jobId, reqDto, payload.userId);
  }
}
