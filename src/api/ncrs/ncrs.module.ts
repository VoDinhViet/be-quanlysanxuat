import { Module } from '@nestjs/common';

import { FilesModule } from '../files/files.module.js';
import { ProductionJobsModule } from '../production-jobs/production-jobs.module.js';
import { NcrsController } from './ncrs.controller.js';
import { NcrsService } from './ncrs.service.js';

@Module({
  imports: [FilesModule, ProductionJobsModule],
  controllers: [NcrsController],
  providers: [NcrsService],
})
export class NcrsModule {}
