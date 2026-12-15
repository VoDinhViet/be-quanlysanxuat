import { Module } from '@nestjs/common';

import { CustomersController } from './customers.controller.js';
import { CustomersSummaryService } from './customers-summary.service.js';
import { CustomersService } from './customers.service.js';

@Module({
  controllers: [CustomersController],
  providers: [CustomersService, CustomersSummaryService],
  exports: [CustomersService],
})
export class CustomersModule {}
