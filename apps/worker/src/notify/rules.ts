export interface QuietHoursConfig {
  enabled: boolean;
  startHour: number;
  endHour: number;
}

export function getHourInTimezone(date: Date, timezone: string): number {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      hour12: false,
      timeZone: timezone,
    });
    const hourStr = formatter.format(date);
    const parsed = Number(hourStr);
    return Number.isNaN(parsed) ? date.getUTCHours() : parsed % 24;
  } catch {
    return date.getUTCHours();
  }
}

export function isInQuietHours(
  now: Date,
  quietHours: QuietHoursConfig,
  timezone: string = 'UTC',
): boolean {
  if (!quietHours.enabled) return false;
  const hour = getHourInTimezone(now, timezone);
  const { startHour, endHour } = quietHours;

  if (startHour === endHour) return false;
  if (startHour < endHour) {
    return hour >= startHour && hour < endHour;
  }
  // Wraps across midnight (e.g., 22:00 to 08:00)
  return hour >= startHour || hour < endHour;
}
