import { Module } from '@nestjs/common';

import { BomsModule } from '../boms/boms.module';
import { RoutingsController } from './routings.controller';
import { RoutingsService } from './routings.service';

@Module({
  imports: [BomsModule],
  controllers: [RoutingsController],
  providers: [RoutingsService],
})
export class RoutingsModule {}
