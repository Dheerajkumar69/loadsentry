import pino, { type Logger } from 'pino';

let rootLogger: Logger | null = null;

export function initLogger(level: string = 'info', workerId?: string): Logger {
  rootLogger = pino({
    level,
    base: workerId ? { workerId } : null,
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level(label) {
        return { level: label };
      },
    },
  });
  return rootLogger;
}

export function getLogger(): Logger {
  if (!rootLogger) {
    rootLogger = pino({
      level: process.env['LOG_LEVEL'] ?? 'info',
      timestamp: pino.stdTimeFunctions.isoTime,
    });
  }
  return rootLogger;
}

export type { Logger };
