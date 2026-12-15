import { Module } from '@nestjs/common';

import { InventoryController } from './inventory.controller.js';
import { InventoryPostingService } from './inventory-posting.service.js';
import { InventorySummaryService } from './inventory-summary.service.js';
import { InventoryService } from './inventory.service.js';

@Module({
  controllers: [InventoryController],
  providers: [
    InventoryService,
    InventoryPostingService,
    InventorySummaryService,
  ],
  exports: [InventoryService, InventoryPostingService],
})
export class InventoryModule {}
