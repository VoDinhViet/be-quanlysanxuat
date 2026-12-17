import { Module } from '@nestjs/common';

import { BomsModule } from '../boms/boms.module.js';
import { ProductOperationsController } from './product-operations.controller.js';
import { ProductOperationsService } from './product-operations.service.js';

@Module({
  imports: [BomsModule],
  controllers: [ProductOperationsController],
  providers: [ProductOperationsService],
})
export class ProductOperationsModule {}
