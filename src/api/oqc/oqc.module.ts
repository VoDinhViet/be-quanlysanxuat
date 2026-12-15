import { Module } from '@nestjs/common';

import { FilesModule } from '../files/files.module.js';
import { OqcController } from './oqc.controller.js';
import { OqcService } from './oqc.service.js';

@Module({
  imports: [FilesModule],
  controllers: [OqcController],
  providers: [OqcService],
  exports: [OqcService],
})
export class OqcModule {}
