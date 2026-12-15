import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { OperationAccessService } from './operation-access.service.js';
import { OperationsController } from './operations.controller.js';
import { OperationsService } from './operations.service.js';

@Module({
  imports: [AuthModule],
  controllers: [OperationsController],
  providers: [OperationsService, OperationAccessService],
  exports: [OperationsService, OperationAccessService],
})
export class OperationsModule {}
