// Refunds and cancellation (Consumer Protection (E-Commerce) Rules 2020 r.4(10), r.5(3)(c);
// compliance.md K7). The rules are quick-jobs.md Q6, milestones.md M6, materials-orders.md C5–C7
// and scheduling.md S5; the numbers are the settings in force (configuration.md C7), the values the
// code enforces. A paid inspection's cancellation charge is stated from its settings (FG-01,
// inspection-fees.md §11): none as shipped.
import Link from 'next/link';
import { percentOf } from '../account/inspection-fee';
import type { PolicyFacts } from '../public-settings';
import type { PolicyText } from './index';

/** The short version's first line: no charge, or the one charge there is (FG-01). */
const chargeLine = ({ inspection }: PolicyFacts) =>
  inspection.lateChargeBps === 0 ? (
    <li>We never charge you for cancelling.</li>
  ) : (
    <li>
      Cancelling costs you nothing, with one exception: a paid site inspection you cancel less than{' '}
      {inspection.freeCancelHours} hours before the visit, when we keep{' '}
      {percentOf(inspection.lateChargeBps)}% of its fee (see{' '}
      <a href="#inspections">Site inspections</a>).
    </li>
  );

/** What cancelling a paid site inspection returns, by the settings in force (FG-01). */
const inspectionLines = ({ inspection }: PolicyFacts) =>
  inspection.lateChargeBps === 0 ? (
    <li>
      Cancel any time before the visit starts, or before a visit is booked, and the whole fee comes
      back: there is no cancellation charge.
    </li>
  ) : (
    <>
      <li>
        Cancel at least {inspection.freeCancelHours} hours before the visit, or before a visit is
        booked, and the whole fee comes back.
      </li>
      <li>
        Cancel later, before the visit starts, and {percentOf(inspection.lateRefundBps)}% of the fee
        comes back; we keep {percentOf(inspection.lateChargeBps)}% as our cancellation charge, with
        our tax invoice for it.
      </li>
    </>
  );

export const refunds = (facts: PolicyFacts): PolicyText => ({
  title: 'Refunds and cancellation',
  summary: 'When you can cancel, what comes back to you, and how fast.',
  sections: [
    {
      id: 'principles',
      heading: 'The short version',
      body: (
        <ul>
          {chargeLine(facts)}
          <li>
            Money that is still held comes back in full, to the way you paid. Money already released
            to a vendor or seller is not taken back by cancelling; raise an issue instead.
          </li>
          <li>
            An unpaid booking or order lapses after {facts.paymentWindowMinutes} minutes and costs
            nothing.
          </li>
          <li>
            A booking made through an enquiry (a venue, for example) follows the cancellation terms
            shown before you pay; what they do not refund goes to the partner you booked with.
          </li>
        </ul>
      ),
    },
    {
      id: 'quick-jobs',
      heading: 'Quick jobs',
      body: (
        <ul>
          <li>
            Cancel from your account until {facts.cancelCutoffHours.quick_job} hours before the job
            starts, and the whole amount, the platform fee included, is refunded. Nearer the time,
            ask us and we will help.
          </li>
          <li>If the vendor cannot come, we find another vendor or refund you in full.</li>
          <li>
            After the job, you have {facts.quickJobAutoReleaseHours} hours to approve it or raise an
            issue. An open issue keeps the money held until we decide whether it goes to the vendor
            or back to you.
          </li>
        </ul>
      ),
    },
    {
      id: 'projects',
      heading: 'Projects',
      body: (
        <ul>
          <li>You pay one milestone at a time, so only the current milestone is ever at stake.</li>
          <li>
            Cancelling the project refunds every paid milestone that has not been released, in full.
          </li>
          <li>
            Finish what is in progress first: a payment being made, or a milestone waiting for your
            approval (approve it or raise an issue). Our team can cancel in those cases too.
          </li>
          <li>
            A completed milestone is released {facts.milestoneAutoReleaseDays} days after the vendor
            marks it complete unless you raise an issue; an open issue stops the release.
          </li>
        </ul>
      ),
    },
    {
      id: 'materials',
      heading: 'Materials',
      body: (
        <ul>
          <li>Cancel an order until the seller issues its tax invoice, for a full refund.</li>
          <li>If a delivery fails, the order is cancelled and refunded in full.</li>
          <li>
            Report damaged or missing items, with photos, within {facts.materialsClaimHours} hours
            of confirming on your order that they arrived; until you confirm, you can report them up
            to when the seller is paid. If we agree, those items are refunded and the seller issues
            a credit note for them.
          </li>
          <li>
            The seller is paid {facts.materialsReleaseDays} days after delivery, and not while a
            report is open.
          </li>
        </ul>
      ),
    },
    {
      id: 'inspections',
      heading: 'Site inspections',
      body: (
        <ul>
          <li>
            A site inspection is free unless the request form shows a fee for it. A service may have
            its own fee and terms: the form shows the fee, what it covers and the terms that apply
            before you ask, and your project keeps them.
          </li>
          {inspectionLines(facts)}
          <li>If we or the vendor cancel, the whole fee comes back.</li>
          <li>
            Once the visit has started, the fee pays for the inspection and is not refunded; if no
            inspection report follows, our team can waive it and refund you.
          </li>
        </ul>
      ),
    },
    {
      id: 'visits',
      heading: 'Consultations and site visits',
      body: (
        <p>
          They cost nothing to book; where a site inspection is charged, its fee and terms are
          above. Cancel or move a video consultation until {facts.cancelCutoffHours.consult} hour
          before it, and a site visit until {facts.cancelCutoffHours.site_visit} hours before.
        </p>
      ),
    },
    {
      id: 'timing',
      heading: 'How refunds reach you',
      body: (
        <ul>
          <li>
            We instruct the refund as soon as the cancellation or decision is made. The payment
            aggregator returns it to your card, UPI or bank account; your bank usually shows it
            within 5 to 7 working days.
          </li>
          <li>
            If a refund fails, the money stays held and our finance team sends it again. The job,
            order or milestone in your account shows when its refund is on the way and when it is
            done.
          </li>
          <li>
            Something not right? Raise a request from{' '}
            <Link href="/support">Help and complaints</Link>.
          </li>
        </ul>
      ),
    },
  ],
});
