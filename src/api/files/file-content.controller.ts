import { Controller, Get, NotFoundException, Req, Res } from '@nestjs/common';
import { serveFile, StorageDisk } from '@nestjs/storage';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { Public } from '../../decorators/public.decorator.js';

/** Khoá lưu do `buildStorageKey` sinh ra: `YYYY/MM/DD/<uuid>.<ext>`. */
const FILE_KEY_PATTERN =
  /^\d{4}\/\d{2}\/\d{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]+$/;

/** Cache-Control cho file đã lưu: khoá chứa uuid ngẫu nhiên nên nội dung không bao giờ đổi. */
const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

const FIRST_FILE_YEAR = 2024;
const LAST_FILE_YEAR = 2099;

/**
 * Route theo từng năm cụ thể (`2026/:month/:day/:fileName`), không dùng `:year`. Nest so mẫu loại
 * trừ tiền tố `api` với đường dẫn *khai báo* của mọi route, và `:id` ở đó chỉ là chữ: mẫu
 * `:year/:month/:day/:fileName` sẽ khớp cả `production-execution/jobs/:id/operations` và làm các
 * route GET 4 đoạn mất tiền tố `api`. Năm cố định thì không route nghiệp vụ nào khớp.
 *
 * Phải mở rộng `LAST_FILE_YEAR` trước năm 2100.
 */
export const FILE_CONTENT_ROUTES = Array.from(
  { length: LAST_FILE_YEAR - FIRST_FILE_YEAR + 1 },
  (_, offset) => `${FIRST_FILE_YEAR + offset}/:month/:day/:fileName`,
);

/**
 * Phục vụ byte file ở gốc domain, URL chính là khoá lưu (`/2026/07/20/<uuid>.png`): công khai, không
 * ký, link vĩnh viễn — `<img src>` và PDF nhúng không mang được JWT.
 *
 * Rules:
 * - Không có tiền tố `api`: `main.ts` loại đúng `FILE_CONTENT_ROUTES` khỏi tiền tố.
 * - Khoá không đúng mẫu trả 404 ngay, không chạm đĩa: `/.nest-storage/...` (metadata của disk) và
 *   mọi đường dẫn lạ không bao giờ tới được `serveFile`.
 */
@ApiExcludeController()
@Controller()
export class FileContentController {
  constructor(private readonly disk: StorageDisk) {}

  @Public()
  @Get(FILE_CONTENT_ROUTES)
  serve(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    // `req.path` còn nguyên dạng mã hoá phần trăm; mẫu khoá không chấp nhận `%` nên `..%2f` bị chặn.
    const key = req.path.slice(1);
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
