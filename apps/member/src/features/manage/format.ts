/**
 * Times as the manager tools show them, in the event's time zone (Europe/Madrid): «21:48» today, «27/11» before.
 * Hermes has Intl with time zones; if a device doesn't, the device's own time is close enough.
 */
const TIME_ZONE = 'Europe/Madrid';

function parts(date: Date): { day: string; month: string; hour: string; minute: string } {
  try {
    const format = new Intl.DateTimeFormat('ca-ES', {
      timeZone: TIME_ZONE,
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const found: Record<string, string> = {};
    for (const part of format.formatToParts(date)) found[part.type] = part.value;
    return {
      day: found['day'] ?? '',
      month: found['month'] ?? '',
      hour: found['hour'] ?? '',
      minute: found['minute'] ?? '',
    };
  } catch {
    const pad = (n: number) => String(n).padStart(2, '0');
    return {
      day: pad(date.getDate()),
      month: pad(date.getMonth() + 1),
      hour: pad(date.getHours()),
      minute: pad(date.getMinutes()),
    };
  }
}

/** «21:48». */
export function clock(at: string | Date): string {
  const { hour, minute } = parts(typeof at === 'string' ? new Date(at) : at);
  return `${hour}:${minute}`;
}

/** «21:48» if it was today, «27/11» otherwise. */
export function when(at: string, now: Date = new Date()): string {
  const date = new Date(at);
  const then = parts(date);
  const today = parts(now);
  return then.day === today.day && then.month === today.month && Math.abs(now.getTime() - date.getTime()) < 86_400_000
    ? `${then.hour}:${then.minute}`
    : `${then.day}/${then.month}`;
}

/** «27/11 21:48». */
export function stamp(at: string): string {
  const { day, month, hour, minute } = parts(new Date(at));
  return `${day}/${month} ${hour}:${minute}`;
}
