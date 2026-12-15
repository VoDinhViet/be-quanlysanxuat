import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdir, rm, writeFile } from 'fs/promises';
import { dirname, join } from 'path';

import { AllConfigType } from '../../config/config.type.js';
import { StorageProvider } from '../storage-provider.interface.js';

/** Stores bytes on the local filesystem under `upload.dir`, served back by `ServeStaticModule`
 *  at the domain root (see `app.module.ts`). */
@Injectable()
export class LocalDiskStorageProvider implements StorageProvider {
  constructor(
    @Inject(ConfigService)
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  async save(key: string, buffer: Buffer): Promise<void> {
    const destination = join(this.getUploadDir(), key);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, buffer);
  }

  async delete(key: string): Promise<void> {
    const destination = join(this.getUploadDir(), key);
    await rm(destination, { force: true });
  }

  private getUploadDir(): string {
    return this.configService.getOrThrow('upload.dir', { infer: true });
  }
}
