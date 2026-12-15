import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';

import { StorageDriver } from '../config/upload-config.type.js';
import uploadConfig from '../config/upload.config.js';
import { AllConfigType } from '../config/config.type.js';
import { LocalDiskStorageProvider } from './providers/local-disk.storage-provider.js';
import { STORAGE_PROVIDER } from './storage.constants.js';
import type { StorageProvider } from './storage-provider.interface.js';

@Global()
@Module({
  imports: [ConfigModule.forFeature(uploadConfig)],
  providers: [
    LocalDiskStorageProvider,
    {
      provide: STORAGE_PROVIDER,
      inject: [ConfigService, LocalDiskStorageProvider],
      useFactory: (
        configService: ConfigService<AllConfigType>,
        localDiskProvider: LocalDiskStorageProvider,
      ): StorageProvider => {
        const driver = configService.getOrThrow('upload.driver', {
          infer: true,
        });

        switch (driver) {
          case StorageDriver.LOCAL:
          default:
            return localDiskProvider;
        }
      },
    },
  ],
  exports: [STORAGE_PROVIDER],
})
export class StorageModule {}
