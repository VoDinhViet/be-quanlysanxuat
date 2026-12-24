import { Module } from '@nestjs/common';

import { TemplatesModule } from '../../templates/templates.module.js';
import { FilesModule } from '../files/files.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { IqcModule } from '../iqc/iqc.module.js';
import { PaymentRequestsModule } from '../payment-requests/payment-requests.module.js';
import { PurchaseNotesModule } from '../purchase-notes/purchase-notes.module.js';
import { PurchaseOrdersModule } from '../purchase-orders/purchase-orders.module.js';
import { FinishedGoodsReceiptsController } from './finished-goods-receipts.controller.js';
import { InventoryReceiptsController } from './inventory-receipts.controller.js';
import { InventoryReceiptCorrectionsService } from './inventory-receipt-corrections.service.js';
import { InventoryReceiptsSummaryService } from './inventory-receipts-summary.service.js';
import { InventoryReceiptsService } from './inventory-receipts.service.js';
import { ReceivablePurchaseOrdersService } from './receivable-purchase-orders.service.js';

@Module({
  imports: [
    FilesModule,
    InventoryModule,
    IqcModule,
    PaymentRequestsModule,
    PurchaseNotesModule,
    PurchaseOrdersModule,
    TemplatesModule,
  ],
  controllers: [InventoryReceiptsController, FinishedGoodsReceiptsController],
  providers: [
    InventoryReceiptCorrectionsService,
    InventoryReceiptsService,
    InventoryReceiptsSummaryService,
    ReceivablePurchaseOrdersService,
  ],
})
export class InventoryReceiptsModule {}
