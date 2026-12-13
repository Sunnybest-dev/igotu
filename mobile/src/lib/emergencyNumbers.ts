/*
 * Emergency numbers by the country the phone is IN. Not by its language or region
 * setting: a phone set to "English (US)" is often not in the US.
 *
 * Published lists contradict each other (Kenya and Ghana, for example), so a country
 * is added only when its number is certain. Before launch, two people must confirm
 * every entry with the national authority. Without an entry the app opens the keypad.
 */
const NUMBERS: Record<string, string> = { NG: '112', GB: '999', US: '911', CA: '911', ZA: '112' };
const EU = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE'.split(' ');
for (const country of EU) NUMBERS[country] = '112';

export const emergencyNumber = (country: string | null): string | null =>
  (country && NUMBERS[country.toUpperCase()]) || null;
