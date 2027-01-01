import { describe, expect, it } from 'vitest';
import {
  QUOTES,
  quoteOfTheDay,
} from '../src/renderer/presentation/taste/pages/profile/quotes';

describe('garden quotes', () => {
  it('holds 150 short, distinct quotes and picks one a day', () => {
    expect(QUOTES).toHaveLength(150);
    expect(new Set(QUOTES.map((quote) => quote.text)).size).toBe(150);
    for (const quote of QUOTES) {
      expect(quote.text.length).toBeLessThanOrEqual(95);
      expect(quote.by || quote.from).toBeTruthy();
    }

    const morning = quoteOfTheDay(new Date(2026, 11, 17, 8));
    expect(quoteOfTheDay(new Date(2026, 11, 17, 23))).toBe(morning);
    expect(quoteOfTheDay(new Date(2026, 11, 18, 8))).not.toBe(morning);
  });
});
