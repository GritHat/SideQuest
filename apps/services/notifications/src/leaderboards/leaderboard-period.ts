/** Calendar timezone mandated for all leaderboard windows (RD-10, RNF-17). */
export const LEADERBOARD_TIMEZONE = 'Europe/Rome';

export const LEADERBOARD_CRITERIA = ['xp', 'missions'] as const;
export type LeaderboardCriterion = (typeof LEADERBOARD_CRITERIA)[number];

export const LEADERBOARD_PERIODS = ['week', 'month', 'all_time'] as const;
export type LeaderboardPeriod = (typeof LEADERBOARD_PERIODS)[number];

const romeFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: LEADERBOARD_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * Inclusive UTC start of the current calendar period in `Europe/Rome` (RD-10),
 * or `null` for `all_time`. Pure: never calls `new Date()`.
 */
export function leaderboardWindowStart(
  period: LeaderboardPeriod,
  now: Date,
): Date | null {
  if (period === 'all_time') return null;

  const { year, month, day } = toRomeParts(now);

  if (period === 'month') {
    return romeMidnight(year, month, 1);
  }

  // Convert JS weekday (Sun=0..Sat=6) to days since Monday (Mon=0..Sun=6).
  const daysSinceMonday =
    (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
  return romeMidnight(year, month, day - daysSinceMonday);
}

/** Midnight (00:00 Europe/Rome) of the given calendar date, expressed in UTC. */
function romeMidnight(year: number, month: number, day: number): Date {
  // Date.UTC handles day <= 0 by rolling back into the previous month/year.
  const utc = Date.UTC(year, month - 1, day);
  const rome = toRomeParts(new Date(utc));
  const offsetMs =
    Date.UTC(
      rome.year,
      rome.month - 1,
      rome.day,
      rome.hour,
      rome.minute,
      rome.second,
    ) - utc;
  return new Date(utc - offsetMs);
}

function toRomeParts(date: Date) {
  const values: Record<string, number> = {};
  for (const part of romeFormatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      values[part.type] = Number(part.value);
    }
  }
  return {
    year: values['year']!,
    month: values['month']!,
    day: values['day']!,
    hour: values['hour']!,
    minute: values['minute']!,
    second: values['second']!,
  };
}
