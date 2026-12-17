import {
  HttpStatus,
  Logger,
  RequestMethod,
  StandardSchemaValidationPipe,
  UnprocessableEntityException,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationError } from 'class-validator';
import compression from 'compression';
import helmet from 'helmet';
import type { Server } from 'http';
import { FILE_CONTENT_ROUTES } from './api/files/file-content.controller.js';
import { UPLOAD_TICKET_HEADER } from './api/files/upload-ticket.guard.js';
import { AppModule } from './app.module.js';
import { Environment } from './constants/app.constant.js';
import type { Env } from './config/env.schema.js';
import { setupSwagger } from './utils/swagger.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // `docker stop` gửi SIGTERM vào `node dist/src/main.js`; không bật thì `onModuleDestroy`
  // (đóng Chromium, worker BullMQ, kết nối DB/Redis) không chạy.
  app.enableShutdownHooks();
  // Mặc định 100kb của Express không đủ cho nhập tồn kho 1000 dòng (`POST /inventory-supplies/import`).
  app.useBodyParser('json', { limit: '1mb' });

  app.set('trust proxy', 1);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(compression());

  const configService = app.get(ConfigService<Env, true>);
  app.enableCors({
    origin: configService.getOrThrow('APP_CORS_ORIGIN', { infer: true }),
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    allowedHeaders: [
      'Content-Type',
      'Accept',
      'Authorization',
      UPLOAD_TICKET_HEADER,
    ],
    credentials: true,
  });

  app.setGlobalPrefix('api', {
    exclude: [
      { method: RequestMethod.GET, path: '/' },
      { method: RequestMethod.GET, path: 'health' },
      // `FileContentController`: URL file chính là khoá lưu, không có tiền tố `api`.
      ...FILE_CONTENT_ROUTES.map((path) => ({
        method: RequestMethod.GET,
        path,
      })),
    ],
  });
  app.enableVersioning({ type: VersioningType.URI });

  // Hai pipe chạy chung trong lúc chuyển dần: `ValidationPipe` lo DTO class-validator còn lại, pipe
  // schema chỉ chạm tham số khai `{ schema }`. Gỡ `ValidationPipe` khi domain cuối chuyển xong.
  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
    }),
    new ValidationPipe({
      transform: true,
      whitelist: true,
      errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
      exceptionFactory: (errors: ValidationError[]) =>
        new UnprocessableEntityException(errors),
    }),
  );

  if (
    configService.getOrThrow('NODE_ENV', { infer: true }) !==
    Environment.PRODUCTION
  ) {
    setupSwagger(app);
  }

  const port = configService.getOrThrow('PORT', { infer: true });
  await app.listen(port);
  // Caddy giữ kết nối upstream rảnh tới 2 phút (mặc định `keepalive_idle_conns_timeout`), còn Node
  // đóng sau 5 giây: request đầu tiên trên kết nối vừa bị đóng ra 502. `headersTimeout` phải lớn hơn.
  const httpServer: Server = app.getHttpServer();
  httpServer.keepAliveTimeout = 125_000;
  httpServer.headersTimeout = 126_000;
  Logger.log(
    `Application is running on: http://localhost:${port}/api`,
    'Bootstrap',
  );
}

void bootstrap();
