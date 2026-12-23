import { HttpStatus } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AnyColumn, SQL, SQLWrapper } from 'drizzle-orm';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { AppException } from '../../exceptions/app.exception.js';
import type { DateRange } from './summary.dto.js';

export const TODAY = sql.raw("(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date");

export const asText = (column: SQLWrapper) => sql<string>`${column}::text`;

export const asNumber = (column: SQLWrapper) => sql<number>`${column}::float8`;

export const daysSince = (column: SQLWrapper) =>
  sql<number>`(${TODAY} - ${column})::int`;

export function whereClause(conditions: SQL[]): SQL {
  if (conditions.length === 0) {
    return sql``;
  }

  return sql`WHERE ${sql.join(conditions, sql` AND `)}`;
}

function assertCalendarDate(value: string, field: string): void {
  const date = new Date(`${value}T00:00:00Z`);
  if (
    value < '0001-01-01' ||
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new AppException(
      ErrorCode.V000,
      HttpStatus.UNPROCESSABLE_ENTITY,
      `${field} is not a real calendar date`,
    );
  }
}

export function dateRangeConditions(
  column: SQL | AnyColumn,
  range: DateRange,
): SQL[] {
  if (range.startDate) {
    assertCalendarDate(range.startDate, 'startDate');
  }
  if (range.endDate) {
    assertCalendarDate(range.endDate, 'endDate');
  }
  if (range.startDate && range.endDate && range.endDate < range.startDate) {
    throw new AppException(
      ErrorCode.V000,
      HttpStatus.UNPROCESSABLE_ENTITY,
      'endDate is before startDate',
    );
  }

  const conditions: SQL[] = [];
  if (range.startDate) {
    conditions.push(sql`${column} >= ${range.startDate}::date`);
  }
  if (range.endDate) {
    conditions.push(sql`${column} < ${range.endDate}::date + 1`);
  }

  return conditions;
}

export function dateRangeAndStatusConditions(
  dateColumn: SQL | AnyColumn,
  statusColumn: AnyColumn,
  filters: DateRange & { status?: string },
): SQL[] {
  const conditions = dateRangeConditions(dateColumn, filters);
  if (!filters.status) {
    return conditions;
  }

  return [...conditions, equalsText(statusColumn, filters.status)];
}

export function equalsText(column: AnyColumn | SQL, value: string): SQL {
  return sql`${column}::text = ${value}`;
}
