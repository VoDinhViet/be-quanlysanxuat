import { Module } from '@nestjs/common';

import { TemplatesModule } from '../../templates/templates.module.js';
import { IqcModule } from '../iqc/iqc.module.js';
import { OutsourcingReceiptPdfService } from './outsourcing-receipt-pdf.service.js';
import { OutsourcingReceiptsController } from './outsourcing-receipts.controller.js';
import { OutsourcingReceiptsService } from './outsourcing-receipts.service.js';

@Module({
  imports: [IqcModule, TemplatesModule],
  controllers: [OutsourcingReceiptsController],
  providers: [OutsourcingReceiptsService, OutsourcingReceiptPdfService],
  exports: [OutsourcingReceiptsService],
})
export class OutsourcingReceiptsModule {}
