'use client';
// A staff member's cities (docs/design/cities.md C7): every city, or the ticked cities only.
// "These cities" with none ticked is refused, never read as every city; every city is asked for
// here and approved by a second admin. The form is submitted by hand, not as the form's action, so
// React does not reset it after a refusal: what was chosen stays to be corrected. The kit's button
// in the admin's look (TF-UI-30); the toast is still @brand/ui's, whose provider the shell
// holds.
import { useToast } from '@brand/ui';
import { startTransition, useActionState, useEffect, type FormEvent } from 'react';
import { Button } from '../../../../components/kit';
import { assignCities, type RoleResult } from './actions';
import { ROW_BOX, ROW_CHOICE, ROW_FIELDSET, ROW_FORM } from './role-editor';

export interface CityOption {
  slug: string;
  name: string;
}

export function CityEditor({
  userId,
  name,
  cities,
  allCities,
  widening,
  options,
}: {
  userId: string;
  name: string;
  cities: string[];
  allCities: boolean;
  /** Someone asked to widen this person to every city; a second admin approves. */
  widening: boolean;
  options: CityOption[];
}) {
  const [result, action, pending] = useActionState<RoleResult | null, FormData>(assignCities, null);
  const toast = useToast();
  useEffect(() => {
    if (result) toast({ title: result.message, tone: result.ok ? 'success' : 'danger' });
  }, [result, toast]);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => action(form));
  };
  return (
    <form onSubmit={submit} className={ROW_FORM}>
      <input type="hidden" name="userId" value={userId} />
      <fieldset className={ROW_FIELDSET}>
        <legend className="sr-only">Cities for {name}</legend>
        <label className={ROW_CHOICE}>
          <input
            type="radio"
            name="scope"
            value="all"
            defaultChecked={allCities}
            className={ROW_BOX}
          />
          Every city{widening ? ' (asked; a second admin approves)' : ''}
        </label>
        <label className={ROW_CHOICE}>
          <input
            type="radio"
            name="scope"
            value="some"
            defaultChecked={!allCities}
            className={ROW_BOX}
          />
          These cities:
        </label>
        {options.map((city) => (
          <label key={city.slug} className={ROW_CHOICE}>
            <input
              type="checkbox"
              name="cities"
              value={city.slug}
              defaultChecked={cities.includes(city.slug)}
              className={ROW_BOX}
            />
            {city.name}
          </label>
        ))}
      </fieldset>
      <Button
        type="submit"
        size="sm"
        variant="secondary"
        loading={pending}
        aria-label={`Save cities for ${name}`}
      >
        Save
      </Button>
    </form>
  );
}
