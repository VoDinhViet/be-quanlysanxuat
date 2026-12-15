import { Module } from '@nestjs/common';

import { FilesModule } from '../files/files.module.js';
import { SupplierReturnsModule } from '../supplier-returns/supplier-returns.module.js';
import { IqcController } from './iqc.controller.js';
import { IqcService } from './iqc.service.js';
import { IqcSummaryService } from './iqc-summary.service.js';

@Module({
  imports: [FilesModule, SupplierReturnsModule],
  controllers: [IqcController],
  providers: [IqcService, IqcSummaryService],
  exports: [IqcService],
})
export class IqcModule {}
