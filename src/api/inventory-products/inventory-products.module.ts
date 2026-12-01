import { Module } from '@nestjs/common';

import { InventoryProductsController } from './inventory-products.controller';
import { InventoryProductsService } from './inventory-products.service';

@Module({
  controllers: [InventoryProductsController],
  providers: [InventoryProductsService],
})
export class InventoryProductsModule {}
