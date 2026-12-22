import { Module } from '@nestjs/common';

import { TemplatesModule } from '../../templates/templates.module.js';
import { FilesModule } from '../files/files.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PaymentRequestsModule } from '../payment-requests/payment-requests.module.js';
import { SupplierReturnPdfService } from './supplier-return-pdf.service.js';
import { SupplierReturnsController } from './supplier-returns.controller.js';
import { SupplierReturnsService } from './supplier-returns.service.js';
import { SupplierReturnsSummaryService } from './supplier-returns-summary.service.js';

@Module({
  imports: [
    InventoryModule,
    FilesModule,
    PaymentRequestsModule,
    TemplatesModule,
  ],
  controllers: [SupplierReturnsController],
  providers: [
    SupplierReturnsService,
    SupplierReturnsSummaryService,
    SupplierReturnPdfService,
  ],
  exports: [SupplierReturnsService],
})
export class SupplierReturnsModule {}
