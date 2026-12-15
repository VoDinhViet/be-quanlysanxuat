import { Module } from '@nestjs/common';

import { BomsModule } from '../boms/boms.module.js';
import { RoutingsController } from './routings.controller.js';
import { RoutingsService } from './routings.service.js';

@Module({
  imports: [BomsModule],
  controllers: [RoutingsController],
  providers: [RoutingsService],
})
export class RoutingsModule {}
