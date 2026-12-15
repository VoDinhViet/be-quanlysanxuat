import { Module } from '@nestjs/common';

import { TemplatesModule } from '../../templates/templates.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { FilesModule } from '../files/files.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { InventoryIssuesController } from './inventory-issues.controller.js';
import { InventoryIssuesService } from './inventory-issues.service.js';

@Module({
  imports: [AuthModule, InventoryModule, FilesModule, TemplatesModule],
  controllers: [InventoryIssuesController],
  providers: [InventoryIssuesService],
})
export class InventoryIssuesModule {}
