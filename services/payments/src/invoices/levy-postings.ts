// A levy {Brand} owes against what it posted (adaptability.md §4.2, R3-16): each release whose
// invoices {Brand} issued charge a levy (a s.9(5) supply's) posts it to `levy_payable` under
// `levy:<code>` in the same entry. Reconciliation compares the two per entry and code, both ways,
// so an invoice without its posting and a posting without its invoice each reach Finance. Only
// the release's own `levy:<code>` lines count: a remittance or another hand-made line on the
// account (`remittance`, `adjustment`…) is Finance's paying the levy over, not a posting of it.
// An entry is in the window by either side, and then both sides of it are read whole, so an
// invoice and its posting stamped a moment apart never part at the window's edge.
import type { Tx } from '@platform/outbox';
import { sql } from 'drizzle-orm';

export interface LevyPostingDrift {
  entryId: string;
  holdId: string | null;
  code: string;
  invoicedPaise: bigint;
  postedPaise: bigint;
}

/** Entries in [from, to) whose levy postings and {Brand}'s invoices' levies disagree. */
export async function levyPostingDrift(tx: Tx, from: Date, to: Date): Promise<LevyPostingDrift[]> {
  // The entries either side places in the window: a levied invoice issued, or a levy posted.
  const entries = sql`
    select i.entry_id from invoices i
    where i.issuer_ref is null and i.entry_id is not null and i.levy_paise <> 0
      and i.issued_at >= ${from} and i.issued_at < ${to}
    union
    select p.entry_id from postings p
    where p.account_code = 'levy_payable' and p.line_role like 'levy:%'
      and p.effective_at >= ${from} and p.effective_at < ${to}`;
  const invoiced = await tx.execute<{
    entry_id: string;
    hold_id: string;
    code: string;
    amount: string;
  }>(sql`
    select i.entry_id, i.hold_id, l.value->>'code' as code,
      sum((l.value->>'amountPaise')::bigint)::text as amount
    from invoices i
    cross join lateral jsonb_array_elements(i.levies) as l(value)
    where i.issuer_ref is null and i.levy_paise <> 0 and i.entry_id in (${entries})
    group by i.entry_id, i.hold_id, l.value->>'code'`);
  const posted = await tx.execute<{ entry_id: string; role: string; amount: string }>(sql`
    select p.entry_id, p.line_role as role, (-sum(p.amount_paise))::text as amount
    from postings p
    where p.account_code = 'levy_payable' and p.line_role like 'levy:%'
      and p.entry_id in (${entries})
    group by p.entry_id, p.line_role`);
  const byKey = new Map<string, LevyPostingDrift>();
  const keyOf = (entryId: string, code: string) => `${entryId}|${code}`;
  for (const r of invoiced.rows) {
    byKey.set(keyOf(r.entry_id, r.code), {
      entryId: r.entry_id,
      holdId: r.hold_id,
      code: r.code,
      invoicedPaise: BigInt(r.amount),
      postedPaise: 0n,
    });
  }
  for (const r of posted.rows) {
    const code = r.role.replace(/^levy:/, '');
    const seen = byKey.get(keyOf(r.entry_id, code)) ?? {
      entryId: r.entry_id,
      holdId: null,
      code,
      invoicedPaise: 0n,
      postedPaise: 0n,
    };
    byKey.set(keyOf(r.entry_id, code), { ...seen, postedPaise: BigInt(r.amount) });
  }
  return [...byKey.values()]
    .filter((d) => d.invoicedPaise !== d.postedPaise)
    .sort((a, b) => keyOf(a.entryId, a.code).localeCompare(keyOf(b.entryId, b.code)));
}
