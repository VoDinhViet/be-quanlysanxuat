import { Controller, Get, NotFoundException, Req, Res } from '@nestjs/common';
import { serveFile, StorageDisk } from '@nestjs/storage';
import type { Request, Response } from 'express';

import { Public } from '../../decorators/public.decorator.js';

const FILE_KEY_PATTERN =
  /^\d{4}\/\d{2}\/\d{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]+$/;

const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

const FIRST_FILE_YEAR = 2024;
const LAST_FILE_YEAR = 2099;

export const FILE_CONTENT_ROUTES = Array.from(
  { length: LAST_FILE_YEAR - FIRST_FILE_YEAR + 1 },
  (_, offset) => `${FIRST_FILE_YEAR + offset}/:month/:day/:fileName`,
);

@Controller()
export class FileContentController {
  constructor(private readonly disk: StorageDisk) {}

  @Public()
  @Get(FILE_CONTENT_ROUTES)
  serve(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const key = req.path.slice(1);
    if (!FILE_KEY_PATTERN.test(key)) {
      throw new NotFoundException();
    }

    return serveFile(this.disk, key, {
      req,
      res,
      disposition: 'inline',
      cacheControl: IMMUTABLE_CACHE_CONTROL,
    });
  }
}
