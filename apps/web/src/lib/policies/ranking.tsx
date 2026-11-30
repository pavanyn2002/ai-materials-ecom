// How we rank (Consumer Protection (E-Commerce) Rules 2020 r.5(3)(e); compliance.md K4): the
// parameters the code uses, in order of importance. Each describes the code named beside it;
// change both together. The rules' terms carry their own classes in the site's look (TF-UI-40):
// the policy page reads the rest as plain paragraphs and lists.
import { brand as shipped, type BrandConfig } from '@brand/config';
import { TERMS } from '../../components/public/page-parts';
import { criteria } from '../account/reviews';
import { SHIPPED_POLICY_FACTS, type PolicyFacts } from '../public-settings';
import type { PolicyText } from './index';

/** The text for a brand: the one in force on the page (R2-75). */
export const rankingFor = (
  brand: BrandConfig,
  /** The numbers the policy publishes, in force (configuration.md C7). */
  facts: PolicyFacts = SHIPPED_POLICY_FACTS,
): PolicyText => {
  return {
    title: 'How we rank vendors, sellers and reviews',
    summary:
      'The facts that decide which vendors you are offered, how sellers are ordered, and how ratings are counted.',
    sections: [
      {
        id: 'principles',
        heading: 'What decides order',
        body: (
          <ul>
            <li>Only facts we can check. Nothing anyone types in to look better.</li>
            <li>
              No one pays to be placed above a better match. Two things that are paid for change
              order, and both are named below: a seller&apos;s sponsored place beside the results,
              always labelled &ldquo;Sponsored&rdquo;; and a vendor on the paid Pro plan, which goes
              ahead of another vendor only when the two are equal on everything else.
            </li>
            <li>
              The commission a vendor or seller pays never changes their place. Customers&apos;
              ratings of sellers count in one place only: between offers of the same product at the
              same price and delivery. A vendor who rated you low after earlier work together comes
              after the others for your next project or job, as below.
            </li>
          </ul>
        ),
      },
      {
        // projects/matching.ts propose (P2, V6, F6, B8, S3, P7): names this page
        id: 'projects',
        heading: 'Vendors for a project',
        body: (
          <>
            <p>
              We propose up to {facts.shortlistSize} vendors for your project, and our team confirms
              them before any vendor sees it. Then you compare their quotes and choose. Only vendors
              who are:
            </p>
            <ul>
              <li>
                <strong>Eligible</strong>: verified by us, background-checked, with a working payout
                account, doing your kind of work at your site&apos;s pincode. Others are never
                proposed.
              </li>
              <li>
                <strong>Free to take it</strong>: fewer open projects than the number the vendor
                told us they can run at once.
              </li>
            </ul>
            <p>Among them, in this order:</p>
            <ol>
              <li>
                A vendor who rated you low after earlier work with you comes after all the others.
                They are never left out.
              </li>
              <li>
                <strong>New vendors first</strong>: a vendor in their first 60 days after
                verification who has not yet received the enquiries we promised them.
              </li>
              <li>
                <strong>Certified</strong>: holding our certification for this kind of work.
              </li>
              <li>
                <strong>Your style</strong>: has finished projects in a style you chose.
              </li>
              <li>
                <strong>Fewest open projects</strong>, so work is spread and vendors are not
                overloaded.
              </li>
              <li>
                <strong>On the Pro plan</strong> (paid): only between vendors equal on everything
                above.
              </li>
              <li>
                <strong>Longest with us</strong>: the earliest verified.
              </li>
            </ol>
          </>
        ),
      },
      {
        // projects/quick-job-rules.ts rankVendors (Q3, F6, B8, P7): names this page
        id: 'quick-jobs',
        heading: 'Vendors for a quick job',
        body: (
          <>
            <p>
              Only <strong>eligible</strong> vendors, as for projects. A vendor who declined your
              job is not offered it again. Among them, in this order:
            </p>
            <ol>
              <li>A vendor who rated you low after earlier work with you comes last.</li>
              <li>
                <strong>Certified</strong> for this kind of work.
              </li>
              <li>
                <strong>Fewest open jobs</strong>.
              </li>
              <li>
                <strong>On the Pro plan</strong> (paid): only between vendors equal on everything
                above.
              </li>
              <li>
                <strong>Longest with us</strong>. Our team confirms the vendor before the job is
                offered.
              </li>
            </ol>
          </>
        ),
      },
      {
        // commerce/price-list.ts (offers), web lib/account/materials.ts (baskets)
        id: 'sellers',
        heading: 'Sellers for materials',
        body: (
          <ul>
            <li>
              We show sellers who are verified, GST-registered, deliver to your site&apos;s city and
              sell items on your project&apos;s materials list.
            </li>
            <li>For each item, the lowest price comes first.</li>
            <li>
              When you order, the seller who can supply the most of your list comes first, then the
              lowest total.
            </li>
            <li>Items you can add to your list are in alphabetical order.</li>
          </ul>
        ),
      },
      {
        // commerce/offer-rules.ts compareOffers (offers.md O4, O5): names this page
        id: 'offers',
        heading: 'Which seller you are offered for a product',
        body: (
          <>
            <p>
              When several sellers sell a product, we offer the one that is first in this order, and
              list the others with their prices. Only sellers who are verified, deliver to your
              pincode, have the quantity you want and are open for orders are considered.
            </p>
            <ol>
              <li>
                <strong>Lowest price delivered to you</strong>: the price with delivery to your
                pincode spread over the quantity.
              </li>
              <li>
                <strong>Lowest price</strong>.
              </li>
              <li>
                <strong>Soonest delivery</strong>.
              </li>
              <li>
                <strong>Higher rating</strong>, once a seller has enough published reviews; until
                then, a middle rating.
              </li>
              <li>
                <strong>More in stock</strong>.
              </li>
            </ol>
          </>
        ),
      },
      {
        // services/search query.ts and offer-filters.ts sortOrder (search.md §4): names this page
        id: 'search',
        heading: 'Products in search and categories',
        body: (
          <ul>
            <li>
              When you search with words, a product whose code matches exactly comes first, then
              products by how well your words match their name, then their brand, their category
              and, least, their description.
            </li>
            <li>Without words, as in a category, the newest products come first.</li>
            <li>
              You can sort by newest, by price either way or by soonest dispatch instead; ties keep
              the order above.
            </li>
          </ul>
        ),
      },
      {
        // services/search sponsored-rules.ts and core-api ads (sponsored-placement.md §4, §5)
        id: 'sponsored',
        heading: 'Sponsored results',
        body: (
          <ul>
            <li>
              A seller may pay to show a product it sells above the results of a search, a category
              or a collection. Each is labelled &ldquo;Sponsored&rdquo;, there are never more than
              two on a page, and only on its first page.
            </li>
            <li>
              A sponsored product must be one the page itself finds, with your words and every
              filter you chose, and with words it must be at least half as good a match as the best
              result. Otherwise no bid places it.
            </li>
            <li>
              Sellers bid per click on words and categories. The highest bids take the places, one
              per seller; each pays the next bid below it, at least ₹2, and only for a click we
              count: one per shopper and product a day, never a crawler&apos;s.
            </li>
            <li>
              Paying never changes the order of the results, which seller you are offered for a
              product, or any rating or review. Our team reviews every campaign before it runs and
              can stop it at once.
            </li>
          </ul>
        ),
      },
      {
        // reviews (R1, R3, R6)
        id: 'reviews',
        heading: 'Ratings and reviews',
        body: (
          <>
            <ul>
              <li>
                Only the customer of a finished job, project or delivered order can review it, once.
              </li>
              <li>A rating is the average of published reviews. Reviews are shown newest first.</li>
              <li>
                We publish every review as written unless it breaks one of these rules, and never
                hold one back for a low rating:
              </li>
            </ul>
            <dl className={TERMS.list}>
              {Object.entries(criteria('en')).map(([key, { title, text }]) => (
                <div key={key}>
                  <dt className={TERMS.term}>{title}</dt>
                  <dd className={TERMS.meaning}>{text}</dd>
                </div>
              ))}
            </dl>
          </>
        ),
      },
      {
        id: 'questions',
        heading: 'Questions',
        body: (
          <p>
            If you think a ranking or a review decision was wrong, write to our Grievance Officer at{' '}
            <a href={`mailto:${brand.support.grievanceOfficer.email}`}>
              {brand.support.grievanceOfficer.email}
            </a>
            .
          </p>
        ),
      },
    ],
  };
};

/** As the shipped brand has it. */
export const ranking = rankingFor(shipped);
