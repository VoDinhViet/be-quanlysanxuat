import { Module } from '@nestjs/common';

import { ClientsController } from './clients.controller';
import { ClientsSummaryService } from './clients-summary.service';
import { ClientsService } from './clients.service';

@Module({
  controllers: [ClientsController],
  providers: [ClientsService, ClientsSummaryService],
  exports: [ClientsService],
})
export class ClientsModule {}
