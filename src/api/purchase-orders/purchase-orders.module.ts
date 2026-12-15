import { Module } from '@nestjs/common';

import { TemplatesModule } from '../../templates/templates.module.js';
import { PaymentRequestsModule } from '../payment-requests/payment-requests.module.js';
import { PurchaseNotesModule } from '../purchase-notes/purchase-notes.module.js';
import { PurchaseOrderPdfService } from './purchase-order-pdf.service.js';
import { PurchaseOrdersController } from './purchase-orders.controller.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';
import { PurchaseOrdersSummaryService } from './purchase-orders-summary.service.js';

@Module({
  imports: [PaymentRequestsModule, PurchaseNotesModule, TemplatesModule],
  controllers: [PurchaseOrdersController],
  providers: [
    PurchaseOrdersService,
    PurchaseOrdersSummaryService,
    PurchaseOrderPdfService,
  ],
  exports: [PurchaseOrdersService],
})
export class PurchaseOrdersModule {}
