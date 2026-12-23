import { tz } from '@date-fns/tz';
import { addDays, format, startOfDay } from 'date-fns';
import { sql } from 'drizzle-orm';
import type { SQL, SQLWrapper } from 'drizzle-orm';

export const vnZone = tz('Asia/Ho_Chi_Minh');

export function getFileTimestamp(): string {
  return format(new Date(), 'yyyyMMdd-HHmm', { in: vnZone });
}

export function getFileDate(): string {
  return format(new Date(), 'yyyyMMdd', { in: vnZone });
}

export function vnDateOf(moment: Date): Date {
  const vnMoment = vnZone(moment);

  return new Date(
    Date.UTC(vnMoment.getFullYear(), vnMoment.getMonth(), vnMoment.getDate()),
  );
}

export function vnToday(): Date {
  return vnDateOf(new Date());
}

export function startOfVnDay(date: Date): Date {
  return new Date(startOfDay(date, { in: vnZone }));
}

export function exclusiveEndOfDay(endDate: Date): Date {
  return new Date(startOfDay(addDays(endDate, 1, { in: vnZone })));
}

export function vnTimestamp(column: SQLWrapper): SQL {
  return sql`((${column} at time zone 'UTC') at time zone 'Asia/Ho_Chi_Minh')`;
}

export const VN_NOW = sql`(now() at time zone 'Asia/Ho_Chi_Minh')`;
