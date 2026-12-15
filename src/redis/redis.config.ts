import { registerAs } from '@nestjs/config';
import { IsString } from 'class-validator';
import { RedisConfig } from './redis-config.type.js';
import validateConfig from '../utils/validate-config.js';

class EnvironmentVariablesValidator {
  @IsString()
  REDIS_URL!: string;
}

export default registerAs<RedisConfig>('redis', () => {
  validateConfig(process.env, EnvironmentVariablesValidator);

  return {
    url: process.env.REDIS_URL as string,
  };
});
