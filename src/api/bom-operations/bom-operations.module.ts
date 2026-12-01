import { Module } from '@nestjs/common';

import { BomsModule } from '../boms/boms.module';
import { BomOperationsController } from './bom-operations.controller';
import { BomOperationsService } from './bom-operations.service';

@Module({
  imports: [BomsModule],
  controllers: [BomOperationsController],
  providers: [BomOperationsService],
})
export class BomOperationsModule {}
