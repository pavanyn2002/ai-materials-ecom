// After the claim: the business this session works for is chosen (signing in or picking one on
// /setup keeps this path), then the business details open filled from the draft.
import { notFound, redirect } from 'next/navigation';
import { requireSeller } from '../../../../lib/session';
import { DRAFT_ID } from '../../../../lib/whatsapp';

export default async function WhatsappDraftPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!DRAFT_ID.test(id)) notFound();
  await requireSeller(`/whatsapp/draft/${id}`);
  redirect(`/onboarding?draft=${id}#business`);
}
