import { z } from 'zod';


const schema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  WEBHOOK_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  WEBHOOK_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  WEBHOOK_BASE_DELAY_MS: z.coerce.number().int().positive().default(1000),
  WEBHOOK_MAX_DELAY_MS: z.coerce.number().int().positive().default(60000),
  // secret used to sign webhooks 
  WEBHOOK_SIGNING_SECRET: z.string().min(16).optional(),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(1000),
  // How many webhooks are sent at the same time
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(5),
  TRACING_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Invalid configuration. ${problems.join('; ')}`);
  }
  return result.data;
}