import { Module } from '@nestjs/common';

import { CustomerGroupsController } from './customer-groups.controller.js';
import { CustomerGroupsService } from './customer-groups.service.js';

@Module({
  controllers: [CustomerGroupsController],
  providers: [CustomerGroupsService],
  exports: [CustomerGroupsService],
})
export class CustomerGroupsModule {}
