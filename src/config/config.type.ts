import { AppConfig } from './app-config.type.js';
import { McpConfig } from './mcp-config.type.js';
import { UploadConfig } from './upload-config.type.js';
import { AuthConfig } from '../api/auth/config/auth-config.type.js';
import { DatabaseConfig } from '../database/config/database-config.type.js';
import { RedisConfig } from '../redis/redis-config.type.js';

export type AllConfigType = {
  app: AppConfig;
  auth: AuthConfig;
  database: DatabaseConfig;
  mcp: McpConfig;
  redis: RedisConfig;
  upload: UploadConfig;
};
