'use client';
// A staff member's roles, ticked in their row and saved with its button; the outcome shows as a
// toast. The kit's button in the admin's look (TF-UI-30); the toast is still @brand/ui's,
// whose provider the shell holds.
import { useToast } from '@brand/ui';
import { useActionState, useEffect } from 'react';
import { Button } from '../../../../components/kit';
import { assignRoles, type RoleResult } from './actions';

/** A row's choices: a small form, its boxes in a line, the legend for screen readers. */
// i18n-ignore: class names
export const ROW_FORM = 'flex flex-wrap items-center gap-x-4 gap-y-2';
// i18n-ignore: class names
export const ROW_FIELDSET = 'flex min-w-0 flex-wrap gap-x-3 gap-y-1';
// i18n-ignore: class names
export const ROW_CHOICE = 'text-ink inline-flex items-center gap-1.5 text-sm';
// i18n-ignore: class names
export const ROW_BOX = 'accent-brand size-4 shrink-0';

export const STAFF_ROLES = ['admin', 'finance', 'support', 'ops'] as const;

export function RoleEditor({
  userId,
  name,
  roles,
}: {
  userId: string;
  name: string;
  roles: string[];
}) {
  const [result, action, pending] = useActionState<RoleResult | null, FormData>(assignRoles, null);
  const toast = useToast();
  useEffect(() => {
    if (result) toast({ title: result.message, tone: result.ok ? 'success' : 'danger' });
  }, [result, toast]);
  return (
    <form action={action} className={ROW_FORM}>
      <input type="hidden" name="userId" value={userId} />
      <fieldset className={ROW_FIELDSET}>
        <legend className="sr-only">Roles for {name}</legend>
        {STAFF_ROLES.map((role) => (
          <label key={role} className={ROW_CHOICE}>
            <input
              type="checkbox"
              name="roles"
              value={role}
              defaultChecked={roles.includes(role)}
              className={ROW_BOX}
            />
            {role}
          </label>
        ))}
      </fieldset>
      <Button
        type="submit"
        size="sm"
        variant="secondary"
        loading={pending}
        aria-label={`Save roles for ${name}`}
      >
        Save
      </Button>
    </form>
  );
}
