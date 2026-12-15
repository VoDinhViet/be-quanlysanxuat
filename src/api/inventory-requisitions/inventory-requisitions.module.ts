import { Module } from '@nestjs/common';

import { TemplatesModule } from '../../templates/templates.module.js';
import { InventoryRequisitionPdfService } from './inventory-requisition-pdf.service.js';
import { InventoryRequisitionLinesService } from './inventory-requisition-lines.service.js';
import { InventoryRequisitionsController } from './inventory-requisitions.controller.js';
import { InventoryRequisitionsService } from './inventory-requisitions.service.js';

@Module({
  imports: [TemplatesModule],
  controllers: [InventoryRequisitionsController],
  providers: [
    InventoryRequisitionsService,
    InventoryRequisitionLinesService,
    InventoryRequisitionPdfService,
  ],
})
export class InventoryRequisitionsModule {}
