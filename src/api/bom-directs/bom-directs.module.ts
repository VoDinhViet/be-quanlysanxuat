import { Module } from '@nestjs/common';

import { BomsModule } from '../boms/boms.module';
import { BomDirectsController } from './bom-directs.controller';
import { BomDirectsService } from './bom-directs.service';

@Module({
  imports: [BomsModule],
  controllers: [BomDirectsController],
  providers: [BomDirectsService],
})
export class BomDirectsModule {}
