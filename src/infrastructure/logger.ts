import pino, { Logger } from 'pino';

export type { Logger };

export function createLogger(level: string): Logger {
  return pino({
    level,
    redact: {
      paths: ['observacion', 'note', '*.observacion', '*.note', 'body', 'headers.authorization'],
      remove: true,
    },
  });
}