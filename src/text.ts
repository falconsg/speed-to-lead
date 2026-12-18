/** Small helpers for addresses, phone numbers, text from strangers, and durations. */

/** One plain address. Deliberately strict: no names, quotes, lists or line breaks. */
export const isAddress = (value: string): boolean => value.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z0-9-]{2,}$/i.test(value);

/** Digits only, without the 1 in front of US numbers, so the same phone always compares equal. Null if it can't be one. */
export function phoneKey(value: string | null): string | null {
  const digits = (value ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return digits.length >= 7 && digits.length <= 15 ? digits : null;
}

/** Make text from a stranger storable: no control characters, normal line breaks, limited length. */
export function clean(value: string, max: number): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
    .slice(0, max);
}

/** The same, on one line: for names and subjects. */
export const oneLine = (value: string, max: number): string => clean(value, max * 4).replace(/\s+/g, ' ').slice(0, max);

/** "4 min", "1 h 20 min", "3 days". Rounded down, like a person would read a clock. */
export function duration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 1) return 'less than a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}
