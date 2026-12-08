// The kit's submit button follows its form (FI-14): blocked and spinning while the form's action
// is in flight, so a double click cannot send an irreversible action twice; untouched otherwise,
// and a plain button never changes. The form's state is faked: it only exists in a browser.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const status = vi.hoisted(() => ({
  current: { pending: false, data: null as FormData | null },
}));
vi.mock('react-dom', async (original) => ({
  ...(await original<typeof import('react-dom')>()),
  useFormStatus: () => status.current,
}));

import { Button } from '../src/components/kit';

/** The form's data as the browser collects it when the button named `decision` is pressed. */
function pressed(value: string): FormData {
  const data = new FormData();
  data.set('decision', value);
  return data;
}

afterEach(() => {
  status.current = { pending: false, data: null };
});

describe('the kit submit button', () => {
  it('is an ordinary enabled submit button while its form is idle', () => {
    const html = renderToStaticMarkup(<Button type="submit">Cancel the job</Button>);

    expect(html).toContain('type="submit"');
    expect(html).not.toContain('disabled=""');
    expect(html).not.toContain('aria-busy');
    expect(html).not.toContain('animate-spin');
  });

  it('takes no second press and spins while its form is being sent', () => {
    status.current = { pending: true, data: new FormData() };

    const html = renderToStaticMarkup(
      <Button type="submit" variant="danger">
        Cancel the job
      </Button>,
    );

    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('animate-spin');
    expect(html).toContain('Cancel the job');
  });

  it('keeps its own name and value, and only the pressed one of two spins', () => {
    status.current = { pending: true, data: pressed('reject') };

    const approve = renderToStaticMarkup(
      <Button type="submit" name="decision" value="approve">
        Approve
      </Button>,
    );
    const reject = renderToStaticMarkup(
      <Button type="submit" name="decision" value="reject">
        Reject
      </Button>,
    );

    expect(approve).toContain('name="decision"');
    expect(approve).toContain('value="approve"');
    expect(approve).toContain('disabled=""');
    expect(approve).not.toContain('animate-spin');
    expect(reject).toContain('value="reject"');
    expect(reject).toContain('disabled=""');
    expect(reject).toContain('animate-spin');
  });

  it('stays disabled when the caller disabled it, whatever the form does', () => {
    const html = renderToStaticMarkup(
      <Button type="submit" disabled>
        Save
      </Button>,
    );

    expect(html).toContain('disabled=""');
    expect(html).not.toContain('animate-spin');
  });

  it('still shows a loading state the caller asks for', () => {
    const html = renderToStaticMarkup(
      <Button type="submit" loading>
        Save
      </Button>,
    );

    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-busy="true"');
  });

  it('leaves a plain button alone while a form is pending', () => {
    status.current = { pending: true, data: new FormData() };

    const html = renderToStaticMarkup(<Button>Add a line</Button>);

    expect(html).toContain('type="button"');
    expect(html).not.toContain('disabled=""');
    expect(html).not.toContain('animate-spin');
  });
});
