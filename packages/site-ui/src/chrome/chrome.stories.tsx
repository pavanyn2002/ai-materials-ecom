// The chrome in its designed states (TF-UI-03; TB-02's re-skin; ADR-0025 D7). The same stories run
// as tests through composeStories, and the visual run screenshots them at 390 and 1440 px.
import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  Bell,
  Briefcase,
  CircleHelp,
  FolderOpen,
  Hammer,
  House,
  IndianRupee,
  Layers,
  MapPin,
  Package,
  Phone,
  ShoppingCart,
  Wrench,
} from 'lucide-react';
import { ConsoleLayout } from './console';
import { FloatingAction, ProfileMenu } from './menus';
import type { ChromeNavItem } from './nav';
import { MenuDisclosure, SearchBar, SiteFrame, SiteHeader } from './site-header';
import { MobileBottomBar, SiteNav } from './site-nav';
import { SiteFooter } from './site-footer';

const meta: Meta = { title: 'Site UI/Chrome', parameters: { layout: 'fullscreen' } };
export default meta;
type Story = StoryObj;

const MAIN: ChromeNavItem[] = [
  { id: 'home', href: '#home', label: 'Home', icon: <House />, exact: true },
  { id: 'services', href: '#services', label: 'Services', icon: <Wrench /> },
  { id: 'projects', href: '#projects', label: 'Projects', icon: <Layers /> },
  { id: 'materials', href: '#materials', label: 'Materials', icon: <Package /> },
  { id: 'jobs', href: '#jobs', label: 'Quick jobs', icon: <Hammer /> },
  {
    id: 'inbox',
    href: '#inbox',
    label: 'Inbox',
    icon: <Bell />,
    badge: { text: '3', label: '3 unread' },
  },
];

const MORE: ChromeNavItem[] = [
  { id: 'addresses', href: '#addresses', label: 'Addresses', icon: <MapPin /> },
  { id: 'cart', href: '#cart', label: 'Cart', icon: <ShoppingCart /> },
  { id: 'help', href: '#help', label: 'Help and complaints', icon: <CircleHelp /> },
];

const Brand = () => (
  <a href="#home" className="font-heading text-brand-ink text-lg font-bold">
    Site works
  </a>
);

export const Site: Story = {
  render: () => (
    <SiteFrame
      header={
        <SiteHeader brand={<Brand />}>
          <SearchBar
            action="#search"
            id="story-search"
            label="Search materials"
            placeholder="Search tiles, paint, fittings"
            className="hidden w-72 lg:flex"
          />
          <MenuDisclosure label="Menu" navLabel="Menu" items={MAIN} className="md:hidden" />
          <ProfileMenu
            label="Your account"
            className="hidden md:grid"
            items={[
              { id: 'projects', label: 'Your projects', href: '#projects', icon: <FolderOpen /> },
              {
                id: 'inbox',
                label: 'Inbox',
                href: '#inbox',
                icon: <Bell />,
                badge: { text: '3', label: '3 unread' },
              },
              { id: 'sign-out', label: 'Sign out' },
            ]}
          />
        </SiteHeader>
      }
      nav={
        <SiteNav
          items={MAIN}
          activeId="projects"
          label="Main"
          more={{ label: 'More', items: MORE }}
        />
      }
      hasBottomBar
      overlays={
        <>
          <MobileBottomBar items={MAIN.slice(0, 5)} activeId="projects" label="Shortcuts" />
          <FloatingAction
            label="Talk to us"
            items={[
              { id: 'call', label: 'Call us', href: 'tel:+910000000000', icon: <Phone /> },
              { id: 'help', label: 'Help and complaints', href: '#help', icon: <CircleHelp /> },
            ]}
          />
        </>
      }
      footer={
        <SiteFooter
          brand="Site works"
          tagline="Renovation by checked vendors, paid one milestone at a time."
          contact={<a href="mailto:help@example.com">help@example.com</a>}
          columns={[
            {
              title: 'Work with us',
              links: [
                { href: '#services', label: 'Services' },
                { href: '#jobs', label: 'Quick jobs' },
              ],
            },
            {
              title: 'Shop',
              links: [
                { href: '#materials', label: 'Materials' },
                { href: '#cart', label: 'Cart' },
              ],
            },
          ]}
          legal={<p>Example Builders Private Limited</p>}
        />
      }
    >
      <div data-ds className="text-ink mx-auto max-w-3xl p-6">
        <h1 className="font-heading text-3xl font-bold">Your projects</h1>
        <p className="text-ink-muted mt-3">Kitchen renovation, milestone 2 of 4 funded.</p>
      </div>
    </SiteFrame>
  ),
};

export const Console: Story = {
  render: () => (
    <ConsoleLayout
      brand={<Brand />}
      navLabel="Ops modules"
      menuLabel="Open the menu"
      closeLabel="Close"
      activeId="payouts"
      sections={[
        {
          title: 'Work',
          items: [
            { id: 'projects', href: '#projects', label: 'Projects', icon: <Briefcase /> },
            { id: 'empty', href: '#empty', label: 'Leads' },
          ],
        },
        {
          title: 'Finance',
          items: [{ id: 'payouts', href: '#payouts', label: 'Payouts', icon: <IndianRupee /> }],
        },
        { title: 'Admin', items: [] },
      ]}
      footer="Environment: staging"
      header={
        <SearchBar
          action="#search"
          id="console-search"
          label="Search users and organisations"
          placeholder="Search users and organisations"
          className="max-w-md"
        />
      }
      mainClassName="p-6"
    >
      <div data-ds>
        <h1 className="font-heading text-ink text-2xl font-semibold">Payouts</h1>
        <p className="text-ink-muted mt-2">Twelve payouts wait for a second approval.</p>
      </div>
    </ConsoleLayout>
  ),
};
