// Submit a draft party for review on its behalf (network.md §3; ops-projects-catalogue.md, FS-05).
// Shown to `network:manage` holders while the party is a draft. A server component.
import { HINT } from '../../../../../components/ds';
import { Button, Card } from '../../../../../components/kit';
import { submitParty } from './submit-action';

export function SubmitCard({ orgId }: { orgId: string }) {
  return (
    <Card id="submit" title="Submit for review">
      <p className={HINT}>
        For a business Ops onboard. Its details must be complete, its PAN verified, and its GSTIN
        verified or its declaration given. Whoever submits it cannot approve it: another person
        decides.
      </p>
      <form action={submitParty}>
        <input type="hidden" name="orgId" value={orgId} />
        <Button type="submit">Submit for review</Button>
      </form>
    </Card>
  );
}
