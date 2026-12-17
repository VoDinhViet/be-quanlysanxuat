import { Module } from '@nestjs/common';

import { TemplatesModule } from '../../templates/templates.module.js';
import { PurchaseNotesModule } from '../purchase-notes/purchase-notes.module.js';
import { PurchaseRequestsArchiveService } from './purchase-requests.archive.service.js';
import { PurchaseRequestsController } from './purchase-requests.controller.js';
import { PurchaseRequestsService } from './purchase-requests.service.js';
import { PurchaseRequestsSummaryService } from './purchase-requests-summary.service.js';

@Module({
  imports: [PurchaseNotesModule, TemplatesModule],
  controllers: [PurchaseRequestsController],
  providers: [
    PurchaseRequestsService,
    PurchaseRequestsArchiveService,
    PurchaseRequestsSummaryService,
  ],
  exports: [PurchaseRequestsService],
})
export class PurchaseRequestsModule {}
