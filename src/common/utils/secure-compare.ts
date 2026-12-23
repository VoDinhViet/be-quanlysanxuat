import { createHash, timingSafeEqual } from 'crypto';

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

export function secureCompare(provided: string, expected: string): boolean {
  return timingSafeEqual(digest(provided), digest(expected));
}
