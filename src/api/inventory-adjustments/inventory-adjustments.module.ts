import { Module } from '@nestjs/common';

import { InventoryModule } from '../inventory/inventory.module.js';
import { InventoryAdjustmentsController } from './inventory-adjustments.controller.js';
import { InventoryAdjustmentsService } from './inventory-adjustments.service.js';

@Module({
  imports: [InventoryModule],
  controllers: [InventoryAdjustmentsController],
  providers: [InventoryAdjustmentsService],
  exports: [InventoryAdjustmentsService],
})
export class InventoryAdjustmentsModule {}
