import { Module } from '@nestjs/common';

import { TemplatesModule } from '../../templates/templates.module.js';
import { OperationsModule } from '../operations/operations.module.js';
import { OqcModule } from '../oqc/oqc.module.js';
import { PurchaseRequestsModule } from '../purchase-requests/purchase-requests.module.js';
import { UsersModule } from '../users/users.module.js';
import { ProductionJobPdfService } from './production-job-pdf.service.js';
import { ProductionJobsController } from './production-jobs.controller.js';
import { ProductionJobsSummaryService } from './production-jobs-summary.service.js';
import { ProductionJobsService } from './production-jobs.service.js';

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
