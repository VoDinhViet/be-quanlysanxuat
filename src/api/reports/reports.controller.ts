import { Controller, Get, Query, StreamableFile } from '@nestjs/common';

import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import {
  getNgSummaryReqSchema,
  type GetNgSummaryReq,
} from './schemas/get-ng-summary.req.schema.js';
import {
  getProductionProgressReqSchema,
  type GetProductionProgressReq,
} from './schemas/get-production-progress.req.schema.js';
import {
  getReportStatsReqSchema,
  type GetReportStatsReq,
} from './schemas/get-report-stats.req.schema.js';
import { ReportsService } from './reports.service.js';
import type { JobDueDateRes } from './schemas/job-due-date.res.schema.js';
import type { NgSummaryRes } from './schemas/ng-summary.res.schema.js';
import type { OutsourcingOrderDueDateRes } from './schemas/outsourcing-order-due-date.res.schema.js';
import type { PendingApprovalsRes } from './schemas/pending-approvals.res.schema.js';
import type { ProductionProgressRes } from './schemas/production-progress.res.schema.js';
import type { QcPassRateRes } from './schemas/qc-pass-rate.res.schema.js';
import type { ReportAlertsRes } from './schemas/report-alerts.res.schema.js';
import type { ReportStatsRes } from './schemas/report-stats.res.schema.js';

@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('stats')
  @Permissions('reports:read')
  @ApiAuth({
    summary:
      'KPI tổng quan nhà máy (đơn hàng/sản xuất/QC) cho trang Bảng điều khiển — có thể lọc theo khoảng ngày',
  })
  getStats(
    @Query({ schema: getReportStatsReqSchema }) query: GetReportStatsReq,
  ): Promise<ReportStatsRes> {
    return this.reportsService.getStats(query);
  }

  @Get('alerts')
  @Permissions('reports:read')
  @ApiAuth({
    summary:
      'Số đếm 4 cảnh báo quan trọng (Job trễ hạn, OS trễ hạn, NCR chưa xử lý, DO sắp giao) — không lọc theo ngày',
  })
  getAlerts(): Promise<ReportAlertsRes> {
    return this.reportsService.getAlerts();
  }

  @Get('job-due-date')
  @Permissions('reports:read')
  @ApiAuth({
    summary:
      'Top 5 Job trễ hạn nhất (jobDueDate xa hôm nay nhất trước) cho widget "Job trễ hạn" — không phân trang, không lọc',
  })
  getJobDueDate(): Promise<JobDueDateRes[]> {
    return this.reportsService.getJobDueDate();
  }

  @Get('outsourcing-order-due-date')
  @Permissions('reports:read')
  @ApiAuth({
    summary:
      'Top 5 OS-OUT trễ hạn nhất (expectedReturnDate xa hôm nay nhất trước) cho widget "Gia công ngoài trễ hạn" — không phân trang, không lọc',
  })
  getOutsourcingOrderDueDate(): Promise<OutsourcingOrderDueDateRes[]> {
    return this.reportsService.getOutsourcingOrderDueDate();
  }

  @Get('qc-pass-rate')
  @Permissions('reports:read')
  @ApiAuth({
    summary:
      'Tỷ lệ đạt IQC/OQC theo ngày, 7 ngày gần nhất (đủ 7 điểm, null cho ngày không có lần kiểm) cho widget "Tỷ lệ đạt QC" — không phân trang, không lọc',
  })
  getQcPassRate(): Promise<QcPassRateRes[]> {
    return this.reportsService.getQcPassRate();
  }

  @Get('production-progress')
  @Permissions('reports:read')
  @ApiAuth({
    summary:
      'Phân bố Job theo status cho donut "Tiến độ sản xuất" — luôn đủ 5 status, có thể lọc theo khoảng dueDate của đơn hàng gốc',
  })
  getProductionProgress(
    @Query({ schema: getProductionProgressReqSchema })
    query: GetProductionProgressReq,
  ): Promise<ProductionProgressRes> {
    return this.reportsService.getProductionProgress(query);
  }

  @Get('ng-summary')
  @Permissions('ncr:read')
  @ApiAuth({
    summary:
      'Báo cáo hàng NG: cộng NG công đoạn và NG OQC (lô kiểm lần đầu), nhóm theo LSX / Job / khách / tháng / nguồn; cột NCR chỉ để đối chiếu',
  })
  getNgSummary(
    @Query({ schema: getNgSummaryReqSchema }) query: GetNgSummaryReq,
  ): Promise<NgSummaryRes> {
    return this.reportsService.getNgSummary(query);
  }

  @Get('ng-summary/export')
  @Permissions('ncr:read')
  @ApiAuth({
    summary:
      'Xuất Excel báo cáo hàng NG — cùng bộ lọc và kiểu nhóm GET /reports/ng-summary',
  })
  exportNgSummary(
    @Query({ schema: getNgSummaryReqSchema }) query: GetNgSummaryReq,
  ): Promise<StreamableFile> {
    return this.reportsService.exportNgSummary(query);
  }

  @Get('pending-approvals')
  @ApiAuth({
    summary:
      'Số đếm "chờ duyệt" theo module cho badge sidebar — mỗi field chỉ đếm khi user hiện tại có quyền xử lý module đó (approve; riêng việc chờ tạo là create), ngược lại trả 0',
  })
  getPendingApprovals(
    @CurrentUser() user: JwtPayloadType,
  ): Promise<PendingApprovalsRes> {
    return this.reportsService.getPendingApprovals(user);
  }
}
