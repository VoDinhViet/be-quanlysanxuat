import { Module } from '@nestjs/common';

import { InventoryAdjustmentsModule } from '../inventory-adjustments/inventory-adjustments.module';
import { InventorySupplyImportService } from './inventory-supply-import.service';
import { InventorySuppliesController } from './inventory-supplies.controller';
import { InventorySuppliesService } from './inventory-supplies.service';

@Module({
  imports: [InventoryAdjustmentsModule],
  controllers: [InventorySuppliesController],
  providers: [InventorySuppliesService, InventorySupplyImportService],
})
export class InventorySuppliesModule {}
