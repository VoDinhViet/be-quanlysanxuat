import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { OperationsModule } from '../operations/operations.module';
import { ProductionExecutionModule } from '../production-execution/production-execution.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [AuthModule, OperationsModule, ProductionExecutionModule],
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
