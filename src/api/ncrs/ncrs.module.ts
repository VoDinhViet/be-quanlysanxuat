import { Module } from '@nestjs/common';

import { ProductionJobsModule } from '../production-jobs/production-jobs.module.js';
import { NcrsController } from './ncrs.controller.js';
import { NcrsService } from './ncrs.service.js';

@Module({
  imports: [ProductionJobsModule],
  controllers: [NcrsController],
  providers: [NcrsService],
})
export class NcrsModule {}
