import { redirect } from 'next/navigation';

/** The catalogue opens on its products. */
export default function CataloguePage() {
  redirect('/catalogue/products');
}
