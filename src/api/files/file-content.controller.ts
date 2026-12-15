import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { serveFile, StorageDisk } from '@nestjs/storage';
import type { Request, Response } from 'express';

import { Public } from '../../decorators/public.decorator.js';

/** Khoá lưu do `buildStorageKey` sinh ra: `YYYY/MM/DD/<uuid>.<ext>`. */
const FILE_KEY_PATTERN =
  /^\d{4}\/\d{2}\/\d{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]+$/;

/** Cache-Control cho file đã lưu: khoá chứa uuid ngẫu nhiên nên nội dung không bao giờ đổi. */
const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

/**
 * Phục vụ byte file ở gốc domain, URL chính là khoá lưu (`/2026/07/20/<uuid>.png`): công khai, không
 * ký, link vĩnh viễn — `<img src>` và PDF nhúng không mang được JWT.
 *
 * Rules:
 * - Loại bỏ `api` ra khỏi tiền tố (`main.ts` exclude đúng đường dẫn này).
 * - Đường dẫn 4 đoạn trùng hình dạng với route như `/api/items/:id/bom`, nên module chứa controller
 *   này phải đứng cuối `imports` của `AppModule` để Express khớp route nghiệp vụ trước.
 * - Khoá không đúng mẫu trả 404 ngay, không chạm đĩa: `/.nest-storage/...` (metadata của disk) và
 *   mọi đường dẫn lạ không bao giờ tới được `serveFile`.
 */
@ApiExcludeController()
@Controller()
export class FileContentController {
  constructor(private readonly disk: StorageDisk) {}

  @Public()
  @Get(':year/:month/:day/:fileName')
  serve(
    @Param('year') year: string,
    @Param('month') month: string,
    @Param('day') day: string,
    @Param('fileName') fileName: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const key = `${year}/${month}/${day}/${fileName}`;
    if (!FILE_KEY_PATTERN.test(key)) {
      throw new NotFoundException();
    }

    return serveFile(this.disk, key, {
      req,
      res,
      // Ảnh và PDF mở thẳng trong trình duyệt; loại khác (docx, svg...) `serveFile` tự ép tải về.
      disposition: 'inline',
      cacheControl: IMMUTABLE_CACHE_CONTROL,
    });
  }
}
