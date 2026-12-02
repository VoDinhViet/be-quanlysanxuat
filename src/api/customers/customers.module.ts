import { Module } from '@nestjs/common';

import { CustomersController } from './customers.controller';
import { CustomersSummaryService } from './customers-summary.service';
import { CustomersService } from './customers.service';

@Module({
  controllers: [CustomersController],
  providers: [CustomersService, CustomersSummaryService],
  exports: [CustomersService],
})
export class CustomersModule {}
