import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import {
  getProductionProgressReqSchema,
  type GetProductionProgressReq,
} from './schemas/get-production-progress.req.schema.js';
import {
  getReportStatsReqSchema,
  type GetReportStatsReq,
} from './schemas/get-report-stats.req.schema.js';
import { JobDueDateResDto } from './dto/job-due-date.res.dto.js';
import { OutsourcingOrderDueDateResDto } from './dto/outsourcing-order-due-date.res.dto.js';
import { PendingApprovalsResDto } from './dto/pending-approvals.res.dto.js';
import { ProductionProgressResDto } from './dto/production-progress.res.dto.js';
import { QcPassRateResDto } from './dto/qc-pass-rate.res.dto.js';
import { ReportAlertsResDto } from './dto/report-alerts.res.dto.js';
import { ReportStatsResDto } from './dto/report-stats.res.dto.js';
import { ReportsService } from './reports.service.js';

@ApiTags('Reports')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('stats')
  @Permissions('reports:read')
  @ApiAuth({
    type: ReportStatsResDto,
    summary:
      'KPI tổng quan nhà máy (đơn hàng/sản xuất/QC) cho trang Bảng điều khiển — có thể lọc theo khoảng ngày',
  })
  getStats(
    @Query({ schema: getReportStatsReqSchema }) query: GetReportStatsReq,
  ): Promise<ReportStatsResDto> {
    return this.reportsService.getStats(query);
  }

  @Get('alerts')
  @Permissions('reports:read')
  @ApiAuth({
    type: ReportAlertsResDto,
    summary:
      'Số đếm 4 cảnh báo quan trọng (Job trễ hạn, OS trễ hạn, NCR chưa xử lý, DO sắp giao) — không lọc theo ngày',
  })
  getAlerts(): Promise<ReportAlertsResDto> {
    return this.reportsService.getAlerts();
  }

  @Get('job-due-date')
  @Permissions('reports:read')
  @ApiAuth({
    type: JobDueDateResDto,
    isArray: true,
    summary:
      'Top 5 Job trễ hạn nhất (jobDueDate xa hôm nay nhất trước) cho widget "Job trễ hạn" — không phân trang, không lọc',
  })
  getJobDueDate(): Promise<JobDueDateResDto[]> {
    return this.reportsService.getJobDueDate();
  }

  @Get('outsourcing-order-due-date')
  @Permissions('reports:read')
  @ApiAuth({
    type: OutsourcingOrderDueDateResDto,
    isArray: true,
    summary:
      'Top 5 OS-OUT trễ hạn nhất (expectedReturnDate xa hôm nay nhất trước) cho widget "Gia công ngoài trễ hạn" — không phân trang, không lọc',
  })
  getOutsourcingOrderDueDate(): Promise<OutsourcingOrderDueDateResDto[]> {
    return this.reportsService.getOutsourcingOrderDueDate();
  }

  @Get('qc-pass-rate')
  @Permissions('reports:read')
  @ApiAuth({
    type: QcPassRateResDto,
    isArray: true,
    summary:
      'Tỷ lệ đạt IQC/OQC theo ngày, 7 ngày gần nhất (đủ 7 điểm, null cho ngày không có lần kiểm) cho widget "Tỷ lệ đạt QC" — không phân trang, không lọc',
  })
  getQcPassRate(): Promise<QcPassRateResDto[]> {
    return this.reportsService.getQcPassRate();
  }

  @Get('production-progress')
  @Permissions('reports:read')
  @ApiAuth({
    type: ProductionProgressResDto,
    summary:
      'Phân bố Job theo status cho donut "Tiến độ sản xuất" — luôn đủ 5 status, có thể lọc theo khoảng dueDate của đơn hàng gốc',
  })
  getProductionProgress(
    @Query({ schema: getProductionProgressReqSchema })
    query: GetProductionProgressReq,
  ): Promise<ProductionProgressResDto> {
    return this.reportsService.getProductionProgress(query);
  }

  @Get('pending-approvals')
  @ApiAuth({
    type: PendingApprovalsResDto,
    summary:
      'Số đếm "chờ duyệt" theo module cho badge sidebar — mỗi field chỉ đếm khi user hiện tại có quyền xử lý module đó (approve; riêng việc chờ tạo là create), ngược lại trả 0',
  })
  getPendingApprovals(
    @CurrentUser() user: JwtPayloadType,
  ): Promise<PendingApprovalsResDto> {
    return this.reportsService.getPendingApprovals(user);
  }
}
