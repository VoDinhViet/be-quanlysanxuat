import { Module } from '@nestjs/common';

import { BusinessPartnersController } from './business-partners.controller.js';
import { BusinessPartnersSummaryService } from './business-partners-summary.service.js';
import { BusinessPartnersService } from './business-partners.service.js';

@Module({
  controllers: [BusinessPartnersController],
  providers: [BusinessPartnersService, BusinessPartnersSummaryService],
  exports: [BusinessPartnersService],
})
export class BusinessPartnersModule {}
