// The privacy notice (DPDP Act 2023 s.5; compliance.md §6). Every statement here describes what
// the product does today; the retention periods are the compliance note's §5.7 schedule.
import { ATTRIBUTION_COOKIE } from '@platform/attribution';
import { brand as shipped, type BrandConfig } from '@brand/config';
import Link from 'next/link';
import { PRO_REFERRAL_COOKIE, REFERRAL_COOKIE } from '../account/referral-code';
import { SESSION_COOKIE } from '../account/session';
import { SHIPPED_POLICY_FACTS, type PolicyFacts } from '../public-settings';
import type { PolicyText } from './index';

/**
 * The text for a brand: the one in force on the page (R2-75), with the cookie lifetimes in force
 * (`privacy.cookies.*`, R2-74).
 */
export const privacyFor = (
  brand: BrandConfig,
  facts: Pick<
    PolicyFacts,
    'attributionCookieDays' | 'referralCookieDays' | 'grievanceAckHours' | 'grievanceResolveDays'
  > = SHIPPED_POLICY_FACTS,
): PolicyText => {
  const officer = brand.support.grievanceOfficer;
  return {
    title: 'Privacy notice',
    summary:
      'What personal data we collect, why, who sees it, how long we keep it, and your rights.',
    sections: [
      {
        id: 'who',
        heading: 'Who we are',
        body: (
          <p>
            {brand.legal.entityName} runs {brand.names.product} and {brand.names.pro}. We decide why
            and how the personal data described here is used, so under the Digital Personal Data
            Protection Act, 2023 we are its data fiduciary. Questions about this notice go to our
            Grievance Officer, {officer.name}, at{' '}
            <a href={`mailto:${officer.email}`}>{officer.email}</a>.
          </p>
        ),
      },
      {
        id: 'collect',
        heading: 'What we collect',
        body: (
          <>
            <h3>If you are a homeowner</h3>
            <ul>
              <li>Your mobile number or email address, which you sign in with, and your name.</li>
              <li>The addresses of the sites you want work done at.</li>
              <li>
                What you ask for: requests, quotes, contracts you sign, milestones you approve,
                messages with your vendor and with us, reviews you write, and photos of your site.
              </li>
              <li>
                Payment references and amounts. Card, UPI and bank details go to the payment
                aggregator, not to us.
              </li>
            </ul>
            <h3>If you are a vendor or seller</h3>
            <ul>
              <li>Your business&apos;s legal name, PAN, GSTIN and registered address.</li>
              <li>
                The result of a background check on anyone who will enter a customer&apos;s home,
                only with that person&apos;s consent.
              </li>
              <li>
                Your payout account, which the payment aggregator verifies; we keep only its last
                four digits.
              </li>
              <li>Proof photos, quotes, invoices and the work you do through us.</li>
            </ul>
            <h3>If you are visiting</h3>
            <ul>
              <li>
                What you type into an enquiry form (name, phone, city, what you need), and whether
                you agreed to be contacted about it.
              </li>
              <li>
                Which campaign brought you here, in a cookie that holds no personal data (below).
              </li>
            </ul>
          </>
        ),
      },
      {
        id: 'why',
        heading: 'Why we use it',
        body: (
          <ul>
            <li>To sign you in and keep your account secure.</li>
            <li>
              To arrange the work or goods you ask for: matching vendors, sharing your site address
              with the vendor or seller you engage (and with no one else), scheduling visits and
              delivering materials.
            </li>
            <li>
              To take payments into a hold with the authorised payment aggregator and release or
              refund them by the rules in our <Link href="/policies/terms">terms of use</Link>.
            </li>
            <li>To answer requests, complaints and grievances.</li>
            <li>To check the people who enter your home, with their consent.</li>
            <li>
              To meet the law: tax invoices, GST collected at source, TDS, and the records the law
              asks us to keep.
            </li>
            <li>
              To understand how the service is used, from records of what happened (a payment, a
              booking) that carry account ids and amounts but no contact details.
            </li>
            <li>
              Only if you agree: marketing messages, and showing photos of your finished project in
              our public gallery. You can withdraw either at any time.
            </li>
          </ul>
        ),
      },
      {
        id: 'share',
        heading: 'Who sees it',
        body: (
          <ul>
            <li>The vendor or seller you engage: what they need to do the job or deliver.</li>
            <li>The payment aggregator, which holds and moves the money.</li>
            <li>
              The services we run on: cloud hosting, email, SMS and WhatsApp delivery, electronic
              signature, video meetings and background checks. Each uses the data only to provide
              that service to us.
            </li>
            <li>Tax and other authorities, when the law requires it.</li>
          </ul>
        ),
      },
      {
        id: 'keep',
        heading: 'Where we keep it, and for how long',
        body: (
          <>
            <p>Your data is stored in India (Mumbai, with backups in Hyderabad).</p>
            <ul>
              <li>Sign-in codes, sessions and access logs: one year, then erased.</li>
              <li>
                Invoices, payment records and tax records: eight years after the end of the
                financial year, as company and tax law require.
              </li>
              <li>
                Your account and profile: until you ask us to delete them or close the account.
              </li>
              <li>
                Marketing consent: until you withdraw it; we keep the record of the withdrawal.
              </li>
              <li>
                Messages we send you: the wording is not kept after sending; the details in it are
                deleted after 90 days.
              </li>
            </ul>
          </>
        ),
      },
      {
        id: 'cookies',
        heading: 'Cookies',
        body: (
          <ul>
            <li>
              <code>{SESSION_COOKIE}</code> keeps you signed in, until you sign out or the session
              ends.
            </li>
            <li>
              <code>{ATTRIBUTION_COOKIE}</code> remembers which campaign or page brought you here,
              for {facts.attributionCookieDays} days, so an enquiry goes to the right team. It holds
              no personal data.
            </li>
            <li>
              <code>{REFERRAL_COOKIE}</code> keeps the code from a friend’s referral link, for{' '}
              {facts.referralCookieDays} days or until you sign in and it is used. It holds only the
              code.
            </li>
            <li>
              <code>{PRO_REFERRAL_COOKIE}</code>, on {brand.names.pro}, keeps the code from a
              business’s referral link, for {facts.referralCookieDays} days or until you set up your
              business with it. It holds only the code.
            </li>
            <li>We use no advertising cookies and no third-party trackers.</li>
          </ul>
        ),
      },
      {
        id: 'rights',
        heading: 'Your choices and rights',
        body: (
          <>
            <ul>
              <li>
                Turn marketing messages on or off, and see the version of this notice you agreed to,
                on <Link href="/account/privacy">your privacy page</Link>.
              </li>
              <li>
                Ask for a summary of your personal data, its correction, or its deletion (except
                what the law makes us keep), or name someone to act for you: raise a request from{' '}
                <Link href="/support">Help and complaints</Link>.
              </li>
              <li>
                If you are unhappy with our answer, write to the Grievance Officer. We acknowledge
                within {facts.grievanceAckHours} hours and resolve within{' '}
                {facts.grievanceResolveDays} days. You may then complain to the Data Protection
                Board of India.
              </li>
            </ul>
          </>
        ),
      },
      {
        id: 'children',
        heading: 'Children',
        // DPDP Rules 2025 r.10 (dpdp-loose-ends.md A1): adults only, no parental-consent path.
        body: (
          <p>
            Our services are for people aged 18 or over. When you create an account you confirm that
            you are, and we keep that with your consent. We do not open accounts for children or
            take a parent&rsquo;s consent for one. If you believe a child has an account, tell the
            Grievance Officer and we will close it.
          </p>
        ),
      },
      {
        id: 'breaches',
        heading: 'If your data is affected by a breach',
        // DPDP Act 2023 s.8(6), Rules 2025 r.7 (dpdp-loose-ends.md B2).
        body: (
          <p>
            If a breach of security affects your personal data, we tell you without delay through
            your account and your registered contact: what happened, which of your data, what we
            have done and what you can do. We also report it to the Data Protection Board of India.
          </p>
        ),
      },
      {
        id: 'changes',
        heading: 'Changes to this notice',
        body: (
          <p>
            A change of substance gets a new version and date at the top of this page. We record the
            version you agreed to with your consent, and ask again when the change needs it.
          </p>
        ),
      },
    ],
  };
};

/** As the shipped brand has it. */
export const privacy = privacyFor(shipped);
