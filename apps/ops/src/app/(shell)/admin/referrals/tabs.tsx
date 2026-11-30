// Referrals' own navigation (growth.md §4): one module in the shell's, two pages here.
import { TabLinks } from '../../../../components/tab-links';

const TABS = [
  { key: 'referrals', label: 'Referrals', href: '/admin/referrals' },
  { key: 'programme', label: 'Programme settings', href: '/admin/referrals/programme' },
] as const;

export function GrowthTabs({ current }: { current: (typeof TABS)[number]['key'] }) {
  return <TabLinks label="Referrals and the programme" tabs={TABS} current={current} />;
}
