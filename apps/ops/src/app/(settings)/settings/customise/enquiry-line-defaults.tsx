// The shipped enquiry lines to start from (adaptability.md §5.2.1, D40; R3-23): none ships active,
// so Ops draft a line from one of the doc's three (a property sale recording its booking with the
// partner's RERA registration, a rental paid by the partner's payment link, a venue's hold), as
// any `enquiry_line` item: the JSON form filled in, to change before saving; the console's own
// steps then activate it (two people when its booking moves money). Keys already defined are left
// out. Server component. In the admin's look (TF-UI-31): a panel under the kind's list, each
// default folded away until asked for.
import { CODE, Disclosure, HINT, Panel } from '../../../../components/ds';
import type { ItemKind } from '../../../../lib/customise';
import { coreApi } from '../../../../lib/server';
import { DraftForm } from './draft-form';

async function lineDefaults(token: string): Promise<{ code: string; body: unknown }[] | null> {
  try {
    const { data } = await coreApi(token).GET('/admin/enquiry-lines/defaults');
    return data ? (data.lines as { code: string; body: unknown }[]) : null;
  } catch {
    return null;
  }
}

export async function EnquiryLineDefaults({
  kind,
  token,
  defined,
}: {
  kind: ItemKind;
  token: string;
  /** Keys with a revision already, which are changed from their own page. */
  defined: ReadonlySet<string>;
}) {
  const defaults = await lineDefaults(token);
  const fresh = (defaults ?? []).filter((d) => !defined.has(d.code));
  if (defaults !== null && fresh.length === 0) return null;
  return (
    <Panel
      id="shipped-lines"
      title="Start from a shipped line"
      lede="None ships in force. Each default is filled in below to change before saving; a line whose booking moves money is activated by a second person."
    >
      {defaults === null ? (
        <p className={HINT}>The shipped lines could not be read just now; try again shortly.</p>
      ) : (
        fresh.map((d) => (
          <Disclosure
            key={d.code}
            summary={
              <>
                Start from <code className={CODE}>{d.code}</code>
              </>
            }
          >
            <DraftForm
              kind={kind}
              itemKey={d.code}
              body={d.body}
              heading={`New line ${d.code}, from the shipped default`}
            />
          </Disclosure>
        ))
      )}
    </Panel>
  );
}
