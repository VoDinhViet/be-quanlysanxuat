import { Module } from '@nestjs/common';

import { FilesModule } from '../files/files.module.js';
import { PurchaseNotesModule } from '../purchase-notes/purchase-notes.module.js';
import { PurchaseOrdersModule } from '../purchase-orders/purchase-orders.module.js';
import { PurchaseQuotationsController } from './purchase-quotations.controller.js';
import { PurchaseQuotationsService } from './purchase-quotations.service.js';
import { PurchaseQuotationsSummaryService } from './purchase-quotations-summary.service.js';

@Module({
  imports: [FilesModule, PurchaseOrdersModule, PurchaseNotesModule],
  controllers: [PurchaseQuotationsController],
  providers: [PurchaseQuotationsService, PurchaseQuotationsSummaryService],
  exports: [PurchaseQuotationsService],
})
export class PurchaseQuotationsModule {}
