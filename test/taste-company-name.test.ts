import { describe, expect, it } from 'vitest';
import { companyName } from '../src/renderer/presentation/taste/pages/home/roleCard';

describe('the company name at the top of a role', () => {
  it('drops what job boards tack on', () => {
    expect(companyName('Emma - we are hiring!')).toBe('Emma');
    expect(companyName('Monzo | Careers')).toBe('Monzo');
    expect(companyName('Zinc is hiring')).toBe('Zinc');
    expect(companyName("Nevis (we're hiring!)")).toBe('Nevis');
    expect(companyName('Careers | Wise')).toBe('Wise');
  });

  it('leaves real names alone', () => {
    expect(companyName('Zable')).toBe('Zable');
    expect(companyName('Marks & Spencer')).toBe('Marks & Spencer');
    expect(companyName(null)).toBeNull();
  });
});
