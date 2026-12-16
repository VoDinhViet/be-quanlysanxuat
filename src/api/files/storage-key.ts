import { randomUUID } from 'crypto';

/** `YYYY/MM/DD/<uuid>.<ext>`: thư mục theo ngày giữ mỗi thư mục nhỏ và backup theo ngày được. */
export function buildStorageKey(extension: string): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');

  return `${year}/${month}/${day}/${randomUUID()}.${extension}`;
}
