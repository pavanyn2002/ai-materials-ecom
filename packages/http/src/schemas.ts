// Shared wire schemas for money and dates (R3-42), so every route states them the same way.
// Money travels as paise in a decimal string (JSON numbers lose precision past 2^53, PRD §14.3).
import { z } from 'zod';

/**
 * Whole paise as digits: no sign, no leading zero, at most 15 digits (below 2^53, so it converts
 * to a safe integer). Routes with a narrower bound or another meaning (a positive amount, a bid)
 * keep their own named schema beside it.
 */
export const Paise = z.string().regex(/^(0|[1-9]\d{0,14})$/, 'a whole number of paise');

/** {@link Paise} above zero. */
export const PositivePaise = z
  .string()
  .regex(/^[1-9]\d{0,14}$/, 'a positive whole number of paise');

/** Whole paise that may be negative: a change's price impact, a variance, a balance. */
export const SignedPaise = z
  .string()
  .regex(/^(0|-?[1-9]\d{0,14})$/, 'a whole number of paise, negative when it is owed back');

/** A calendar day, `YYYY-MM-DD`, that exists. */
export const IsoDate = z.iso.date();
