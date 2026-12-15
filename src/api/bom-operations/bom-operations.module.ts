import { Module } from '@nestjs/common';

import { BomsModule } from '../boms/boms.module.js';
import { BomOperationsController } from './bom-operations.controller.js';
import { BomOperationsService } from './bom-operations.service.js';

@Module({
  imports: [BomsModule],
  controllers: [BomOperationsController],
  providers: [BomOperationsService],
})
export class BomOperationsModule {}
