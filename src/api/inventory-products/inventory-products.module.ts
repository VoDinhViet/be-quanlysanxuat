import { Module } from '@nestjs/common';

import { InventoryProductsController } from './inventory-products.controller.js';
import { InventoryProductsService } from './inventory-products.service.js';

@Module({
  controllers: [InventoryProductsController],
  providers: [InventoryProductsService],
})
export class InventoryProductsModule {}
