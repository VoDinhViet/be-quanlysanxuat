import { Module } from '@nestjs/common';

import { TemplatesModule } from '../../templates/templates.module.js';
import { FilesModule } from '../files/files.module.js';
import { ProductionOrdersModule } from '../production-orders/production-orders.module.js';
import { OrdersController } from './orders.controller.js';
import { OrdersSummaryService } from './orders-summary.service.js';
import { OrdersService } from './orders.service.js';

@Module({
  imports: [FilesModule, ProductionOrdersModule, TemplatesModule],
  controllers: [OrdersController],
  providers: [OrdersService, OrdersSummaryService],
  exports: [OrdersService],
})
export class OrdersModule {}
