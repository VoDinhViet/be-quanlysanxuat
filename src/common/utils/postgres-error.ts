import postgres from 'postgres';

export function extractPostgresError(
  error: unknown,
): postgres.PostgresError | undefined {
  if (error instanceof postgres.PostgresError) {
    return error;
  }
  if (error instanceof Error && error.cause instanceof postgres.PostgresError) {
    return error.cause;
  }
  return undefined;
}
