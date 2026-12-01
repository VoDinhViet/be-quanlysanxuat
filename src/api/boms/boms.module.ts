import { Module } from '@nestjs/common';

import { FilesModule } from '../files/files.module';
import { UnitsModule } from '../units/units.module';
import { BomsController } from './boms.controller';
import { BomsService } from './boms.service';

@Module({
  imports: [FilesModule, UnitsModule],
  controllers: [BomsController],
  providers: [BomsService],
  exports: [BomsService],
})
export class BomsModule {}
