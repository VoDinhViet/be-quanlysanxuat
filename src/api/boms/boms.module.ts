import { Module } from '@nestjs/common';

import { FilesModule } from '../files/files.module.js';
import { UnitsModule } from '../units/units.module.js';
import { BomsController } from './boms.controller.js';
import { BomsService } from './boms.service.js';

@Module({
  imports: [FilesModule, UnitsModule],
  controllers: [BomsController],
  providers: [BomsService],
  exports: [BomsService],
})
export class BomsModule {}
