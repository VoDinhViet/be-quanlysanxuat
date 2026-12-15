import { Module } from '@nestjs/common';

import { FilesModule } from '../files/files.module.js';
import { PaymentRequestsController } from './payment-requests.controller.js';
import { PaymentRequestsService } from './payment-requests.service.js';
import { PaymentRequestsSummaryService } from './payment-requests-summary.service.js';

@Module({
  imports: [FilesModule],
  controllers: [PaymentRequestsController],
  providers: [PaymentRequestsService, PaymentRequestsSummaryService],
  exports: [PaymentRequestsService],
})
export class PaymentRequestsModule {}
