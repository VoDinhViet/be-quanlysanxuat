import { Module } from '@nestjs/common';

import { ItemUnitsController } from './item-units.controller';
import { ItemUnitsService } from './item-units.service';

@Module({
  controllers: [ItemUnitsController],
  providers: [ItemUnitsService],
})
export class ItemUnitsModule {}
