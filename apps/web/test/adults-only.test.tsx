// Adults only (docs/design/dpdp-loose-ends.md A1, DPDP Rules 2025 r.10): the sign-in's code step
// asks for the declaration in every language, Identity's refusal reads plainly that the service is
// for adults, and the privacy notice says so and how people are told of a breach.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { translator } from '../src/i18n/catalogue';
import { accountSignIn } from '../src/i18n/messages/account-sign-in';
import { errorText } from '../src/lib/account/messages';
import { policyOf } from '../src/lib/policies';

const LOCALES = ['en', 'hi', 'kn'] as const;

describe('adults only at sign-up', () => {
  it('asks for the declaration of age in each language', () => {
    expect(translator('en', accountSignIn)('adult')).toBe('I am 18 or over');
    for (const locale of LOCALES) {
      const t = translator(locale, accountSignIn);
      expect(t('adult')).toMatch(/18/);
      expect(t('adultHint', { product: 'Acme' })).toContain('Acme');
    }
  });

  it('says plainly the service is for adults when Identity refuses an account', () => {
    expect(errorText('ADULT_DECLARATION_REQUIRED', 'en')).toBe(
      'This service is for adults. Tick “I am 18 or over” and enter your code again to create your account.',
    );
    for (const locale of LOCALES) {
      const text = errorText('ADULT_DECLARATION_REQUIRED', locale);
      expect(text).toMatch(/18/);
      expect(text).not.toBe(errorText('GENERIC', locale));
    }
  });

  it('is in the privacy notice, with how a breach is told', () => {
    const sections = policyOf('privacy')!.sections;
    const body = (id: string) =>
      renderToStaticMarkup(<>{sections.find((s) => s.id === id)?.body}</>);
    expect(body('children')).toContain('18 or over');
    expect(body('children')).toContain('take a parent');
    expect(body('breaches')).toContain('Data Protection Board');
  });
});
