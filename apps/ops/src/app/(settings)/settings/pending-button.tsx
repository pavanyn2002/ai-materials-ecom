'use client';
// A form's submit button that shows it is working and takes no second press meanwhile. In the
// admin's look (TF-UI-31): the kit's Button, with the props @brand/ui's took.
import { Button, type ButtonProps } from '../../../components/kit';
import { useFormStatus } from 'react-dom';

export function PendingButton(props: ButtonProps) {
  const { pending } = useFormStatus();
  return <Button type="submit" {...props} loading={pending} />;
}
