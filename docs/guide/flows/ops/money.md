# Look after the money

**For:** the Finance team, and Ops staff who decide disputed credits.
**App:** Ops, the operations console for the platform's own team.

This guide walks through three parts of the money side of the console: manual entries that a second
person approves, invoice discounting, and a credit a seller refused. Every step that moves or
corrects money is recorded.

## Before you start

- You are signed in to Ops with the **finance** role (see [Sign in and find your way around](sign-in-and-overview.md)).
  Deciding a refused credit needs an Ops or admin role.
- For an approval, a second member of Finance must be available: nobody can approve their own entry.

## 1. Propose a manual entry

![The Propose an entry form filled in for bank charges, with a debit line and a credit line that balance](../../images/ops/money/04-propose-a-manual-entry.jpg)

A manual entry corrects the books by hand. Open **Manual entries**, and under **Propose an entry**
choose the **Kind**, write a **Description**, and fill in each line's account with a debit or a
credit. The debits and credits must add up to the same amount, or the entry is refused. Click
**Propose entry**.

## 2. Another person approves it

![The Approvals page showing the entry as Waiting for another person](../../images/ops/money/05-another-person-approves-it.jpg)

Open **Approvals** to see the entry. Because you proposed it, it shows **Waiting for another
person** and there is no **Approve** button for you. A second member of Finance approves or rejects
it; nothing posts to the books until then.

## 3. Follow invoice discounting

![The Invoice discounting page, with the Business ID lookup and an empty list of every business's requests](../../images/ops/money/06-follow-invoice-discounting.jpg)

Open **Invoice discounting**. Suppliers can ask a partner lender for an advance against a delivered
invoice; the lender decides and pays them directly, and nothing here moves money.
Under **Every business's requests**, filter by state (such as **Lender offered** or **Paid by the
lender**). Type a business's ID under **Business ID** and click
**Look up** to see its consents too. No request has been made on this platform yet, so the list is
empty here. The lender is a test stand-in until a real one is configured
(see [integrations](../../technical/integrations.md)).

## 4. Decide a credit the seller refused

![The Returns and credits panel of an order, with a shortfall credit refused by the supplier](../../images/ops/money/09-decide-a-credit-the-seller-refused.jpg)

When a buyer reports missing goods and the seller refuses the credit, the order shows **Refused by
the supplier: Ops decide**. Open the order from **Marketplace orders**, read the buyer's claim and
**The supplier's answer**, and write your reasons in **Why (the buyer and the supplier may be
told)**. Then click **Authorise the return** or **Reject the return**.

## 5. The credit is authorised

![The order's Returns and credits panel, with the shortfall credit authorised by Ops and being refunded](../../images/ops/money/10-the-credit-is-authorised.jpg)

The credit shows **Authorised by Ops** and moves to **Being refunded**, so the buyer's credit goes
ahead. Under **Ops' decision** the order keeps your reasons beside **The supplier's answer**, so anyone
can see later what was decided and why.

## What happens next

Once a second person approves the manual entry it posts to the books. The lender decides each
discounting request, and the buyer's authorised credit is refunded. The operator guide covers the
rest of Finance: reconciliation, payouts and commission.

**Related guides**

- [Look after the materials marketplace](marketplace.md)
- [Change how the platform works](platform-settings.md)
- [Offer credit and get paid early](../seller/seller-credit-and-finance.md)
- [The operator guide](../../users/operator.md)
