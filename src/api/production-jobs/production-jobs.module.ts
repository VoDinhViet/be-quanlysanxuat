import { Module } from '@nestjs/common';

import { TemplatesModule } from '../../templates/templates.module';
import { OperationsModule } from '../operations/operations.module';
import { OqcModule } from '../oqc/oqc.module';
import { PurchaseRequestsModule } from '../purchase-requests/purchase-requests.module';
import { UsersModule } from '../users/users.module';
import { ProductionJobPdfService } from './production-job-pdf.service';
import { ProductionJobsController } from './production-jobs.controller';
import { ProductionJobsSummaryService } from './production-jobs-summary.service';
import { ProductionJobsService } from './production-jobs.service';

@Module({
  imports: [
    OperationsModule,
    OqcModule,
    PurchaseRequestsModule,
    TemplatesModule,
    UsersModule,
  ],
  controllers: [ProductionJobsController],
  providers: [
    ProductionJobsService,
    ProductionJobsSummaryService,
    ProductionJobPdfService,
  ],
  exports: [ProductionJobsService],
})
export class ProductionJobsModule {}
