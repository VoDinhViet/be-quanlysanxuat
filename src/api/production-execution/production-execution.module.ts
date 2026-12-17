import { Module } from '@nestjs/common';

import { FilesModule } from '../files/files.module.js';
import { OperationsModule } from '../operations/operations.module.js';
import { ProductionJobsModule } from '../production-jobs/production-jobs.module.js';
import { ProductionExecutionCloseService } from './production-execution.close.service.js';
import { ProductionExecutionController } from './production-execution.controller.js';
import { ProductionExecutionService } from './production-execution.service.js';

@Module({
  imports: [FilesModule, OperationsModule, ProductionJobsModule],
  controllers: [ProductionExecutionController],
  providers: [ProductionExecutionService, ProductionExecutionCloseService],
  exports: [ProductionExecutionService],
})
export class ProductionExecutionModule {}
