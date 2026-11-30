// Terms of use with the marketplace facilitator position (D10; compliance note §2.5, §5.6;
// compliance.md K8): vendors and sellers supply, we run the platform and orchestrate payments that
// the payment aggregator holds.
import { brand as shipped, type BrandConfig } from '@brand/config';
import Link from 'next/link';
import { SHIPPED_POLICY_FACTS, type PolicyFacts } from '../public-settings';
import type { PolicyText } from './index';

/** The text for a brand: the one in force on the page (R2-75). */
export const termsFor = (
  brand: BrandConfig,
  /** The numbers the policy publishes, in force (configuration.md C7). */
  facts: PolicyFacts = SHIPPED_POLICY_FACTS,
): PolicyText => {
  const name = brand.names.product;
  return {
    title: 'Terms of use',
    summary: `How ${name} works as a marketplace: who supplies what, how payments are held and released, and how disputes are handled.`,
    sections: [
      {
        id: 'marketplace',
        heading: `What ${name} is`,
        body: (
          <>
            <p>
              {name} is run by {brand.legal.entityName}. It is a marketplace: it connects homeowners
              with independent vendors, who do renovation and repair work, and sellers, who supply
              materials.
            </p>
            <p>
              {name} is the <strong>platform and payment facilitator</strong>. We check vendors and
              sellers, help you find and compare them, provide the contract templates, hold your
              payments through an authorised payment aggregator and release them by the rules below,
              and handle support and disputes. We are not a party to the work or the sale, and we do
              not supply it.
            </p>
          </>
        ),
      },
      {
        id: 'suppliers',
        heading: 'Who supplies the work and the goods',
        body: (
          <ul>
            <li>
              A vendor contracts with you directly for the work, on a contract made from the quote
              you accept. The vendor is responsible for the work, its quality and its warranty.
            </li>
            <li>
              A seller sells materials to you directly and gives you its own tax invoice. The seller
              is responsible for the goods and their delivery.
            </li>
            <li>
              Every listing names who supplies it. We verify each vendor&apos;s and seller&apos;s
              PAN and GST registration, and run background checks, with consent, on anyone who will
              enter your home. Checks lower the risk; they do not guarantee the work.
            </li>
          </ul>
        ),
      },
      {
        id: 'account',
        heading: 'Your account',
        body: (
          <ul>
            <li>You must be 18 or older and give true details.</li>
            <li>
              You sign in with a one-time code sent to your phone or email. Keep them secure: what
              is done after signing in is treated as done by you.
            </li>
          </ul>
        ),
      },
      {
        id: 'payments',
        heading: 'How payments are held and released',
        body: (
          <>
            <p>
              You pay into a hold with the authorised payment aggregator. {name} never holds your
              money. Each amount shows where it is and what releases it.
            </p>
            <ul>
              <li>
                <strong>Project milestones</strong> are paid one at a time. A milestone&apos;s money
                goes to the vendor when you approve the finished milestone, or{' '}
                {facts.milestoneAutoReleaseDays} days after the vendor marks it complete if you have
                not raised an issue.
              </li>
              <li>
                <strong>Quick jobs</strong> are paid in full when booked. The money goes to the
                vendor when you approve the job, or {facts.quickJobAutoReleaseHours} hours after it
                is completed if you have not raised an issue.
              </li>
              <li>
                <strong>Materials</strong> are paid in full when ordered. The money goes to the
                seller {facts.materialsReleaseDays} days after delivery, unless you have reported
                damage.
              </li>
              <li>
                A platform fee, where one applies, is shown as its own line with its GST before you
                pay. As the law requires, we collect GST at source (TCS) and deduct TDS from what
                vendors and sellers are paid.
              </li>
            </ul>
            <p>
              Cancellations and refunds follow our{' '}
              <Link href="/policies/refunds">refunds and cancellation policy</Link>.
            </p>
          </>
        ),
      },
      {
        id: 'disputes',
        heading: 'Problems and disputes',
        body: (
          <ul>
            <li>
              Raise an issue on a milestone, job or order, or a request from{' '}
              <Link href="/support">Help and complaints</Link>. While an issue is open, the money it
              concerns is not released.
            </li>
            <li>
              We look at the evidence from both sides and decide whether the held money goes to the
              vendor or seller or back to you. Liability for the work or the goods remains between
              you and the vendor or seller.
            </li>
            <li>
              A formal grievance goes to our Grievance Officer, who acknowledges it within{' '}
              {facts.grievanceAckHours} hours and resolves it within {facts.grievanceResolveDays}{' '}
              days.
            </li>
          </ul>
        ),
      },
      {
        id: 'conduct',
        heading: 'Using the service fairly',
        body: (
          <ul>
            <li>
              Pay for work and goods found here through {name}, so the hold and its protection
              apply.
            </li>
            <li>
              Write reviews only about work or goods you received. We publish them as written, or
              decline them only for the reasons in{' '}
              <Link href="/policies/ranking#reviews">how we rank</Link>; never for a low rating.
            </li>
            <li>
              Treat the people who work at your home with respect, and do not use the service for
              anything unlawful.
            </li>
          </ul>
        ),
      },
      {
        id: 'law',
        heading: 'Our responsibility and the law',
        body: (
          <>
            <p>
              We run the platform with reasonable care and meet the duties the Consumer Protection
              (E-Commerce) Rules, 2020 place on a marketplace. Nothing in these terms takes away
              your rights under the Consumer Protection Act, 2019, including your right to approach
              a consumer commission.
            </p>
            <p>These terms are governed by the laws of India.</p>
          </>
        ),
      },
      {
        id: 'changes',
        heading: 'Changes to these terms',
        body: (
          <p>
            A change of substance gets a new version and date at the top of this page and applies to
            bookings and orders made after it. Contracts already signed keep their own terms.
          </p>
        ),
      },
    ],
  };
};

/** As the shipped brand has it. */
export const terms = termsFor(shipped);
