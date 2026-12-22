import { Module } from '@nestjs/common';

import { TemplatesModule } from '../../templates/templates.module.js';
import { FilesModule } from '../files/files.module.js';
import { PaymentRequestItemsService } from './payment-request-items.service.js';
import { PaymentRequestPdfService } from './payment-request-pdf.service.js';
import { PaymentRequestsController } from './payment-requests.controller.js';
import { PaymentRequestsService } from './payment-requests.service.js';
import { PaymentRequestsSummaryService } from './payment-requests-summary.service.js';

@Module({
  imports: [FilesModule, TemplatesModule],
  controllers: [PaymentRequestsController],
  providers: [
    PaymentRequestItemsService,
    PaymentRequestsService,
    PaymentRequestsSummaryService,
    PaymentRequestPdfService,
  ],
  exports: [PaymentRequestsService, PaymentRequestItemsService],
})
export class PaymentRequestsModule {}
