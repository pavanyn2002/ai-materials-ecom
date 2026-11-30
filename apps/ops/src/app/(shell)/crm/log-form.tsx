// Logging a call, referral or walk-in (crm.md §4): the contact joins the number's open lead or
// opens one (L1). Server-rendered; only shown to staff who may work leads. Ops' kit fields, two
// to a row on a wide screen.
import { Button, Input, Select, TextArea } from '../../../components/kit';
import { logLead } from './actions';

const CHANNELS = [
  { value: 'call', label: 'Phone call (counts as the first response)' },
  { value: 'referral', label: 'Referral' },
  { value: 'walk_in', label: 'Walk-in' },
];

export function LogLeadForm() {
  return (
    <form action={logLead} className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
      <Select label="How they reached us" name="channel" defaultValue="call" options={CHANNELS} />
      <Input
        label="Phone number"
        name="phone"
        type="tel"
        required
        minLength={8}
        maxLength={20}
        autoComplete="off"
        hint="With or without +91. A number with an open lead adds this contact to it."
      />
      <Input label="Name (optional)" name="name" maxLength={120} autoComplete="off" />
      <Input label="Email (optional)" name="email" type="email" maxLength={200} />
      <Input
        label="Service code (optional)"
        name="serviceCode"
        maxLength={40}
        placeholder="tiling"
      />
      <Input label="City (optional)" name="city" maxLength={80} />
      <Input
        label="PIN code (optional)"
        name="pincode"
        inputMode="numeric"
        pattern="[1-9][0-9]{5}"
        maxLength={6}
      />
      <TextArea
        label="What they asked for (optional)"
        name="message"
        maxLength={2000}
        rows={3}
        fieldClassName="sm:col-span-2"
      />
      <Button type="submit" className="justify-self-start sm:col-span-2">
        Log the lead
      </Button>
    </form>
  );
}
