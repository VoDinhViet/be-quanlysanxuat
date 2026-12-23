import {
  HttpStatus,
  Logger,
  RequestMethod,
  StandardSchemaValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import compression from 'compression';
import helmet from 'helmet';
import type { Server } from 'http';
import { FILE_CONTENT_ROUTES } from './api/files/file-content.controller.js';
import { UPLOAD_TICKET_HEADER } from './api/files/upload-ticket.guard.js';
import { AppModule } from './app.module.js';
import type { Env } from './config/env.schema.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.enableShutdownHooks();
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
      ...FILE_CONTENT_ROUTES.map((path) => ({
        method: RequestMethod.GET,
        path,
      })),
    ],
  });
  app.enableVersioning({ type: VersioningType.URI });

  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
    }),
  );

  const port = configService.getOrThrow('PORT', { infer: true });
  await app.listen(port);
  const httpServer: Server = app.getHttpServer();
  httpServer.keepAliveTimeout = 125_000;
  httpServer.headersTimeout = 126_000;
  Logger.log(
    `Application is running on: http://localhost:${port}/api`,
    'Bootstrap',
  );
}

void bootstrap();
