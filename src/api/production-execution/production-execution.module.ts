import { Module } from '@nestjs/common';

import { FilesModule } from '../files/files.module';
import { OperationsModule } from '../operations/operations.module';
import { ProductionJobsModule } from '../production-jobs/production-jobs.module';
import { ProductionExecutionController } from './production-execution.controller';
import { ProductionExecutionService } from './production-execution.service';

@Module({
  imports: [FilesModule, OperationsModule, ProductionJobsModule],
  controllers: [ProductionExecutionController],
  providers: [ProductionExecutionService],
  exports: [ProductionExecutionService],
})
export class ProductionExecutionModule {}
