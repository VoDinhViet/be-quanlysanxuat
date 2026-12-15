import { Module } from '@nestjs/common';

import { SupplierGroupsController } from './supplier-groups.controller.js';
import { SupplierGroupsService } from './supplier-groups.service.js';

@Module({
  controllers: [SupplierGroupsController],
  providers: [SupplierGroupsService],
  exports: [SupplierGroupsService],
})
export class SupplierGroupsModule {}
