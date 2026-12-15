import { Module } from '@nestjs/common';

import { FileContentController } from './file-content.controller.js';

// Tách khỏi `FilesModule` để `AppModule` đặt nó cuối cùng: xem `FileContentController`.
@Module({ controllers: [FileContentController] })
export class FileContentModule {}
