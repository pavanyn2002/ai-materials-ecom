// Where the WhatsApp link lands (docs/design/whatsapp-onboarding.md §6.3): sign in first, then one
// tap claims the application started on WhatsApp. A POST, so a link preview cannot claim it.
// In the app's look (TF-UI-40): one white panel, its one action the panel's width.
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import {
  GATE,
  GATE_PANEL,
  GATE_TITLE,
  GateMark,
  Muted,
  NotDone,
  cn,
  hubCta,
} from '../../../components/ds';
import { runtimeBrand } from '../../../lib/brand';
import { errorText } from '../../../lib/messages';
import { currentUser } from '../../../lib/session';
import { DRAFT_TOKEN } from '../../../lib/whatsapp';
import { claimDraft } from './actions';

export const metadata: Metadata = { title: 'Your application from WhatsApp' };

type Params = Promise<{ token: string }>;
type Search = Promise<Record<string, string | undefined>>;

export default async function WhatsappHandoverPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { token } = await params;
  if (!DRAFT_TOKEN.test(token)) notFound();
  const query = await searchParams;
  const user = await currentUser();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(`/whatsapp/${token}`)}`);
  const brand = await runtimeBrand();
  return (
    <main id="main" data-ds className={GATE}>
      <section className={GATE_PANEL} aria-labelledby="whatsapp-title">
        <GateMark name={brand.names.seller} />
        <h1 id="whatsapp-title" className={GATE_TITLE}>
          Finish your application
        </h1>
        <NotDone text={errorText(query.error)} />
        <Muted>
          We kept what you told us on WhatsApp. Continue to see your business details filled in: you
          check them, add the registered address and send them for review here.
        </Muted>
        <form action={claimDraft}>
          <input type="hidden" name="token" value={token} />
          <button type="submit" className={cn(hubCta('brand', 'lg'), 'w-full')}>
            Continue
          </button>
        </form>
      </section>
    </main>
  );
}
