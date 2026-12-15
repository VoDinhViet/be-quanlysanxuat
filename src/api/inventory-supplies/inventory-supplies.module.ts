import { Module } from '@nestjs/common';

import { InventoryAdjustmentsModule } from '../inventory-adjustments/inventory-adjustments.module.js';
import { InventorySupplyImportService } from './inventory-supply-import.service.js';
import { InventorySuppliesController } from './inventory-supplies.controller.js';
import { InventorySuppliesService } from './inventory-supplies.service.js';

@Module({
  imports: [InventoryAdjustmentsModule],
  controllers: [InventorySuppliesController],
  providers: [InventorySuppliesService, InventorySupplyImportService],
})
export class InventorySuppliesModule {}
