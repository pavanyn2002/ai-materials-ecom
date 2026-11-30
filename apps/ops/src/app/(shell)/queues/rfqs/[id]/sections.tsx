// The parts of the RFQ page: what the buyer asked for, every seller's bid line by line, and the
// cancel form for an open RFQ.
// In the admin's look (TF-UI-40): each part a card, its table flush with the card's edges.
import { CODE } from '../../../../../components/ds';
import { Badge, Button, Card, EmptyState, TableScroll } from '../../../../../components/kit';
import { rupees } from '../../../../../lib/money';
import {
  BID_STATUS,
  bidLines,
  bidTotalPaise,
  bidValidity,
  type OpsRfq,
} from '../../../../../lib/rfqs';
import { cancelRfq } from './actions';

export function LinesCard({ rfq }: { rfq: OpsRfq }) {
  return (
    <Card title="Lines" description="What the buyer asked for, by catalogue SKU or in words." flush>
      <TableScroll label="RFQ lines">
        <table>
          <caption>RFQ lines</caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Item</th>
              <th scope="col">Category</th>
              <th scope="col" data-align="end">
                Quantity
              </th>
            </tr>
          </thead>
          <tbody>
            {rfq.lines.map((line) => (
              <tr key={line.lineNo}>
                <td className="tabular-nums">{line.lineNo}</td>
                <td>
                  {line.description}
                  {line.variantId && (
                    <p className="mt-0.5">
                      <code className={CODE}>{line.variantId}</code>
                    </p>
                  )}
                </td>
                <td>
                  <code className={CODE}>{line.categoryId}</code>
                </td>
                <td data-align="end" className="whitespace-nowrap">
                  {line.quantity} {line.unit}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </Card>
  );
}

function BidCard({ rfq, bid }: { rfq: OpsRfq; bid: OpsRfq['bids'][number] }) {
  const status = BID_STATUS[bid.status];
  return (
    <Card
      title={bid.sellerName}
      description={`${bidValidity(bid)} · total ${rupees(bidTotalPaise(bid))} before GST${
        bid.note ? ` · Seller’s note: ${bid.note}` : ''
      }`}
      actions={<Badge tone={status.tone}>{status.label}</Badge>}
      flush
    >
      <TableScroll label={`${bid.sellerName}’s bid`}>
        <table>
          <caption>{bid.sellerName}’s bid</caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col" data-align="end">
                Price before GST
              </th>
              <th scope="col">Delivery by</th>
            </tr>
          </thead>
          <tbody>
            {bidLines(rfq, bid).map((line) => (
              <tr key={line.lineNo}>
                <td className="tabular-nums">{line.lineNo}</td>
                <td data-align="end">{line.price}</td>
                <td className="whitespace-nowrap">{line.deliveryBy ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </Card>
  );
}

export function BidsCards({ rfq }: { rfq: OpsRfq }) {
  if (rfq.bids.length === 0) {
    return (
      <Card title="Bids">
        <EmptyState
          title="No bids yet"
          body="Sellers approved for a line’s category see the RFQ in their inbox and bid until it closes."
        />
      </Card>
    );
  }
  return (
    <>
      {rfq.bids.map((bid) => (
        <BidCard key={bid.id} rfq={rfq} bid={bid} />
      ))}
    </>
  );
}

export function CancelCard({ rfq }: { rfq: OpsRfq }) {
  return (
    <Card
      id="cancel"
      title="Cancel"
      description="Only while it is open. Every bid ends with it; the buyer may post a new RFQ."
      className="scroll-mt-6"
    >
      <form action={cancelRfq}>
        <input type="hidden" name="rfqId" value={rfq.id} />
        <Button type="submit" variant="danger">
          Cancel RFQ
        </Button>
      </form>
    </Card>
  );
}
