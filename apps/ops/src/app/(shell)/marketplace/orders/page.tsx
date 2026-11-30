import { redirect } from 'next/navigation';

/** The orders list lives with the exceptions board. */
export default function MarketplaceOrdersPage() {
  redirect('/marketplace');
}
