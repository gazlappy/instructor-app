import { formatDateUK, formatMinutes, weekdayShort } from './dates';

/** A driving test is booked with an hour's lesson before it and an hour for the test itself. */
export const TEST_LEAD_MINUTES = 60;
export const TEST_BOOKING_MINUTES = 120;

/**
 * "9:07", "0907", "9.07" or "2:07 pm" as minutes past midnight, or null. Tests are never at night, so
 * 1 to 6 o'clock without am or pm means the afternoon.
 */
export function parseTestTime(text: string): number | null {
  const match = /^(\d{1,2})[:.\s]?(\d{2})\s*(am|pm)?$/i.exec(text.trim());
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const suffix = match[3]?.toLowerCase();
  if (hours > 23 || minutes > 59 || (suffix && (hours < 1 || hours > 12))) return null;
  if (suffix) hours = (hours % 12) + (suffix === 'pm' ? 12 : 0);
  else if (hours >= 1 && hours <= 6) hours += 12;
  return hours * 60 + minutes;
}

export const isWithinLesson = (testMinutes: number, startMinutes: number, durationMinutes: number): boolean =>
  testMinutes >= startMinutes && testMinutes < startMinutes + durationMinutes;

/**
 * The test time to show for a lesson, if it has one. One that falls outside the lesson is out of date:
 * a version of the app that doesn't know about test times has moved it.
 */
export function shownTestTime(lesson: {
  type: string;
  startMinutes: number;
  durationMinutes: number;
  testMinutes: number | null;
}): number | null {
  const { type, startMinutes, durationMinutes, testMinutes } = lesson;
  if (type !== 'driving_test' || testMinutes === null) return null;
  return isWithinLesson(testMinutes, startMinutes, durationMinutes) ? testMinutes : null;
}

/**
 * When a pupil's driving test is: "Tue 12/01/2027 at 09:07". The booking in the diary comes first, then the
 * date typed on the pupil's page. Null if there is neither.
 */
export function testDayText(
  booking: { date: string; type: string; startMinutes: number; durationMinutes: number; testMinutes: number | null } | null | undefined,
  typedDate: string | null,
  use12Hour = false
): string | null {
  const day = (date: string) => `${weekdayShort(date)} ${formatDateUK(date)}`;
  if (!booking) return typedDate ? day(typedDate) : null;
  const time = shownTestTime(booking);
  return time === null
    ? `${day(booking.date)}, lesson starts ${formatMinutes(booking.startMinutes, use12Hour)}`
    : `${day(booking.date)} at ${formatMinutes(time, use12Hour)}`;
}
