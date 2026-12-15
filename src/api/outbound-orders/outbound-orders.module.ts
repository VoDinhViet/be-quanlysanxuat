import { Module } from '@nestjs/common';

import { TemplatesModule } from '../../templates/templates.module.js';
import { OutboundOrdersController } from './outbound-orders.controller.js';
import { OutboundOrderPdfService } from './outbound-order-pdf.service.js';
import { OutboundOrdersSummaryService } from './outbound-orders-summary.service.js';
import { OutboundOrdersService } from './outbound-orders.service.js';

@Module({
  imports: [TemplatesModule],
  controllers: [OutboundOrdersController],
  providers: [
    OutboundOrdersService,
    OutboundOrdersSummaryService,
    OutboundOrderPdfService,
  ],
  exports: [OutboundOrdersService],
})
export class OutboundOrdersModule {}
