import { Pool } from 'pg';

// A pool keeps a few database connections openss

export function createPool(databaseUrl: string): Pool {
  return new Pool({ connectionString: databaseUrl });
}