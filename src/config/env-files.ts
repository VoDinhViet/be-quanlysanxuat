import * as dotenv from 'dotenv';

export function getEnvFilePaths(): string[] {
  return [`.env.${process.env.NODE_ENV || 'local'}`, '.env.local', '.env'];
}

export function loadEnvFiles(): void {
  dotenv.config({ path: getEnvFilePaths(), quiet: true });
}
