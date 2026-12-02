import { Module } from '@nestjs/common';

import { BomsModule } from '../boms/boms.module';
import { BomSuppliesController } from './bom-supplies.controller';
import { BomSuppliesService } from './bom-supplies.service';

@Module({
  imports: [BomsModule],
  controllers: [BomSuppliesController],
  providers: [BomSuppliesService],
})
export class BomSuppliesModule {}
