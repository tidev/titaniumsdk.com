/**
 * "4 December 2026", in UTC: day, month name, year, which nobody reads two
 * ways. The old site wrote 12/4/2026.
 */
export function agreementDate(date: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}
