# Rental deposits

What to do when an equipment hire's deposit goes wrong: paid but not seen, a refund that did not arrive, a disputed damage claim, or a retained amount waiting for the owner. Severity, contacts and escalation are in [README.md](README.md); the [money rules](incident-response.md#money-rules) apply to every step.

**How it works.** A renter books a machine; when a deposit is due, Payments opens a hold for it and the booking waits in `awaiting_deposit` (TX-06, [equipment-rental.md](../design/equipment-rental.md)). The deposit is the only money {Brand} holds for a hire: the rent is settled between the parties (Q1). At the return the owner may claim damage up to the deposit; the rest is refunded. Every money call carries a key made from the booking (`rental-deposit:<booking>`, `rental-refund:cancel:<booking>`, `rental-refund:settle:<booking>`), so a retry never moves money twice (I5). Nothing runs in the background: a booking is reconciled with Payments whenever someone reads it (§7).

## Who acts

| Who | Does | Where |
|---|---|---|
| The machine's owner (`org:rentals:manage`) | Confirms, cancels, records the handover and the return, claims damage, settles an unanswered claim | Seller Hub `/rentals`, `/rentals/bookings/<id>` |
| The renter | Pays the deposit, cancels before the hire, accepts or disputes a claim | Web `/account/rentals/<id>` |
| Ops with `commerce:claims:resolve` | Decide a disputed claim: all back, the claim kept, or a split up to the deposit | Ops `/marketplace/rentals/<id>` |
| Support (`commerce:read`) | Reads bookings and disputes; answers both sides | Ops `/marketplace/rentals` |
| Finance | Refunds that failed; the retained amounts owed to owners | Ops `/finance/holds/<holdId>`, `/finance/payouts` |
| On-call engineer | Payments down or answering 503 | [on-call.md](on-call.md) |

A booking's site address and note are personal data: Ops see them on the booking, never paste them into a ticket or the incident record (I8).

## Paid, but the booking still waits or has expired

**Symptoms.** The renter says they paid; the booking shows `awaiting_deposit`, or `expired`, or says the deposit could not be checked.

**Checks.**
1. Open the booking in Ops (`/marketplace/rentals/<id>`) or ask either party to open it: the read asks Payments and moves the booking.
2. "Could not be checked" means Payments did not answer. `errors payments 30m`, and the 5xx alarm for payments.
3. The deposit's time to pay is the shorter of `rentals.deposits.due_hours` (24) and Payments' own life of a payment (about 30 minutes): a renter who left the checkout open too long may have paid into an intent already given up.

**Steps.**
- **Paid in time:** the read confirms the booking. Nothing else to do.
- **Paid after its time:** the read confirms it if the units are still free; if they were booked meanwhile, the booking expires and the whole deposit is refunded under `rental-refund:cancel:<booking>` (I2, I4). Tell the renter which happened.
- **Payments down:** wait and read again; nothing is lost while it is down. Never mark a deposit paid by hand or take it another way.

**Rollback.** None needed: every step is decided again on the next read.

## A refund did not arrive

**Symptoms.** A cancelled, expired or settled booking; the renter says the deposit (or its unclaimed part) never came back.

**Checks.**
- The booking's deposit panel: held, refunded and retained amounts. Refunded plus retained never exceeds what was held (I4).
- The hold at Ops `/finance/holds/<holdId>`: its refund and the provider's state. The hold's purpose is `order`, with the booking's `rqb_…` id as its reference (Q2).
- A step whose refund failed did not happen: the booking stays where it was (§3).

**Steps.**
- **Refund done at Payments:** give the renter the refund reference and the provider's usual time for it to reach their account.
- **Refund failed, booking not moved:** once Payments answers again, the owner or the renter repeats the step (cancel or settle). The same key is sent, so it refunds once.
- **Refund instructed but stuck at the provider:** follow the Razorpay playbook ([on-call.md](on-call.md#razorpay-down-or-webhooks-late)).
- Never refund a deposit by bank transfer or from another hold.

**Rollback.** A refund cannot be taken back. If one went to the renter in error, the owner's claim against the renter is theirs, off the platform.

## A damage claim is disputed

**Symptoms.** A booking in `disputed`, at the top of Ops `/marketplace/rentals`.

**Checks.** The return record (condition, hours run, photos counted), the owner's claim and words, the renter's dispute, and the handover record to compare the machine's state when it went out.

**Steps.**
1. Ops with `commerce:claims:resolve` decide on the booking's page: all back to the renter, the claim kept, or a split, never more than the deposit (I9). Write the reason plainly: both sides read it.
2. The settlement refunds the deposit less the decided amount under `rental-refund:settle:<booking>`.
3. There is no second person on a decided amount yet (§7). **Owner:** set an amount above which a second Ops member reads the decision before it is sent; until then, ask for that read on any large claim.

**Rollback.** A decision is final in the platform; it settles at once. A wrong decision is corrected between the parties, with Support's help, not by a second refund.

## A retained amount waits for the owner

**Symptoms.** A settled booking with a retained amount (an accepted, unanswered or decided claim); the owner asks when it is paid.

**Facts.** Paying a retained deposit to the owner is not built (§1, §7): the amount stays in the hold for Finance. **Owner and Finance:** decide how it is paid (with GST on the hire, commission and TDS, §7 "Left") before switching rentals on for real owners.

**Steps.** Until that is decided, Finance keeps a list of settled bookings with a retained amount (Ops `/marketplace/rentals`, state settled) and tells each owner the amount is held for them.

## Stopping rentals

Turn `rentals.hire.enabled` off for one owner (scope `party:<owner org>`) or for everyone (default). Nothing new is listed or booked; every booking already made can still be finished, so deposits still end as a refund or a retained amount (I1).
