import { type AnyColumn, sql, type SQL } from 'drizzle-orm';

export function unaccentILike(column: AnyColumn, keyword: string): SQL {
  return sql`unaccent(${column}) ILIKE unaccent(${keyword})`;
}

export function containsPattern(keyword: string): string {
  return `%${keyword.replace(/[\\%_]/g, '\\$&')}%`;
}
