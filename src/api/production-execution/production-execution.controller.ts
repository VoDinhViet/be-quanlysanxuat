import { Body, Controller, Get, HttpStatus, Post, Query } from '@nestjs/common';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import {
  getSupplyStatusReqSchema,
  type GetSupplyStatusReq,
} from './schemas/get-supply-status.req.schema.js';
import type { SupplyStatusRes } from './schemas/supply-status.res.schema.js';
import {
  closeJobOperationReqSchema,
  type CloseJobOperationReq,
} from './schemas/close-job-operation.req.schema.js';
import {
  createJobOperationReportReqSchema,
  type CreateJobOperationReportReq,
} from './schemas/create-job-operation-report.req.schema.js';
import {
  getJobOperationReportsReqSchema,
  type GetJobOperationReportsReq,
} from './schemas/get-job-operation-reports.req.schema.js';
import {
  getProductionExecutionJobReqSchema,
  type GetProductionExecutionJobReq,
} from './schemas/get-production-execution-job.req.schema.js';
import {
  getProductionExecutionJobsReqSchema,
  type GetProductionExecutionJobsReq,
} from './schemas/get-production-execution-jobs.req.schema.js';
import {
  getProductionExecutionOperationsReqSchema,
  type GetProductionExecutionOperationsReq,
} from './schemas/get-production-execution-operations.req.schema.js';
import { ProductionExecutionCloseService } from './production-execution.close.service.js';
import { ProductionExecutionService } from './production-execution.service.js';
import type { ProductionJobBomItemRes } from '../production-jobs/schemas/production-job-bom-operation.res.schema.js';
import type { PageProductionExecutionJobRes } from './schemas/page-production-execution-job.res.schema.js';
import type { ProductionExecutionJobDetailRes } from './schemas/production-execution-job-detail.res.schema.js';
import type { ProductionExecutionOperationRes } from './schemas/production-execution-operation.res.schema.js';
import type { ProductionExecutionReportRes } from './schemas/production-execution-report.res.schema.js';

@Controller('production-execution')
export class ProductionExecutionController {
  constructor(
    private readonly productionExecutionService: ProductionExecutionService,
    private readonly productionExecutionCloseService: ProductionExecutionCloseService,
  ) {}

  @Get('operations')
  @Permissions('production-execution:read')
  @ApiAuth({
    summary:
      '"Thực hiện sản xuất" bước 1 — thẻ chọn công đoạn, một thẻ / công đoạn có ít nhất 1 Job khớp bộ lọc; người dùng chỉ thấy công đoạn được phân công (trừ khi có production-execution:read-all)',
  })
  getOperations(
    @Query({ schema: getProductionExecutionOperationsReqSchema })
    query: GetProductionExecutionOperationsReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<ProductionExecutionOperationRes[]> {
    return this.productionExecutionService.getOperations(query, payload);
  }

  @Get('jobs')
  @Permissions('production-execution:read')
  @ApiAuth({
    summary:
      '"Thực hiện sản xuất" bước 2 — danh sách công việc của một công đoạn đang chọn',
  })
  getJobs(
    @Query({ schema: getProductionExecutionJobsReqSchema })
    query: GetProductionExecutionJobsReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<OffsetPaginatedDto<PageProductionExecutionJobRes>> {
    return this.productionExecutionService.getJobs(query, payload);
  }

  @Get('jobs/:productionJobId')
  @Permissions('production-execution:read')
  @ApiAuth({
    summary:
      'Header của Job cho màn "Thực hiện sản xuất" — cần operationId thuộc phạm vi được phân công',
  })
  getJob(
    @UUIDParam('productionJobId') productionJobId: string,
    @Query({ schema: getProductionExecutionJobReqSchema })
    query: GetProductionExecutionJobReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<ProductionExecutionJobDetailRes> {
    return this.productionExecutionService.getJob(
      productionJobId,
      query.operationId,
      payload,
    );
  }

  @Get('jobs/:productionJobId/operations')
  @Permissions('production-execution:read')
  @ApiAuth({
    summary:
      'Node → công đoạn của Job đã lọc theo operationId (bắt buộc, thuộc phạm vi được phân công)',
  })
  getJobOperations(
    @UUIDParam('productionJobId') productionJobId: string,
    @Query({ schema: getProductionExecutionJobReqSchema })
    query: GetProductionExecutionJobReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<ProductionJobBomItemRes[]> {
    return this.productionExecutionService.getJobOperations(
      productionJobId,
      query.operationId,
      payload,
    );
  }

  @Get('jobs/:productionJobId/reports')
  @Permissions('production-execution:read')
  @ApiAuth({
    summary:
      'Lấy lịch sử báo cáo sản lượng của một Job (mỗi lần báo cáo một dòng, phân trang)',
  })
  getJobOperationReports(
    @UUIDParam('productionJobId') productionJobId: string,
    @Query({ schema: getJobOperationReportsReqSchema })
    query: GetJobOperationReportsReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<OffsetPaginatedDto<ProductionExecutionReportRes>> {
    return this.productionExecutionService.getJobOperationReports(
      productionJobId,
      query,
      payload,
    );
  }

  @Post('operations/:jobOperationId/reports')
  @Permissions('production-execution:report')
  @ApiAuth({
    summary:
      '"Thực hiện sản xuất" bước 4 — lưu báo cáo hoàn thành lần này cho một node, cộng dồn',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createJobOperationReport(
    @UUIDParam('jobOperationId') jobOperationId: string,
    @Body({ schema: createJobOperationReportReqSchema })
    body: CreateJobOperationReportReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productionExecutionService.createJobOperationReport(
      jobOperationId,
      body,
      payload,
    );
  }

  @Get('operations/:jobOperationId/supply-status')
  @Permissions('production-execution:read')
  @ApiAuth({
    summary: 'Vật tư còn thiếu nếu công đoạn làm thêm `quantity`',
  })
  getSupplyStatus(
    @UUIDParam('jobOperationId') jobOperationId: string,
    @Query({ schema: getSupplyStatusReqSchema }) query: GetSupplyStatusReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<SupplyStatusRes> {
    return this.productionExecutionService.getSupplyStatus(
      jobOperationId,
      query.quantity,
      payload,
    );
  }

  @Post('operations/:jobOperationId/close')
  @Permissions('production-execution:close')
  @ApiAuth({
    summary:
      'Đóng công đoạn bằng tay khi SL đạt chưa đủ kế hoạch (bắt buộc lý do, ghi log JOB)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  closeJobOperation(
    @UUIDParam('jobOperationId') jobOperationId: string,
    @Body({ schema: closeJobOperationReqSchema }) body: CloseJobOperationReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productionExecutionCloseService.closeOperation(
      jobOperationId,
      body,
      payload,
    );
  }

  @Post('operations/:jobOperationId/reopen')
  @Permissions('production-execution:close')
  @ApiAuth({
    summary:
      'Mở lại công đoạn đã đóng tay (chỉ khi công đoạn sau chưa báo cáo kể từ lúc đóng)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  reopenJobOperation(
    @UUIDParam('jobOperationId') jobOperationId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productionExecutionCloseService.reopenOperation(
      jobOperationId,
      payload,
    );
  }
}
