# Look after the materials marketplace

**For:** the platform's catalogue and marketplace operations team.
**App:** Ops, the operations console for the platform's own team.

Keep the materials shop honest and tidy, and make sure no order problem is left without an owner.
This guide shows how to take down a seller's offer that breaks the rules, build a collection that
fills itself, and work a failed delivery from the orders board to resolved.

## Before you start

- You are signed in to the console (see [Sign in and find your way around](sign-in-and-overview.md))
  with a role that may manage the catalogue and orders.
- Sellers have listed products and customers have placed orders (see
  [List and promote your products](../seller/seller-list-and-promote.md) and
  [Buy materials](../web/buy-materials.md)).

## 1. Open a product and its sellers’ offers

![A product's page showing its details, quality score, variants, warranty, and every seller's offer with price and stock](../../images/ops/marketplace/01-open-a-product-and-its-sellers-offers.jpg)

Search for the product by its exact SKU and click it. Its page shows the product as customers see
it, what stops it being published, its quality score, its variants and its warranty. At the foot,
under **Sellers’ offers**, is every seller's offer of it with price and stock; scroll the offers
table sideways to reach the **Take down** button.

## 2. Take down an offer that breaks the rules

![The Sellers' offers table with the offer marked Taken down, the reason given, and a Restore button](../../images/ops/marketplace/02-take-down-an-offer-that-breaks-the-rules.jpg)

Beside the offer, write why you are taking it down (for example, a price far above the MRP on the
box) and click **Take down**. Customers stop seeing it at once, and the seller sees the reason.
When the seller has fixed it, click **Restore**.

## 3. Make a collection by rule

![The New collection form set to Smart (by rule), with a category, a brand, how many to show and the Tiles page ticked](../../images/ops/marketplace/03-make-a-collection-by-rule.jpg)

Open **Collections** and click **New collection**. Give it a **Slug** and a **Title**, then choose
**Smart (by rule)**: pick a **Category**, any **Brands** and **How many to show**, and the
storefront lists the matching products that are in stock. Under **Category pages**, tick where it
should appear, then click **Create collection**.

## 4. Publish the collection

![The collection's page after publishing, with its state shown as Published](../../images/ops/marketplace/04-publish-the-collection.jpg)

A new collection is saved as a draft. Click **Publish** and it shows on the storefront and on the
category pages you chose. **Unpublish** takes it off again; **Archive** puts it away for good.

## 5. See every collection

![The Collections list, showing one published collection filled by rule, up to 8, on the Tiles page](../../images/ops/marketplace/05-see-every-collection.jpg)

The **Collections** list shows each collection, its state and how it is filled: a fixed list of
products you chose, or a rule and how many it shows. It also shows which pages each one appears
on.

## 6. Watch the orders board

![The Marketplace orders board, with one failed delivery and the carrier's note, above all marketplace orders](../../images/ops/marketplace/06-watch-the-orders-board.jpg)

Open **Marketplace orders**. The board groups the orders that need a person by kind, oldest first,
such as late acceptance or failed deliveries, with what the carrier reported. Below them is every
marketplace order.

## 7. Pick up an exception nobody owns

![The Order exceptions queue filtered to open failed deliveries nobody owns](../../images/ops/marketplace/07-pick-up-an-exception-nobody-owns.jpg)

Every order problem opens an exception. Click **Exception workspace**, set **Owner** to
**Nobody’s yet** and **Kind** to the problem, and click **Filter** to find the ones waiting for
someone. Click an exception to open it.

## 8. Take it and answer with the next step

![The Answer it box on a failed delivery, with the next step Arrange a redelivery and a note of the call](../../images/ops/marketplace/08-take-it-and-answer-with-the-next-step.jpg)

Click **Take it** so everyone knows it is yours. Then click **Answer**, choose the **Next step**,
write who you called and what was agreed in the note, and click **Save the answer**. Answering
stops the first deadline; the exception must still be resolved by its second.

## 9. Resolve it with the evidence

![The exception marked Resolved, with the owner's note, how it was resolved and the evidence](../../images/ops/marketplace/09-resolve-it-with-the-evidence.jpg)

When the problem is fixed, click **Resolve**. Choose **How it was resolved** and write what shows
it under **Evidence (what closed it)**, then click **Resolve**. The exception leaves the open
queue and keeps its full history.

## 10. Keep notes on the order

![The order's page with its exception, lines, shipment, tracking, delivery, handovers, money and Ops' notes](../../images/ops/marketplace/10-keep-notes-on-the-order.jpg)

The order's page shows its exceptions, lines, shipment and tracking, delivery, handovers, money and
documents. Whenever you speak to the customer or the seller, write it under **Add a note** and
click **Add note**. Notes are only for the team; customers and sellers never see them. In this
version the carrier is a test stand-in until a real one is configured (see
[integrations](../../technical/integrations.md)).

## What happens next

The carrier tries the delivery again. If it fails again or comes back, the order is cancelled and
refunded.

**Related guides**

- [Buy materials](../web/buy-materials.md)
- [Sell and ship your orders](../seller/seller-sell.md)
- [Look after the money](money.md)
- [The operator guide](../../users/operator.md)
