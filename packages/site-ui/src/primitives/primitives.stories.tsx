// Every primitive in its designed states (ADR-0025 D7). The same stories run as tests through
// composeStories, so a state that stops rendering fails CI.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Bell, Info, Search, TriangleAlert } from 'lucide-react';
import { Button, LinkButton } from './button';
import { Checkbox, Switch } from './checkbox';
import { ConfirmDialog, Dialog, DialogTrigger, Modal } from './dialog';
import { TextArea, TextField } from './field';
import { Icon } from './icon';
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Separator,
  Skeleton,
  SkipLinks,
} from './layout';
import { ComboBox, Select, SelectItem } from './select';
import { Accordion, AccordionItem, Tab, TabList, TabPanel, Tabs } from './tabs';
import { ToastProvider, useToast } from './toast';

const meta: Meta = { title: 'Site UI/Primitives' };
export default meta;
type Story = StoryObj;

const CITIES = [
  { id: 'blr', name: 'Bengaluru' },
  { id: 'mys', name: 'Mysuru' },
  { id: 'hub', name: 'Hubballi' },
  { id: 'mng', name: 'Mangaluru' },
];

export const Buttons: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      <Button>Book an inspection</Button>
      <Button tone="signal">Get a quote</Button>
      <Button tone="outline">Cancel</Button>
      <Button tone="ghost">View history</Button>
      <Button tone="danger">Cancel the project</Button>
      <Button tone="link">Read the terms</Button>
      <Button size="sm">Small</Button>
      <Button size="lg">Large</Button>
      <Button size="icon" aria-label="Search">
        <Search aria-hidden />
      </Button>
      <Button isDisabled>Disabled</Button>
      <LinkButton href="#quotes" tone="outline">
        See your quotes
      </LinkButton>
    </div>
  ),
};

export const Badges: Story = {
  render: () => (
    <div className="flex flex-wrap gap-2">
      {(
        ['neutral', 'brand', 'signal', 'highlight', 'success', 'warning', 'danger', 'info'] as const
      ).map((tone) => (
        <Badge key={tone} tone={tone}>
          {tone}
        </Badge>
      ))}
    </div>
  ),
};

export const Cards: Story = {
  render: () => (
    <Card className="max-w-md">
      <CardHeader>
        <CardTitle>Kitchen retiling</CardTitle>
        <CardDescription>Indiranagar, Bengaluru · requested 2 Nov</CardDescription>
      </CardHeader>
      <CardContent>Three professionals have been invited to quote.</CardContent>
      <CardFooter>
        <Button size="sm">Open the project</Button>
        <Badge tone="info">Inspection booked</Badge>
      </CardFooter>
    </Card>
  ),
};

export const Alerts: Story = {
  render: () => (
    <div className="grid max-w-xl gap-3">
      <Alert title="Inspection booked" icon={<Info aria-hidden />}>
        We sent the details to the customer.
      </Alert>
      <Alert tone="success" title="Quote accepted" />
      <Alert tone="warning" title="Documents due" icon={<TriangleAlert aria-hidden />}>
        Upload the GST certificate before the first payout.
      </Alert>
      <Alert tone="danger" title="Not done.">
        That time is not free on the calendar; choose another.
      </Alert>
    </div>
  ),
};

export const Separators: Story = {
  render: () => (
    <div className="flex h-16 max-w-sm flex-col gap-3">
      <span>Above</span>
      <Separator />
      <div className="flex h-6 items-center gap-3">
        <span>Left</span>
        <Separator orientation="vertical" decorative />
        <span>Right</span>
      </div>
    </div>
  ),
};

export const Skeletons: Story = {
  render: () => (
    <div className="grid max-w-sm gap-2">
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
    </div>
  ),
};

export const SkipLinksStory: Story = {
  name: 'Skip links',
  render: () => (
    <SkipLinks
      label="Skip links"
      links={[
        { href: '#main', label: 'Skip to content' },
        { href: '#search', label: 'Skip to search' },
      ]}
    />
  ),
};

export const Fields: Story = {
  render: () => (
    <form className="grid max-w-sm gap-4">
      <TextField
        label="Full name"
        name="name"
        isRequired
        description="As on your PAN card."
        placeholder="Asha Rao"
      />
      <TextField
        label="GSTIN"
        name="gstin"
        defaultValue="29ABCDE1234F"
        isInvalid
        errorMessage="A GSTIN has 15 characters."
      />
      <TextField label="Read only" name="ref" defaultValue="prj_01M6C0VC" isDisabled />
      <TextArea label="What needs doing" name="brief" placeholder="About 80 sq ft of floor" />
    </form>
  ),
};

export const Toggles: Story = {
  render: () => (
    <div className="grid max-w-sm gap-2">
      <Checkbox name="terms" value="accepted">
        I accept the terms
      </Checkbox>
      <Checkbox defaultSelected>Send me updates on WhatsApp</Checkbox>
      <Checkbox isIndeterminate>Some cities</Checkbox>
      <Checkbox isDisabled>Disabled</Checkbox>
      <Switch defaultSelected>Notifications</Switch>
      <Switch>Dark theme</Switch>
    </div>
  ),
};

export const Selects: Story = {
  render: () => (
    <div className="grid max-w-sm gap-4">
      <Select label="City" name="city" placeholder="Choose a city" items={CITIES}>
        {(city) => <SelectItem id={city.id}>{city.name}</SelectItem>}
      </Select>
      <ComboBox
        label="Search a city"
        name="city-search"
        defaultItems={CITIES}
        placeholder="Type a city"
      >
        {(city) => <SelectItem id={city.id}>{city.name}</SelectItem>}
      </ComboBox>
    </div>
  ),
};

export const Dialogs: Story = {
  render: () => (
    <div className="flex flex-wrap gap-3">
      <DialogTrigger>
        <Button tone="outline">Move the booking</Button>
        <Modal>
          <Dialog title="Move the booking" description="The customer is told of the new time.">
            {(close) => (
              <div className="flex justify-end gap-2">
                <Button tone="outline" onPress={close}>
                  Keep it
                </Button>
                <Button onPress={close}>Move it</Button>
              </div>
            )}
          </Dialog>
        </Modal>
      </DialogTrigger>
      <DialogTrigger>
        <Button tone="danger">Cancel the project</Button>
        <ConfirmDialog
          title="Cancel this project?"
          body="The customer and the professional are told. This cannot be undone."
          confirmLabel="Cancel the project"
          cancelLabel="Keep it"
          tone="danger"
          onConfirm={() => undefined}
        />
      </DialogTrigger>
    </div>
  ),
};

export const TabsStory: Story = {
  name: 'Tabs',
  render: () => (
    <Tabs className="max-w-lg">
      <TabList aria-label="Project">
        <Tab id="overview">Overview</Tab>
        <Tab id="quotes">Quotes</Tab>
        <Tab id="files">Files</Tab>
      </TabList>
      <TabPanel id="overview">The request and its inspection.</TabPanel>
      <TabPanel id="quotes">Three quotes, the cheapest first.</TabPanel>
      <TabPanel id="files">Drawings and photos.</TabPanel>
    </Tabs>
  ),
};

export const AccordionStory: Story = {
  name: 'Accordion',
  render: () => (
    <Accordion className="max-w-lg">
      <AccordionItem id="pay" title="How do I pay?">
        Into the project's escrow account; the professional is paid as each milestone is approved.
      </AccordionItem>
      <AccordionItem id="cancel" title="Can I cancel?">
        Yes, before work starts, at no charge.
      </AccordionItem>
    </Accordion>
  ),
};

function ToastButtons() {
  const toast = useToast();
  return (
    <div className="flex gap-3">
      <Button onPress={() => toast({ title: 'Saved', body: 'Your changes are kept.' })}>
        Save
      </Button>
      <Button
        tone="danger"
        onPress={() => toast({ title: 'Not sent', body: 'Try again.', tone: 'danger' })}
      >
        Fail
      </Button>
    </div>
  );
}

export const Toasts: Story = {
  render: () => (
    <ToastProvider>
      <ToastButtons />
    </ToastProvider>
  ),
};

export const Icons: Story = {
  render: () => (
    <div className="rounded-container border-border bg-surface text-ink flex items-center gap-3 border px-4 py-3">
      <Icon icon={Bell} label="Notifications" className="text-brand-ink size-5" />
      <span className="font-heading font-semibold">Site works</span>
      <Icon icon={Search} className="ms-auto" />
    </div>
  ),
};
