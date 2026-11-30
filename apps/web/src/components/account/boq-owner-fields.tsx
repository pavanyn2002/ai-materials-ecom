// The business (and site) a BOQ form makes its BOQ for (docs/design/boq.md B11), as hidden fields;
// nothing for the customer's own. No hooks, so server and client forms share it.
import type { BoqOwnerChoice } from '../../lib/account/boq-owners';

export function OwnerFields({ owner }: { owner: BoqOwnerChoice | null }) {
  if (!owner) return null;
  return (
    <>
      <input type="hidden" name="orgId" value={owner.orgId} />
      {owner.contextId ? <input type="hidden" name="contextId" value={owner.contextId} /> : null}
    </>
  );
}
