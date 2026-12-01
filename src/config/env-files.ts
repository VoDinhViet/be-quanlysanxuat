import * as dotenv from 'dotenv';

/**
 * Danh sách file env theo thứ tự ưu tiên: file đứng trước thắng, biến đã có sẵn trong môi trường
 * không bị ghi đè. `ConfigModule` và mọi script dùng chung để cùng thấy một giá trị.
 */
export function getEnvFilePaths(): string[] {
  return [`.env.${process.env.NODE_ENV || 'local'}`, '.env.local', '.env'];
}

/** Dành cho script ngoài Nest (drizzle, reset, seed); app dùng `ConfigModule` nên không gọi hàm này. */
export function loadEnvFiles(): void {
  dotenv.config({ path: getEnvFilePaths(), quiet: true });
}
