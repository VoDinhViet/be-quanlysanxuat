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

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OperationAccessService } from '../operations/operation-access.service.js';
import { OqcService } from '../oqc/oqc.service.js';
import {
  requestJobOqcReqSchema,
  type RequestJobOqcReq,
} from '../oqc/schemas/request-job-oqc.req.schema.js';
import {
  exportProductionJobsPlanReqSchema,
  type ExportProductionJobsPlanReq,
} from './schemas/export-production-jobs-plan.req.schema.js';
import {
  createProductionJobIssuesReqSchema,
  type CreateProductionJobIssuesReq,
} from './schemas/create-production-job-issues.req.schema.js';
import {
  updateProductionJobIssueReqSchema,
  type UpdateProductionJobIssueReq,
} from './schemas/update-production-job-issue.req.schema.js';
import {
  updateProductionJobSuppliedByReqSchema,
  type UpdateProductionJobSuppliedByReq,
} from './schemas/update-production-job-supplied-by.req.schema.js';
import {
  createProductionJobNoteReqSchema,
  type CreateProductionJobNoteReq,
} from './schemas/create-production-job-note.req.schema.js';
import {
  getLateProductionJobOperationsReqSchema,
  type GetLateProductionJobOperationsReq,
} from './schemas/get-late-production-job-operations.req.schema.js';
import {
  getProductionJobBomReqSchema,
  type GetProductionJobBomReq,
} from './schemas/get-production-job-bom.req.schema.js';
import {
  getProductionJobItemSummaryReqSchema,
  type GetProductionJobItemSummaryReq,
} from './schemas/get-production-job-item-summary.req.schema.js';
import {
  getProductionJobLogsReqSchema,
  type GetProductionJobLogsReq,
} from './schemas/get-production-job-logs.req.schema.js';
import {
  getProductionJobNotesReqSchema,
  type GetProductionJobNotesReq,
} from './schemas/get-production-job-notes.req.schema.js';
import {
  getProductionJobOperationsReqSchema,
  type GetProductionJobOperationsReq,
} from './schemas/get-production-job-operations.req.schema.js';
import {
  getProductionJobOperationTypeStatsReqSchema,
  type GetProductionJobOperationTypeStatsReq,
} from './schemas/get-production-job-operation-type-stats.req.schema.js';
import {
  getProductionJobStatsReqSchema,
  type GetProductionJobStatsReq,
} from './schemas/get-production-job-stats.req.schema.js';
import {
  getProductionJobsReqSchema,
  type GetProductionJobsReq,
} from './schemas/get-production-jobs.req.schema.js';
import {
  updateProductionJobOperationDueDateReqSchema,
  type UpdateProductionJobOperationDueDateReq,
} from './schemas/update-production-job-operation-due-date.req.schema.js';
import {
  updateProductionJobOperationsPlanReqSchema,
  type UpdateProductionJobOperationsPlanReq,
} from './schemas/update-production-job-operations-plan.req.schema.js';
import { ProductionJobPdfService } from './production-job-pdf.service.js';
import { ProductionJobsSummaryService } from './production-jobs-summary.service.js';
import { ProductionJobsService } from './production-jobs.service.js';
import type { LateProductionJobOperationRes } from './schemas/late-production-job-operation.res.schema.js';
import type { ProductionJobBomItemRes } from './schemas/production-job-bom-operation.res.schema.js';
import type { ProductionJobDetailRes } from './schemas/production-job-detail.res.schema.js';
import type { ProductionJobIssueRes } from './schemas/production-job-issue.res.schema.js';
import type { ProductionJobItemSummaryRes } from './schemas/production-job-item-summary.res.schema.js';
import type { ProductionJobLogRes } from './schemas/production-job-log.res.schema.js';
import type { ProductionJobNoteRes } from './schemas/production-job-note.res.schema.js';
import type { ProductionJobOperationTypeStatRes } from './schemas/production-job-operation-type-stat.res.schema.js';
import type { ProductionJobPlanOperationRes } from './schemas/production-job-plan-operation.res.schema.js';
import type { ProductionJobStatsRes } from './schemas/production-job-stats.res.schema.js';
import type { ProductionJobRes } from './schemas/production-job.res.schema.js';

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
    summary:
      '"Quản lý sản xuất" — list issued Job, one row per FG product per LSX',
  })
  getProductionJobs(
    @Query({ schema: getProductionJobsReqSchema }) query: GetProductionJobsReq,
  ): Promise<OffsetPaginatedDto<ProductionJobRes>> {
    return this.productionJobsService.getProductionJobs(query);
  }

  // Khai trước ':jobId' để 'stats' không bị bắt nhầm thành id.
  @Get('stats')
  @Permissions('production:read')
  @ApiAuth({
    summary:
      'Đếm Job theo trạng thái, cùng bộ lọc với danh sách (trừ trạng thái)',
  })
  getProductionJobStats(
    @Query({ schema: getProductionJobStatsReqSchema })
    query: GetProductionJobStatsReq,
  ): Promise<ProductionJobStatsRes> {
    return this.productionJobsService.getProductionJobStats(query);
  }

  // Khai trước ':jobId' để 'item-summary', 'late-operations' và 'operation-type-stats' không bị
  // bắt nhầm thành id.
  @Get('item-summary')
  @Permissions('production:read')
  @ApiAuth({
    summary: 'JOB counts per item, filtered by status (default COMPLETED)',
  })
  getProductionJobItemSummary(
    @Query({ schema: getProductionJobItemSummaryReqSchema })
    query: GetProductionJobItemSummaryReq,
  ): Promise<ProductionJobItemSummaryRes[]> {
    return this.productionJobsSummaryService.getItemSummary(query);
  }

  @Get('late-operations')
  @Permissions('production:read')
  @ApiAuth({
    summary:
      'Overdue unfinished JOB operations with order and JOB, optionally without recent progress reports',
  })
  getLateProductionJobOperations(
    @Query({ schema: getLateProductionJobOperationsReqSchema })
    query: GetLateProductionJobOperationsReq,
  ): Promise<LateProductionJobOperationRes[]> {
    return this.productionJobsSummaryService.getLateOperations(query);
  }

  @Get('operation-type-stats')
  @Permissions('production:read')
  @ApiAuth({
    summary: 'JOB operation counts by type (OUTSOURCE = outsourced operations)',
  })
  getProductionJobOperationTypeStats(
    @Query({ schema: getProductionJobOperationTypeStatsReqSchema })
    query: GetProductionJobOperationTypeStatsReq,
  ): Promise<ProductionJobOperationTypeStatRes[]> {
    return this.productionJobsSummaryService.getOperationTypeStats(query);
  }

  // Khai trước ':jobId' để không bị nuốt thành param đó.
  @Get('export-plan-pdf')
  @Permissions('production:read')
  @ApiAuth({
    summary: 'Xuất PDF Kế hoạch sản xuất (BM 08-01) cho các Job đã chọn',
  })
  exportProductionPlanPdf(
    @Query({ schema: exportProductionJobsPlanReqSchema })
    query: ExportProductionJobsPlanReq,
  ): Promise<StreamableFile> {
    return this.productionJobsService.exportProductionPlanPdf(query);
  }

  @Get(':jobId')
  @Permissions('production:read')
  @ApiAuth({ summary: 'Get one Job' })
  getProductionJob(
    @UUIDParam('jobId') jobId: string,
  ): Promise<ProductionJobDetailRes> {
    return this.productionJobsService.getProductionJob(jobId);
  }

  @Get(':jobId/export-pdf')
  @Permissions('production:read')
  @ApiAuth({ summary: 'Xuất PDF Lệnh sản xuất theo Job (BM 08-05)' })
  exportProductionJobPdf(
    @UUIDParam('jobId') jobId: string,
  ): Promise<StreamableFile> {
    return this.productionJobPdfService.exportProductionJobPdf(jobId);
  }

  @Get(':jobId/bom')
  @Permissions('production:read')
  @ApiAuth({ summary: 'Nhu cầu vật tư của Job' })
  getProductionJobBom(
    @UUIDParam('jobId') jobId: string,
    @Query({ schema: getProductionJobBomReqSchema })
    query: GetProductionJobBomReq,
  ): Promise<OffsetPaginatedDto<ProductionJobIssueRes>> {
    return this.productionJobsService.getProductionJobBom(jobId, query);
  }

  @Get(':jobId/operations')
  @Permissions('production:read')
  @ApiAuth({
    summary:
      'Công đoạn as-used của Job (INHOUSE + OUTSOURCE), nhóm theo BOM item — dùng để lấy ' +
      'jobOperationId cho POST /production-execution/operations/:jobOperationId/reports. ' +
      '`operationId` query optional lọc chỉ trả BOM item nào chứa đúng công đoạn đó ' +
      '(màn "Thực hiện sản xuất")',
  })
  async getProductionJobOperations(
    @UUIDParam('jobId') jobId: string,
    @Query({ schema: getProductionJobOperationsReqSchema })
    query: GetProductionJobOperationsReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<ProductionJobBomItemRes[]> {
    // Có `operationId` = đang xem từ màn "Thực hiện sản xuất" → chỉ công đoạn được phân công.
    if (query.operationId) {
      await this.operationAccess.assertCanAccess(payload, query.operationId);
    }

    return this.productionJobsService.getProductionJobOperations(
      jobId,
      query.operationId,
    );
  }

  @Get(':jobId/notes')
  @Permissions('production:read')
  @ApiAuth({
    summary: 'Ghi chú của Job — trao đổi tự do, không phải log thao tác',
  })
  getProductionJobNotes(
    @UUIDParam('jobId') jobId: string,
    @Query({ schema: getProductionJobNotesReqSchema })
    query: GetProductionJobNotesReq,
  ): Promise<OffsetPaginatedDto<ProductionJobNoteRes>> {
    return this.productionJobsService.getProductionJobNotes(jobId, query);
  }

  @Get(':jobId/logs')
  @Permissions('production:read')
  @ApiAuth({
    summary:
      'Lịch sử thao tác của Job — thời gian, người thực hiện, hành động, nội dung',
  })
  getProductionJobLogs(
    @UUIDParam('jobId') jobId: string,
    @Query({ schema: getProductionJobLogsReqSchema })
    query: GetProductionJobLogsReq,
  ): Promise<OffsetPaginatedDto<ProductionJobLogRes>> {
    return this.productionJobsService.getProductionJobLogs(jobId, query);
  }

  @Post(':jobId/notes')
  @Permissions('production:update')
  @ApiAuth({
    summary: 'Đăng một ghi chú cho Job',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createProductionJobNote(
    @UUIDParam('jobId') jobId: string,
    @Body({ schema: createProductionJobNoteReqSchema })
    body: CreateProductionJobNoteReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productionJobsService.createProductionJobNote(
      jobId,
      body,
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
    @Body({ schema: createProductionJobIssuesReqSchema })
    body: CreateProductionJobIssuesReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productionJobsService.addIssues(jobId, body, payload.userId);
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
    @Body({ schema: updateProductionJobIssueReqSchema })
    body: UpdateProductionJobIssueReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productionJobsService.updateIssue(
      jobId,
      issueId,
      body,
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

  @Patch(':jobId/bom-nodes/:nodeId/supplied-by')
  @Permissions('production:update')
  @ApiAuth({
    summary:
      'Đổi nguồn mua / khách cấp của một vật tư trong Job — chỉ Job PENDING, tính lại SL theo NG%',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateBomNodeSuppliedBy(
    @UUIDParam('jobId') jobId: string,
    @UUIDParam('nodeId') nodeId: string,
    @Body({ schema: updateProductionJobSuppliedByReqSchema })
    body: UpdateProductionJobSuppliedByReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productionJobsService.updateBomNodeSuppliedBy(
      jobId,
      nodeId,
      body,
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
    summary:
      'Lấy danh sách các nhóm công đoạn trong Job để lập kế hoạch sản xuất',
  })
  getProductionJobPlanOperations(
    @UUIDParam('jobId') jobId: string,
  ): Promise<ProductionJobPlanOperationRes[]> {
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
    @Body({ schema: updateProductionJobOperationsPlanReqSchema })
    body: UpdateProductionJobOperationsPlanReq,
  ): Promise<void> {
    return this.productionJobsService.updateProductionJobOperationsPlan(
      jobId,
      body,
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
    @Body({ schema: updateProductionJobOperationDueDateReqSchema })
    body: UpdateProductionJobOperationDueDateReq,
  ): Promise<void> {
    return this.productionJobsService.updateProductionJobOperationDueDate(
      jobId,
      jobOperationId,
      body,
    );
  }

  @Post(':jobId/qc')
  @Permissions('oqc:create')
  @ApiAuth({
    summary:
      'Yêu cầu OQC thành phẩm theo lô — SL (mặc định toàn bộ phần đã hoàn thành ở công đoạn cuối ' +
      'mà chưa xin kiểm), không cần chờ cả Job xong; Job phải có node FG',
    statusCode: HttpStatus.NO_CONTENT,
  })
  requestJobQc(
    @UUIDParam('jobId') jobId: string,
    @Body({ schema: requestJobOqcReqSchema }) body: RequestJobOqcReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.oqcService.createOqcForJob(jobId, body, payload.userId);
  }
}
