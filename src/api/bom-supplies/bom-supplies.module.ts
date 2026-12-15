import { Module } from '@nestjs/common';

import { BomsModule } from '../boms/boms.module.js';
import { BomSuppliesController } from './bom-supplies.controller.js';
import { BomSuppliesService } from './bom-supplies.service.js';

@Module({
  imports: [BomsModule],
  controllers: [BomSuppliesController],
  providers: [BomSuppliesService],
})
export class BomSuppliesModule {}
