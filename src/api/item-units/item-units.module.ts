import { Module } from '@nestjs/common';

import { ItemUnitsController } from './item-units.controller.js';
import { ItemUnitsService } from './item-units.service.js';

@Module({
  controllers: [ItemUnitsController],
  providers: [ItemUnitsService],
})
export class ItemUnitsModule {}
