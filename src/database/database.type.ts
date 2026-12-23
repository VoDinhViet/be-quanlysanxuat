import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { relations } from './relations/index.js';

export type Database = PostgresJsDatabase<typeof relations>;

export type DbTransaction = Parameters<
  Parameters<Database['transaction']>[0]
>[0];
