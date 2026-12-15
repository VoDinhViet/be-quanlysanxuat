import { Module } from '@nestjs/common';

import { TemplatesModule } from '../../templates/templates.module.js';
import { OperationsModule } from '../operations/operations.module.js';
import { OutsourcingOrderPdfService } from './outsourcing-order-pdf.service.js';
import { OutsourcingOrdersController } from './outsourcing-orders.controller.js';
import { OutsourcingOrdersSummaryService } from './outsourcing-orders-summary.service.js';
import { OutsourcingOrdersService } from './outsourcing-orders.service.js';

@Module({
  imports: [OperationsModule, TemplatesModule],
  controllers: [OutsourcingOrdersController],
  providers: [
    OutsourcingOrdersService,
    OutsourcingOrdersSummaryService,
    OutsourcingOrderPdfService,
  ],
  exports: [OutsourcingOrdersService],
})
export class OutsourcingOrdersModule {}
