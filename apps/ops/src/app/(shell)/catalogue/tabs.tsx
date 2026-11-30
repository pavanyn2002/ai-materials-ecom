// The catalogue's own navigation (marketplace-operations.md §1): one module in the shell's, its
// pages here, with the style quiz's photos and terms (style-quiz.md §4: the same team runs them)
// and the visualiser's room scenes (room-visualiser.md §4). Only the tabs of this edition show
// (editions.md §4.4): packages without Projects, the products' tabs without Materials, are not.
import { TabLinks } from '../../../components/tab-links';
import { heldEdition, opsPathOn } from '../../../lib/edition';

const TABS = [
  { key: 'products', label: 'Products', href: '/catalogue/products' },
  { key: 'collections', label: 'Collections', href: '/catalogue/collections' },
  { key: 'categories', label: 'Categories', href: '/catalogue/categories' },
  // Fixed-price standard work (packages.md §5; FS-05).
  { key: 'packages', label: 'Packages', href: '/catalogue/packages' },
  // An anchor seller's range in one file (catalogue.md §4, D16; FS-05).
  { key: 'import', label: 'Load a range', href: '/catalogue/import' },
  { key: 'proposals', label: 'Sellers’ proposals', href: '/catalogue/proposals' },
  // Buyers' requests for missing products, and duplicates to merge (buyer-extras.md §6).
  { key: 'product-requests', label: 'Buyers’ requests', href: '/catalogue/product-requests' },
  { key: 'duplicates', label: 'Duplicates', href: '/catalogue/duplicates' },
  // The listing checks and sellers' words (listing-extraction.md §4).
  { key: 'checks', label: 'Listing checks', href: '/catalogue/checks' },
  { key: 'jargon', label: 'Sellers’ words', href: '/catalogue/jargon' },
  { key: 'style-images', label: 'Style photos', href: '/catalogue/style-images' },
  { key: 'style-terms', label: 'Styles and rooms', href: '/catalogue/style-terms' },
  { key: 'scenes', label: 'Room scenes', href: '/catalogue/scenes' },
] as const;

export function CatalogueTabs({ current }: { current: (typeof TABS)[number]['key'] }) {
  const view = heldEdition();
  return (
    <TabLinks
      label="Catalogue"
      tabs={TABS.filter((tab) => opsPathOn(view, tab.href))}
      current={current}
    />
  );
}
