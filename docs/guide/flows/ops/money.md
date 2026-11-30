# Look after the money

**For:** the Finance team, and Ops staff who decide disputed credits.
**App:** Ops, the operations console for the platform's own team.

This guide walks through two parts of the money side of the console: invoice discounting, and a
credit a seller refused. Every step that moves or corrects money is recorded.

## Before you start

- You are signed in to Ops with the **finance** role (see [Sign in and find your way around](sign-in-and-overview.md)).
  Deciding a refused credit needs an Ops or admin role.

## 1. Follow invoice discounting

![The Invoice discounting page, with the Business ID lookup and an empty list of every business's requests](../../images/ops/money/06-follow-invoice-discounting.jpg)

Open **Invoice discounting**. Suppliers can ask a partner lender for an advance against a delivered
invoice; the lender decides and pays them directly, and nothing here moves money.
Under **Every business's requests**, filter by state (such as **Lender offered** or **Paid by the
lender**). Type a business's ID under **Business ID** and click
**Look up** to see its consents too. No request has been made on this platform yet, so the list is
empty here. The lender is a test stand-in until a real one is configured
(see [integrations](../../technical/integrations.md)).

## 2. Decide a credit the seller refused

![The Returns and credits panel of an order, with a shortfall credit refused by the supplier](../../images/ops/money/09-decide-a-credit-the-seller-refused.jpg)

When a buyer reports missing goods and the seller refuses the credit, the order shows **Refused by
the supplier: Ops decide**. Open the order from **Marketplace orders**, read the buyer's claim and
**The supplier's answer**, and write your reasons in **Why (the buyer and the supplier may be
told)**. Then click **Authorise the return** or **Reject the return**.

## 3. The credit is authorised

![The order's Returns and credits panel, with the shortfall credit authorised by Ops and being refunded](../../images/ops/money/10-the-credit-is-authorised.jpg)

The credit shows **Authorised by Ops** and moves to **Being refunded**, so the buyer's credit goes
ahead. Under **Ops' decision** the order keeps your reasons beside **The supplier's answer**, so anyone
can see later what was decided and why.

## What happens next

The lender decides each discounting request, and the buyer's authorised credit is refunded. The
operator guide covers the rest of Finance: reconciliation, manual entries, payouts and commission.

**Related guides**

- [Look after the materials marketplace](marketplace.md)
- [Change how the platform works](platform-settings.md)
- [Offer credit and get paid early](../seller/seller-credit-and-finance.md)
- [The operator guide](../../users/operator.md)
