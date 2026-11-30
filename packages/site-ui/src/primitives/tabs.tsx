'use client';
// Tabs and Accordion (ADR-0025 D5) on React Aria: arrow keys move between tabs (roving focus),
// and each accordion item is an ARIA disclosure whose heading keeps the page's outline.
import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  Button as AriaButton,
  Disclosure,
  DisclosureGroup,
  DisclosurePanel,
  Heading,
  Tab as AriaTab,
  TabList as AriaTabList,
  TabPanel as AriaTabPanel,
  Tabs as AriaTabs,
  type DisclosureGroupProps,
  type DisclosureProps,
  type TabListProps,
  type TabPanelProps,
  type TabProps,
  type TabsProps,
} from 'react-aria-components';
import { focusRing, withBase } from './utils';

export function Tabs({ className, ...props }: TabsProps) {
  return <AriaTabs data-ds {...props} className={withBase(className, 'flex flex-col gap-4')} />;
}

export function TabList<T extends object>({ className, ...props }: TabListProps<T>) {
  return (
    <AriaTabList
      {...props}
      className={withBase(
        className,
        'border-border relative flex [scrollbar-width:none] gap-1 overflow-x-auto border-b',
      )}
    />
  );
}

export function Tab({ className, ...props }: TabProps) {
  return (
    <AriaTab
      {...props}
      className={withBase(
        className,
        `text-ink-muted data-hovered:text-ink data-selected:border-brand data-selected:text-brand-ink -mb-px flex min-h-10 cursor-default items-center border-b-2 border-transparent px-3 text-sm font-medium whitespace-nowrap transition-colors duration-(--ds-motion-fast) data-disabled:opacity-50 motion-reduce:transition-none ${focusRing}`,
      )}
    />
  );
}

export function TabPanel({ className, ...props }: TabPanelProps) {
  return (
    <AriaTabPanel {...props} className={withBase(className, `rounded-control ${focusRing}`)} />
  );
}

export function Accordion({ className, ...props }: DisclosureGroupProps) {
  return (
    <DisclosureGroup
      data-ds
      {...props}
      className={withBase(
        className,
        'divide-border rounded-container border-border bg-surface divide-y border',
      )}
    />
  );
}

export interface AccordionItemProps extends Omit<DisclosureProps, 'children'> {
  title: ReactNode;
  /** The heading level of the item's title, to keep the page's outline. */
  level?: 2 | 3 | 4;
  children: ReactNode;
}

export function AccordionItem({
  title,
  level = 3,
  children,
  className,
  ...props
}: AccordionItemProps) {
  return (
    <Disclosure {...props} className={withBase(className, 'group')}>
      <Heading level={level} className="m-0">
        <AriaButton
          slot="trigger"
          className={`text-ink data-hovered:bg-surface-sunken flex min-h-12 w-full cursor-default items-center justify-between gap-3 px-4 py-3 text-start text-sm font-medium ${focusRing}`}
        >
          {title}
          <ChevronDown
            aria-hidden
            className="text-ink-muted size-4 shrink-0 transition-transform duration-(--ds-motion-normal) group-data-expanded:rotate-180 motion-reduce:transition-none"
          />
        </AriaButton>
      </Heading>
      <DisclosurePanel className="text-ink-muted px-4 pb-4 text-sm">{children}</DisclosurePanel>
    </Disclosure>
  );
}
