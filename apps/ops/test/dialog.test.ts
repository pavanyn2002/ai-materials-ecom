// The list-and-modal pattern's URL state (TF-UI-31): which dialog a query opens, and the links that
// open and close one while keeping the page's other parameters.
import { describe, expect, it } from 'vitest';
import { dialogHref, dialogKey, isDialogKey, openDialog } from '../src/lib/dialog';

describe('openDialog', () => {
  it('reads the dialog the query names', () => {
    expect(openDialog({ dialog: 'add' })).toBe('add');
    expect(openDialog({ dialog: 'edit:hyderabad' })).toBe('edit:hyderabad');
    expect(openDialog({ dialog: ['edit:a', 'edit:b'] })).toBe('edit:a');
  });

  it('opens none for a missing or malformed name', () => {
    expect(openDialog({})).toBeUndefined();
    expect(openDialog({ dialog: '' })).toBeUndefined();
    expect(openDialog({ dialog: 'Add' })).toBeUndefined();
    expect(openDialog({ dialog: 'edit:' })).toBeUndefined();
    expect(openDialog({ dialog: 'edit:a b' })).toBeUndefined();
    expect(openDialog({ dialog: `edit:${'x'.repeat(121)}` })).toBeUndefined();
  });
});

describe('isDialogKey', () => {
  it('accepts a setting key and refuses one too long for a dialog', () => {
    expect(isDialogKey('edit:commerce.samples.max_per_order')).toBe(true);
    expect(isDialogKey(`edit:${'a'.repeat(121)}`)).toBe(false);
  });
});

describe('dialogKey', () => {
  it('names an action, alone or for one record', () => {
    expect(dialogKey('add')).toBe('add');
    expect(dialogKey('edit', 'hyderabad')).toBe('edit:hyderabad');
  });
});

describe('dialogHref', () => {
  it('opens a dialog on the bare page', () => {
    expect(dialogHref('/admin/cities', {}, 'add')).toBe('/admin/cities?dialog=add');
  });

  it('keeps the page’s filters and drops outcomes and the open dialog', () => {
    const query = { status: 'live', tag: ['a', 'b'], notice: 'city_created', dialog: 'add' };
    expect(dialogHref('/admin/cities', query, 'edit:pune')).toBe(
      '/admin/cities?status=live&tag=a&tag=b&dialog=edit%3Apune',
    );
    expect(dialogHref('/admin/cities', query)).toBe('/admin/cities?status=live&tag=a&tag=b');
  });

  it('closes to the bare page when nothing else is in the query', () => {
    expect(dialogHref('/admin/cities', { dialog: 'add', error: 'form' })).toBe('/admin/cities');
  });

  it('refuses a name that would not open', () => {
    expect(() => dialogHref('/admin/cities', {}, 'Edit me')).toThrow(/dialog's name/);
  });
});
