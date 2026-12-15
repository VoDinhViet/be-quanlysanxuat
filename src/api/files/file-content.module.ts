import { Module } from '@nestjs/common';

import { FileContentController } from './file-content.controller.js';

// Tách khỏi `FilesModule`: route công khai ở gốc domain, không tiền tố `api`. Xem `FileContentController`.
@Module({ controllers: [FileContentController] })
export class FileContentModule {}
