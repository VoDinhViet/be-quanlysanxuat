import { Module } from '@nestjs/common';

import { FileContentController } from './file-content.controller.js';

@Module({ controllers: [FileContentController] })
export class FileContentModule {}
