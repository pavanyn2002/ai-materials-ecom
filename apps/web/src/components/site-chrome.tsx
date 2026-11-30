// The site's chrome (TF-UI-03, re-skinned in TB-02: docs/design/re-skin.md): the sticky header with
// the account menu, the navigation bar under it from `md` (its "More" holds the places the old
// right dock had), the phone's bottom bar and floating action, and the footer, on @brand/site-ui. A
// phone also keeps the menu disclosure that opens without scripts. The name,
// tagline, phone and legal entity are the brand in force (R2-75), read per request. The words are
// in the page's language and links to public pages keep it (R3-02, docs/design/i18n.md §4). What
// the bars offer depends on whether someone is signed in (the session cookie; no call is made),
// and on the edition (editions.md §4.4): a link to a page of a product left out is not offered.
import { policyPath } from '@platform/contracts/policies';
import {
  MenuDisclosure,
  SearchBar,
  SiteFrame,
  SiteFooter as UiSiteFooter,
  SiteHeader as UiSiteHeader,
} from '@brand/site-ui';
import type { ChromeMenuItem, ChromeNavItem } from '@brand/site-ui';
import {
  Bell,
  Calculator,
  CircleHelp,
  FolderOpen,
  Hammer,
  House,
  Layers,
  MapPin,
  Package,
  Phone,
  Receipt,
  ShoppingCart,
  Smartphone,
  Wallet,
  Wrench,
} from 'lucide-react';
import Link from 'next/link';
import { unstable_rethrow } from 'next/navigation';
import type { ReactNode } from 'react';
import type { TranslatorOf } from '../i18n/catalogue';
import { accountNav } from '../i18n/messages/account-nav';
import { publicHome } from '../i18n/messages/public-home';
import { site } from '../i18n/messages/site';
import { localeHref } from '../i18n/routing';
import { getLocale, getT } from '../i18n/server';
import { sessionToken } from '../lib/account/session';
import { runtimeBrand } from '../lib/brand';
import { accountHome, edition, pathOn } from '../lib/edition';
import { SiteBottomBar, SiteFloatingAction, SiteNavBar, SiteProfileMenu } from './chrome-client';
import { SIGN_OUT } from './chrome-ids';
import { CityChip } from './city-chip';
import { LanguageSwitch } from './language-switch';

type SiteT = TranslatorOf<typeof site>;
type AccountT = TranslatorOf<typeof accountNav>;
type HomeT = TranslatorOf<typeof publicHome>;

export const NAV = [
  // Every service and group Ops publish, and R1's CMS pages (services-and-pages.md).
  { href: '/services', label: 'navServices' },
  // The materials shop (docs/design/storefront.md §4).
  { href: '/products', label: 'navMaterials' },
  { href: '/cart', label: 'navCart' },
  { href: '/quick-jobs', label: 'navQuickJobs' },
  { href: '/estimate', label: 'navCost' },
  { href: '/#how', label: 'navPayment' },
] as const;

/** On every page (compliance.md §6; E-Commerce Rules r.4(4), r.5(3)). */
export const POLICY_LINKS = [
  { href: policyPath('privacy'), label: 'privacy' },
  { href: policyPath('terms'), label: 'terms' },
  { href: policyPath('refunds'), label: 'refunds' },
  { href: policyPath('ranking'), label: 'ranking' },
  { href: '/support#grievance', label: 'grievance' },
  // The yearly dark-pattern self-audit (consumer-protection-2026.md CP10).
  { href: '/dark-patterns', label: 'darkPatterns' },
] as const;

const PROJECTS = '/account/projects';
const START_PROJECT = '/account/projects/new';
const INBOX = '/account/notifications/inbox';
/** The shop's pages, which belong to Materials in the bars. */
const SHOP_PATHS = ['/categories', '/collections', '/compare', '/search'];

/** The mark's four tiles in order, the second clay (TF-UI-40; on the tokens). */
// i18n-ignore: class names
const TILES = ['bg-primary-800', 'bg-clay', 'bg-primary-600', 'bg-primary-900'] as const;

/** Four tiles, the second clay: the brand's whole idea in a 22 px square. */
export function TileMark() {
  return (
    <span
      data-ds
      className="inline-grid shrink-0 grid-cols-[repeat(2,10px)] gap-0.5"
      aria-hidden="true"
    >
      {TILES.map((tile) => (
        <i key={tile} className={`size-2.5 rounded-[2px] ${tile}`} />
      ))}
    </span>
  );
}

interface Chrome {
  t: SiteT;
  tAccount: AccountT;
  tHome: HomeT;
  href: (path: string) => string;
  isSignedIn: boolean;
  /** Whether a page (its path before `href`) is part of this edition. */
  isOn: (path: string) => boolean;
  /** Where "Your account" lands: the projects, or the orders without Projects. */
  account: string;
}

/** An item with the page it leads to, before `href` adds the language. */
type Placed<T> = T & { path: string };

/** The items whose page is part of this edition, as the bars take them. */
function inEdition<T>(chrome: Chrome, items: readonly Placed<T>[]): T[] {
  return items
    .filter((item) => chrome.isOn(item.path))
    .map(({ path: _path, ...item }) => item as T);
}

/** The navigation bar: the customer's places, then the shop's. */
function navItems(chrome: Chrome): ChromeNavItem[] {
  const { t, href, isSignedIn } = chrome;
  return inEdition<ChromeNavItem>(chrome, [
    { path: '/', id: 'home', href: href('/'), label: t('navHome'), icon: <House />, exact: true },
    {
      path: '/services',
      id: 'services',
      href: href('/services'),
      label: t('navServices'),
      icon: <Wrench />,
    },
    ...(isSignedIn
      ? [
          {
            path: PROJECTS,
            id: 'projects',
            href: PROJECTS,
            label: t('navProjects'),
            icon: <Layers />,
          },
        ]
      : []),
    {
      path: '/products',
      id: 'materials',
      href: href('/products'),
      label: t('navMaterials'),
      icon: <Package />,
      also: SHOP_PATHS.map(href),
    },
    {
      path: '/quick-jobs',
      id: 'jobs',
      href: href('/quick-jobs'),
      label: t('navQuickJobs'),
      icon: <Hammer />,
    },
    ...(isSignedIn
      ? [{ path: INBOX, id: 'inbox', href: INBOX, label: t('navInbox'), icon: <Bell /> }]
      : [
          {
            path: '/estimate',
            id: 'cost',
            href: href('/estimate'),
            label: t('navCost'),
            icon: <Calculator />,
          },
        ]),
  ]);
}

/** The phone's bar: the same five places for everyone. */
function barItems(chrome: Chrome): ChromeNavItem[] {
  const { t, href } = chrome;
  return inEdition<ChromeNavItem>(chrome, [
    { path: '/', id: 'home', href: href('/'), label: t('navHome'), icon: <House />, exact: true },
    {
      path: '/services',
      id: 'services',
      href: href('/services'),
      label: t('navServices'),
      icon: <Wrench />,
    },
    { path: PROJECTS, id: 'projects', href: PROJECTS, label: t('navProjects'), icon: <Layers /> },
    {
      path: '/products',
      id: 'materials',
      href: href('/products'),
      label: t('navMaterials'),
      icon: <Package />,
      also: SHOP_PATHS.map(href),
    },
    { path: INBOX, id: 'inbox', href: INBOX, label: t('navInbox'), icon: <Bell /> },
  ]);
}

/** Behind the bar's "More": the cart, payment and help, and the address book once signed in. */
function moreItems(chrome: Chrome): ChromeNavItem[] {
  const { t, href, isSignedIn } = chrome;
  return inEdition<ChromeNavItem>(chrome, [
    ...(isSignedIn
      ? [
          {
            path: '/account/addresses',
            id: 'addresses',
            href: '/account/addresses',
            label: t('navAddresses'),
            icon: <MapPin />,
          },
        ]
      : []),
    {
      path: '/cart',
      id: 'cart',
      href: href('/cart'),
      label: t('navCart'),
      icon: <ShoppingCart />,
    },
    { path: '/#how', id: 'payment', href: href('/#how'), label: t('navPayment'), icon: <Wallet /> },
    {
      path: '/support',
      id: 'help',
      href: href('/support'),
      label: t('helpAndComplaints'),
      icon: <CircleHelp />,
    },
  ]);
}

function profileItems(chrome: Chrome): ChromeMenuItem[] {
  const { t, tAccount, href, isSignedIn } = chrome;
  if (!isSignedIn) {
    return [{ id: 'sign-in', label: t('signIn'), href: '/account/sign-in' }];
  }
  const on = (path: string) => chrome.isOn(path);
  return [
    ...(on(PROJECTS)
      ? [{ id: 'projects', label: tAccount('projects'), href: PROJECTS, icon: <FolderOpen /> }]
      : []),
    ...(on('/account/jobs')
      ? [{ id: 'jobs', label: tAccount('jobs'), href: '/account/jobs', icon: <Hammer /> }]
      : []),
    ...(on('/account/orders')
      ? [{ id: 'orders', label: tAccount('orders'), href: '/account/orders', icon: <Package /> }]
      : []),
    {
      id: 'statement',
      label: tAccount('statement'),
      href: '/account/statement',
      icon: <Receipt />,
    },
    { id: 'inbox', label: tAccount('inbox'), href: INBOX, icon: <Bell /> },
    {
      id: 'addresses',
      label: t('navAddresses'),
      href: '/account/addresses',
      icon: <MapPin />,
    },
    { id: 'help', label: t('helpAndComplaints'), href: href('/support'), icon: <CircleHelp /> },
    {
      id: 'security',
      label: tAccount('security'),
      href: '/account/security',
      icon: <Smartphone />,
    },
    { id: SIGN_OUT, label: tAccount('signOut') },
  ];
}

/**
 * Whether a session cookie is present (the pages check the session itself); false where the frame
 * renders outside a request (unit tests of pages). Next's own signals are rethrown.
 */
async function hasSession(): Promise<boolean> {
  try {
    return Boolean(await sessionToken());
  } catch (error) {
    unstable_rethrow(error);
    return false;
  }
}

async function chromeFor(): Promise<Chrome> {
  const [t, tAccount, tHome, locale, isSignedIn, view] = await Promise.all([
    getT(site),
    getT(accountNav),
    getT(publicHome),
    getLocale(),
    hasSession(),
    edition(),
  ]);
  return {
    t,
    tAccount,
    tHome,
    href: (path) => localeHref(locale, path),
    isSignedIn,
    isOn: (path) => pathOn(view, path),
    account: accountHome(view),
  };
}

/**
 * The header's search: the shop's, or the services' where the shop is not part of the edition
 * (editions.md §4.4); none where neither is.
 */
function HeaderSearch({ chrome }: { chrome: Chrome }) {
  const { t, tHome, href } = chrome;
  const isShop = chrome.isOn('/search');
  if (!isShop && !chrome.isOn('/services')) return null;
  return (
    <SearchBar
      action={href(isShop ? '/search' : '/services')}
      id="site-search"
      label={isShop ? t('searchLabel') : tHome('searchLabel')}
      placeholder={isShop ? t('searchPlaceholder') : tHome('searchPlaceholder')}
      className="hidden w-72 lg:flex"
    />
  );
}

/** The header alone, as a page outside the shell (and the unit tests) render it. */
export async function SiteHeader() {
  return <Header chrome={await chromeFor()} />;
}

/** The footer alone. */
export async function SiteFooter() {
  return <Footer chrome={await chromeFor()} />;
}

async function Header({ chrome, hasCity = true }: { chrome: Chrome; hasCity?: boolean }) {
  const brand = await runtimeBrand();
  const { t, href } = chrome;
  const menu: ChromeNavItem[] = [
    ...NAV.filter((item) => chrome.isOn(item.href)).map((item) => ({
      id: item.href,
      href: href(item.href),
      label: t(item.label),
    })),
    { id: 'account', href: chrome.account, label: t('yourAccount') },
  ];
  return (
    <UiSiteHeader
      brand={
        <Link
          href={href('/')}
          className="flex items-center gap-2 font-heading text-lg font-bold whitespace-nowrap text-brand-ink"
        >
          <TileMark />
          {brand.names.product}
        </Link>
      }
    >
      <HeaderSearch chrome={chrome} />
      {/* The city chooser (cities.md §4.4). */}
      {hasCity ? <CityChip /> : null}
      <a
        className="hidden min-h-10 items-center rounded-control bg-signal px-4 text-sm font-medium whitespace-nowrap text-on-signal outline-none hover:bg-signal-hover focus-visible:ring-3 focus-visible:ring-focus-ring md:inline-flex"
        href={`tel:${brand.support.phone}`}
      >
        {t('talkToUs')}
      </a>
      <MenuDisclosure
        label={t('menu')}
        navLabel={t('menuNav')}
        items={menu}
        link={Link}
        className="md:hidden"
      />
      <SiteProfileMenu label={t('yourAccount')} items={profileItems(chrome)} />
    </UiSiteHeader>
  );
}

const footerLink =
  'hover:text-brand-ink focus-visible:ring-focus-ring inline-flex min-h-9 items-center rounded-sm outline-none focus-visible:ring-3';

async function Footer({ chrome }: { chrome: Chrome }) {
  const brand = await runtimeBrand();
  const { t, tAccount, href } = chrome;
  const label = (key: (typeof NAV)[number]['label']) => t(key);
  /** A column's links that are part of the edition; the account's keep their own paths. */
  const linksOn = (links: { path: string; label: string }[]) =>
    links
      .filter((link) => chrome.isOn(link.path))
      .map((link) => ({
        href: link.path.startsWith('/account/') ? link.path : href(link.path),
        label: link.label,
      }));
  return (
    <UiSiteFooter
      link={Link}
      brand={brand.names.product}
      tagline={brand.copy.tagline}
      contact={
        <>
          <a
            href={`mailto:${brand.email.supportAddress}`}
            className={`font-medium text-signal-ink ${footerLink}`}
          >
            {brand.email.supportAddress}
          </a>
          <a href={`tel:${brand.support.phone}`} className={footerLink}>
            {brand.support.phone}
          </a>
          {/* The page's language (R3-02, i18n.md §4): in the footer, on every page. */}
          <LanguageSwitch />
        </>
      }
      columns={[
        {
          title: t('navServices'),
          links: linksOn([
            { path: '/services', label: label('navServices') },
            { path: '/quick-jobs', label: label('navQuickJobs') },
            { path: '/estimate', label: label('navCost') },
            { path: '/#how', label: label('navPayment') },
          ]),
        },
        {
          title: t('navMaterials'),
          links: linksOn([
            { path: '/products', label: label('navMaterials') },
            { path: '/cart', label: label('navCart') },
          ]),
        },
        {
          title: t('yourAccount'),
          links: linksOn([
            { path: PROJECTS, label: tAccount('projects') },
            { path: '/account/orders', label: tAccount('orders') },
            { path: INBOX, label: tAccount('inbox') },
          ]),
        },
        {
          title: t('helpAndComplaints'),
          links: linksOn([
            { path: '/support', label: t('helpAndComplaints') },
            { path: '/about', label: t('navAbout') },
            { path: '/calculator', label: t('navCalculator') },
            { path: '/cities', label: t('cities') },
          ]),
        },
      ].filter((column) => column.links.length > 0)}
      legal={
        <>
          <p>
            {brand.legal.entityName} ·{' '}
            <a href={`tel:${brand.support.phone}`} className={footerLink}>
              {brand.support.phone}
            </a>
          </p>
          <nav aria-label={t('policies')}>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {POLICY_LINKS.map((item) => (
                <li key={item.href}>
                  <Link href={href(item.href)} className={footerLink}>
                    {t(item.label)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </>
      }
    />
  );
}

/**
 * A page inside the site's chrome. The signed-in area passes `isAccount`: it ends at its content
 * as a work screen does, with no footer, and its header has no city chooser (the city is
 * for browsing; a request or an order asks for its own).
 */
export async function SiteShell({
  children,
  isAccount = false,
}: {
  children: ReactNode;
  isAccount?: boolean;
}) {
  const chrome = await chromeFor();
  const brand = await runtimeBrand();
  const { t } = chrome;
  return (
    <SiteFrame
      header={<Header chrome={chrome} hasCity={!isAccount} />}
      nav={
        <SiteNavBar
          items={navItems(chrome)}
          label={t('mainNav')}
          more={{ label: t('moreNav'), items: moreItems(chrome) }}
        />
      }
      hasBottomBar
      footer={isAccount ? null : <Footer chrome={chrome} />}
      overlays={
        <>
          <SiteBottomBar items={barItems(chrome)} label={t('shortcutsNav')} />
          <SiteFloatingAction
            label={t('talkToUs')}
            items={[
              {
                id: 'call',
                label: t('callUs'),
                href: `tel:${brand.support.phone}`,
                icon: <Phone />,
              },
              ...(chrome.isOn(START_PROJECT)
                ? [{ id: 'start', label: t('startProject'), href: START_PROJECT, icon: <Layers /> }]
                : []),
              {
                id: 'help',
                label: t('helpAndComplaints'),
                href: chrome.href('/support'),
                icon: <CircleHelp />,
              },
            ]}
          />
        </>
      }
    >
      {children}
    </SiteFrame>
  );
}
