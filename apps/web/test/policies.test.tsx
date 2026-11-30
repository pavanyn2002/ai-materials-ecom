// The published policies (compliance.md K1, K2, §6): every policy renders its sections with the
// version and date from @platform/contracts, says it is under legal review until that is recorded,
// is linked from every page's footer and listed in the sitemap, and the privacy notice names the
// cookies the site sets.
import { ATTRIBUTION_COOKIE } from '@platform/attribution';
import { POLICIES, POLICY_SLUGS } from '@platform/contracts/policies';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SiteFooter } from '../src/components/site-chrome';
import { PRO_REFERRAL_COOKIE, REFERRAL_COOKIE } from '../src/lib/account/referral-code';
import { SESSION_COOKIE } from '../src/lib/account/session';
import { longDate, policies, policyOf } from '../src/lib/policies';
import {
  policyFactsOf,
  PUBLIC_SETTING_DEFAULTS,
  SHIPPED_POLICY_FACTS,
} from '../src/lib/public-settings';
import { SITE_PAGES } from '../src/lib/sitemap';
import { renderAsync } from './render-async';

const text = (slug: string) =>
  renderToStaticMarkup(<>{policyOf(slug)!.sections.map((s) => s.body)}</>);

describe('the policies', () => {
  it('are the four from the contracts, with their versions and dates', () => {
    expect(policies.map((p) => p.slug)).toEqual([...POLICY_SLUGS]);
    for (const policy of policies) {
      expect(policy.reviewed).toBe(POLICIES[policy.slug].reviewed);
      expect(policy.path).toBe(`/policies/${policy.slug}`);
      expect(policy.sections.length).toBeGreaterThan(2);
      // Section ids are the page's anchors: unique within a policy.
      expect(new Set(policy.sections.map((s) => s.id)).size).toBe(policy.sections.length);
    }
    expect(policyOf('nope')).toBeUndefined();
    expect(longDate('2026-10-16')).toBe('16 October 2026');
  });

  it('are all still under legal review (the owner records it, plan §3)', () => {
    expect(policies.every((p) => !p.reviewed)).toBe(true);
  });

  it('name the cookies, the rights and the grievance officer in the privacy notice', () => {
    const privacy = text('privacy');
    expect(privacy).toContain(SESSION_COOKIE);
    expect(privacy).toContain(ATTRIBUTION_COOKIE);
    expect(privacy).toContain('for 90 days, so an enquiry goes to the right team');
    // The referral codes' cookies, here and on Pro, a week as shipped (R2-74).
    expect(privacy).toContain(`<code>${REFERRAL_COOKIE}</code>`);
    expect(privacy).toContain(`<code>${PRO_REFERRAL_COOKIE}</code>`);
    expect(privacy.match(/for 7 days or until you/g)).toHaveLength(2);
    expect(privacy).toContain('Data Protection Board of India');
    expect(privacy).toContain('href="/account/privacy"');
  });

  it('state the facilitator position in the terms (D10)', () => {
    const terms = text('terms');
    expect(terms).toContain('platform and payment facilitator');
    expect(terms).toContain('not a party to the work or the sale');
  });

  it('publish the numbers the code enforces: the shipped settings', () => {
    const facts = SHIPPED_POLICY_FACTS;
    expect(facts.cancelCutoffHours).toEqual({ consult: 1, site_visit: 4, quick_job: 4 });
    const refunds = text('refunds');
    expect(refunds).toContain(`until ${facts.cancelCutoffHours.quick_job} hours before`);
    // R1-52 SVC-5: the window runs from the customer's own confirmation, not the seller's note.
    expect(refunds).toContain(
      `within ${facts.materialsClaimHours} hours of confirming on your order that they arrived`,
    );
    expect(refunds).toContain('We never charge you for cancelling');
    // FG-01 (inspection-fees.md §11): a paid inspection, all of it back until the visit, as shipped.
    expect(facts.inspection).toEqual({
      freeCancelHours: 24,
      lateRefundBps: 10_000,
      lateChargeBps: 0,
    });
    expect(refunds).toContain('the whole fee comes back: there is no cancellation charge');
    expect(refunds).toContain('If we or the vendor cancel, the whole fee comes back.');
    expect(refunds).not.toContain('cancellation charge, with our tax invoice');
    const ranking = text('ranking');
    expect(ranking).toContain(`up to ${facts.shortlistSize} vendors`);
    expect(ranking).toContain('No one pays to be placed above a better match');
    // TC-01 (consumer-protection-2026.md CP5): the paid factor, the buy box and search are named.
    expect(ranking).toContain('On the Pro plan');
    expect(ranking).toContain('Lowest price delivered to you');
    expect(ranking).toContain('a product whose code matches exactly comes first');
  });

  it('publish the settings in force when an admin changes one (configuration.md C7)', () => {
    const facts = policyFactsOf({
      ...PUBLIC_SETTING_DEFAULTS,
      quickJobCutoffMinutes: 360,
      claimWindowHours: 72,
      shortlistSize: 5,
      milestoneReleaseDays: 10,
      attributionCookieDays: 30,
      referralCookieDays: 14,
    });
    const body = (slug: string) =>
      renderToStaticMarkup(<>{policyOf(slug, undefined, facts)!.sections.map((s) => s.body)}</>);
    expect(body('refunds')).toContain('until 6 hours before');
    expect(body('refunds')).toContain('within 72 hours of confirming');
    expect(body('ranking')).toContain('up to 5 vendors');
    expect(body('terms')).toContain('10 days after the vendor marks it complete');
    expect(body('privacy')).toContain('for 30 days, so an enquiry goes to the right team');
    expect(body('privacy').match(/for 14 days or until you/g)).toHaveLength(2);
  });

  it('state a paid inspection’s cancellation charge from the settings in force (FG-01)', () => {
    const facts = policyFactsOf({
      ...PUBLIC_SETTING_DEFAULTS,
      inspectionFreeCancelHours: 48,
      inspectionLateRefundBps: 7_500,
    });
    expect(facts.inspection).toEqual({
      freeCancelHours: 48,
      lateRefundBps: 7_500,
      lateChargeBps: 2_500,
    });
    const refunds = renderToStaticMarkup(
      <>{policyOf('refunds', undefined, facts)!.sections.map((s) => s.body)}</>,
    );
    // The short version no longer promises no charge; it names the one there is.
    expect(refunds).not.toContain('We never charge you for cancelling');
    expect(refunds).toContain(
      'a paid site inspection you cancel less than 48 hours before the visit',
    );
    expect(refunds).toContain('when we keep 25% of its fee');
    expect(refunds).toContain('href="#inspections"');
    expect(refunds).toContain('Cancel at least 48 hours before the visit');
    expect(refunds).toContain(
      '75% of the fee comes back; we keep 25% as our cancellation charge, with our tax invoice for it.',
    );
    // The platform's own cancellation still refunds all of it.
    expect(refunds).toContain('If we or the vendor cancel, the whole fee comes back.');
    expect(policyOf('refunds')!.sections.map((s) => s.id)).toContain('inspections');
  });

  it('are linked from every page and listed in the sitemap', async () => {
    const footer = await renderAsync(<SiteFooter />);
    for (const slug of POLICY_SLUGS) {
      expect(footer).toContain(`href="/policies/${slug}"`);
      expect(SITE_PAGES).toContain(`/policies/${slug}`);
    }
    expect(footer).toContain('href="/support#grievance"');
    expect(SITE_PAGES).toContain('/policies');
    // TC-01 (consumer-protection-2026.md CP10).
    expect(footer).toContain('href="/dark-patterns"');
    expect(SITE_PAGES).toContain('/dark-patterns');
  });
});
