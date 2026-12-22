import { Module } from '@nestjs/common';

import { TemplatesModule } from '../../templates/templates.module.js';
import { FilesModule } from '../files/files.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { IqcModule } from '../iqc/iqc.module.js';
import { PaymentRequestsModule } from '../payment-requests/payment-requests.module.js';
import { PurchaseNotesModule } from '../purchase-notes/purchase-notes.module.js';
import { FinishedGoodsReceiptsController } from './finished-goods-receipts.controller.js';
import { InventoryReceiptsController } from './inventory-receipts.controller.js';
import { InventoryReceiptCorrectionsService } from './inventory-receipt-corrections.service.js';
import { InventoryReceiptsSummaryService } from './inventory-receipts-summary.service.js';
import { InventoryReceiptsService } from './inventory-receipts.service.js';

@Module({
  imports: [
    FilesModule,
    InventoryModule,
    IqcModule,
    PaymentRequestsModule,
    PurchaseNotesModule,
    TemplatesModule,
  ],
  controllers: [InventoryReceiptsController, FinishedGoodsReceiptsController],
  providers: [
    InventoryReceiptCorrectionsService,
    InventoryReceiptsService,
    InventoryReceiptsSummaryService,
  ],
})
export class InventoryReceiptsModule {}
