import { Module } from '@nestjs/common';

import { FilesModule } from '../files/files.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { ProductionJobsModule } from '../production-jobs/production-jobs.module.js';
import { ProductionOrdersController } from './production-orders.controller.js';
import { ProductionOrdersSummaryService } from './production-orders-summary.service.js';
import { ProductionOrdersService } from './production-orders.service.js';

@Module({
  imports: [FilesModule, InventoryModule, ProductionJobsModule],
  controllers: [ProductionOrdersController],
  providers: [ProductionOrdersService, ProductionOrdersSummaryService],
  exports: [ProductionOrdersService],
})
export class ProductionOrdersModule {}
