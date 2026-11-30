// RFC 2047 encoded words for subjects and sender names (R2-75): at most 75 characters each, split
// between UTF-8 characters, folded within 76-character lines.
import { describe, expect, it } from 'vitest';
import { encodedWords, FOLD, foldWords, headerText } from '../src/encoded-words';
import { fromHeader } from '../src/brand';

const decode = (word: string) => {
  expect(word).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]*\?=$/);
  const bytes = Buffer.from(word.slice(10, -2), 'base64');
  // Each word holds whole characters: decoding it alone and encoding again gives the same bytes.
  expect(Buffer.from(bytes.toString('utf8')).equals(bytes)).toBe(true);
  return bytes.toString('utf8');
};

const LONG =
  'आपका ऑर्डर ₹12,40,000 का भुगतान रोक कर रखा गया है जब तक आप सामान की जाँच नहीं कर लेते';

describe('encoded words', () => {
  it('leaves ASCII alone and keeps a short value in one word', () => {
    expect(headerText('Your order is on its way')).toBe('Your order is on its way');
    expect(headerText('₹10 held')).toBe(
      `=?UTF-8?B?${Buffer.from('₹10 held').toString('base64')}?=`,
    );
  });

  it('splits a long Devanagari subject into words of at most 75 characters, on characters', () => {
    const words = encodedWords(LONG, 'Subject: '.length);
    expect(words.length).toBeGreaterThan(3);
    for (const word of words) expect(word.length).toBeLessThanOrEqual(75);
    expect(words.map(decode).join('')).toBe(LONG);
  });

  it('folds the words so each header line stays within 76 characters', () => {
    const header = `Subject: ${headerText(LONG, { lead: 'Subject: '.length })}`;
    const lines = header.split('\r\n');
    expect(lines.length).toBeGreaterThan(3);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(76);
    for (const line of lines.slice(1)) expect(line.startsWith(' =?UTF-8?B?')).toBe(true);
    expect(headerText(LONG, { separator: ' ' })).not.toContain('\r\n');
  });

  it('never splits a character of four bytes', () => {
    const value = '🏠'.repeat(40);
    const words = encodedWords(value);
    expect(words.map(decode).join('')).toBe(value);
  });

  it("folds a sender's encoded name for a raw From line, and leaves an ASCII one", () => {
    const name = 'श्री गणेश गृह निर्माण एवं आंतरिक सज्जा प्राइवेट लिमिटेड';
    const folded = `From: ${foldWords(fromHeader(name, 'no-reply@brand.example'))}`;
    const lines = folded.split(FOLD);
    expect(lines.at(-1)).toBe('<no-reply@brand.example>');
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(76);
    expect(foldWords('Brand <no-reply@brand.example>')).toBe('Brand <no-reply@brand.example>');
  });
});
