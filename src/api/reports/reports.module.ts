import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { OperationsModule } from '../operations/operations.module.js';
import { ProductionExecutionModule } from '../production-execution/production-execution.module.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

@Module({
  imports: [AuthModule, OperationsModule, ProductionExecutionModule],
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
