import { Module } from '@nestjs/common';

import { PurchaseLedgerController } from './purchase-ledger.controller.js';
import { PurchaseLedgerService } from './purchase-ledger.service.js';

@Module({
  controllers: [PurchaseLedgerController],
  providers: [PurchaseLedgerService],
})
export class PurchaseLedgerModule {}
