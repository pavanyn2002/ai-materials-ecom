'use server';
// Asking for a missing product (docs/design/buyer-extras.md DL11; FG-13): the form read here,
// core-api checks the link, the category and how many are open; the page comes back with what
// happened.
import { redirect } from 'next/navigation';
import { productRequestFrom } from '../../../../lib/account/buyer-extras';
import { errorCode } from '../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../lib/account/session';

const PAGE = '/account/product-requests';

export async function askForProduct(form: FormData) {
  const customer = await requireCustomer(PAGE);
  const body = productRequestFrom(form);
  if (!body) redirect(`${PAGE}?error=product_request_invalid`);
  const { data, error } = await coreApi(customer.token).POST('/v1/catalogue/product-requests', {
    body,
  });
  redirect(
    data
      ? `${PAGE}?notice=product_requested`
      : `${PAGE}?error=${encodeURIComponent(errorCode(error))}`,
  );
}
