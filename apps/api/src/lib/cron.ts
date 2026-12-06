const MACROS: Record<string, string> = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@weekly': '0 0 * * 0',
  '@monthly': '0 0 1 * *',
};

function parseField(field: string, min: number, max: number): Set<number> {
  const result = new Set<number>();
  const parts = field.split(',');

  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) throw new Error(`Empty cron field part in "${field}"`);

    const [rangePart, stepPart] = part.split('/');
    const step = stepPart !== undefined ? parseInt(stepPart, 10) : 1;
    if (!Number.isInteger(step) || step < 1) {
      throw new Error(`Invalid cron step "${stepPart}" in "${field}"`);
    }

    let start: number;
    let end: number;

    if (rangePart === '*') {
      start = min;
      end = max;
    } else if (rangePart && rangePart.includes('-')) {
      const [sStr, eStr] = rangePart.split('-');
      start = parseInt(sStr ?? '', 10);
      end = parseInt(eStr ?? '', 10);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < min || end > max || start > end) {
        throw new Error(`Invalid cron range "${rangePart}" in "${field}"`);
      }
    } else {
      const val = parseInt(rangePart ?? '', 10);
      if (!Number.isInteger(val) || val < min || val > max) {
        throw new Error(`Invalid cron value "${rangePart}" in "${field}"`);
      }
      start = val;
      end = stepPart !== undefined ? max : val;
    }

    for (let i = start; i <= end; i += step) {
      result.add(i);
    }
  }

  return result;
}

export interface ParsedCron {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
}

export function parseCronExpression(expr: string): ParsedCron {
  const normalized = MACROS[expr.trim().toLowerCase()] ?? expr.trim();
  const fields = normalized.split(/\s+/);
  if (fields.length !== 5) {
    throw new Error('Cron expression must have exactly 5 fields: minute hour day-of-month month day-of-week');
  }

  return {
    minutes: parseField(fields[0]!, 0, 59),
    hours: parseField(fields[1]!, 0, 23),
    daysOfMonth: parseField(fields[2]!, 1, 31),
    months: parseField(fields[3]!, 1, 12),
    daysOfWeek: parseField(fields[4]!, 0, 6),
  };
}

export function isValidCronExpression(expr: string): boolean {
  try {
    parseCronExpression(expr);
    return true;
  } catch {
    return false;
  }
}

export function getNextRunDate(expr: string, fromDate: Date = new Date()): Date {
  const parsed = parseCronExpression(expr);
  // Start at the next full minute in UTC
  const candidate = new Date(fromDate.getTime());
  candidate.setUTCSeconds(0, 0);
  candidate.setUTCMinutes(candidate.getUTCMinutes() + 1);

  // Search up to 366 days ahead (527,040 minutes)
  const maxIterations = 527040;
  for (let i = 0; i < maxIterations; i++) {
    const month = candidate.getUTCMonth() + 1;
    const dom = candidate.getUTCDate();
    const dow = candidate.getUTCDay();
    const hour = candidate.getUTCHours();
    const minute = candidate.getUTCMinutes();

    if (
      parsed.months.has(month) &&
      parsed.daysOfMonth.has(dom) &&
      parsed.daysOfWeek.has(dow) &&
      parsed.hours.has(hour) &&
      parsed.minutes.has(minute)
    ) {
      return candidate;
    }
    candidate.setUTCMinutes(candidate.getUTCMinutes() + 1);
  }

  throw new Error('No matching run time found within the next 366 days');
}
