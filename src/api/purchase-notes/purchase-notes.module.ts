import { Module } from '@nestjs/common';

import { PurchaseNotesService } from './purchase-notes.service.js';

@Module({
  providers: [PurchaseNotesService],
  exports: [PurchaseNotesService],
})
export class PurchaseNotesModule {}
