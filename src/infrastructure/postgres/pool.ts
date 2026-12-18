import { Pool } from 'pg';
import { Logger } from '../logger';

// A pool keeps a few database connections open
export function createPool(databaseUrl: string, logger?: Logger): Pool {
  const pool = new Pool({ connectionString: databaseUrl });

  
  pool.on('error', (error) => {
    logger?.error({ err: error }, 'idle database connection failed');
  });

  return pool;
}
