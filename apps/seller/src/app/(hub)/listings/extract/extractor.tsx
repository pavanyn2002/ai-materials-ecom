'use client';
// The two steps of a suggested proposal (docs/design/listing-extraction.md §4): the owner adds the
// brochure or photos and asks; then reviews every suggested detail, labelled as drafted by AI,
// with what fits nowhere listed apart, and proposes. Only that last step saves anything (E1).
// In the app's look (TF-UI-40): native fields at the hub's 40 px and @brand/site-ui's Alert. Sits
// inside a `data-ds` root (the page's surface).
import {
  startTransition,
  useActionState,
  useId,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  Alert,
  CHECK,
  CHECK_BOX,
  FIELD,
  FIELDSET,
  FIELD_ROW,
  FORM,
  HINT,
  HUB_CONTROL,
  HUB_FILE_CONTROL,
  LEGEND,
  Muted,
  SUB_TITLE,
  cn,
  hubCta,
} from '../../../../components/ds';
import { AlertIcon } from '../../../../components/icons';
import { PhotoPicker } from '../../../../components/photo-picker';
import {
  ASKING,
  attributeField,
  draftedField,
  draftedValue,
  MAX_EXTRACTION_PHOTOS,
  NO_DRAFT,
  PHOTO_ISSUE,
  reviewRows,
  viaText,
  type ExtractState,
  type LeafChoice,
  type ReviewRow,
} from '../../../../lib/extraction';
import { errorText } from '../../../../lib/messages';
import { PhotoRefused, uploadPhoto } from '../../../../lib/photo-upload';
import { PROPOSAL_LIMITS } from '../../../../lib/proposals';
import { proposeReviewed, readListing } from './actions';

type Review = Extract<ExtractState, { step: 'review' }>;

/**
 * Marks details an AI drafted (PRD §13.1, R2 plan §5.1), as the legacy AiDraftNote did: the mark
 * is decorative; the words say what it is.
 */
function AiDraftNote({ children }: { children: ReactNode }) {
  return (
    <p className="flex gap-2 rounded-xl border border-info-border bg-info-bg px-3 py-2 text-sm text-info-fg">
      <span aria-hidden="true">✦</span>
      <span>
        <strong>Drafted by AI.</strong> {children}
      </span>
    </p>
  );
}

/** A refusal under a form: what was not done, and why. */
function Refusal({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Alert tone="danger" icon={<AlertIcon />}>
      <strong>{title}</strong> {children}
    </Alert>
  );
}

/**
 * Submits a form to its action without React's reset after the action, so what the owner typed
 * stays when the answer is an error (a form `action` prop clears uncontrolled fields).
 */
const keeping =
  (dispatch: (form: FormData) => void, before?: () => void) =>
  (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    before?.();
    startTransition(() => dispatch(form));
  };

/** The maker's brochure: one PDF, uploaded as it is picked; the form carries its media id. */
function BrochurePicker() {
  const id = useId();
  const [state, setState] = useState<
    | { kind: 'none' }
    | { kind: 'uploading'; name: string }
    | { kind: 'done'; name: string; mediaId: string }
    | { kind: 'failed'; problem: string }
  >({ kind: 'none' });
  async function pick(file: File | undefined) {
    if (!file) return;
    setState({ kind: 'uploading', name: file.name });
    try {
      setState({
        kind: 'done',
        name: file.name,
        mediaId: await uploadPhoto(file, fetch, 'brochure'),
      });
    } catch (error) {
      const code = error instanceof PhotoRefused ? error.code : 'upload_failed';
      setState({ kind: 'failed', problem: errorText(code) ?? 'The brochure did not upload.' });
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className={FIELD}>
        The maker’s brochure (PDF, optional)
      </label>
      <input
        id={id}
        type="file"
        accept="application/pdf"
        className={HUB_FILE_CONTROL}
        onChange={(event) => {
          void pick(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      <small className={HINT}>
        Up to 10 MB. Only your business and our catalogue team see it; we delete it after a week.
      </small>
      <p className={HINT} aria-live="polite">
        {state.kind === 'uploading'
          ? `${state.name}: uploading…`
          : state.kind === 'done'
            ? `${state.name}: uploaded`
            : state.kind === 'failed'
              ? state.problem
              : null}
      </p>
      {state.kind === 'done' ? (
        <input type="hidden" name="brochureId" value={state.mediaId} />
      ) : null}
      {state.kind === 'uploading' ? <input type="hidden" name="photosUploading" value="1" /> : null}
    </div>
  );
}

/** One attribute's input, prefilled with the suggestion; the AI's value kept to compare. */
function AttributeInput({ row }: { row: ReviewRow }) {
  const id = useId();
  const name = attributeField(row.key);
  const label = `${row.label}${row.unit ? ` (${row.unit})` : ''}${row.required ? '' : ' (optional)'}`;
  const hint = row.drafted
    ? viaText(row.drafted)
    : 'Not in your material: fill it in if you know it.';
  const single = typeof row.value === 'string' ? row.value : '';
  let input: ReactNode;
  if (row.type === 'multi_enum') {
    input = (
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>{label}</legend>
        {row.options.map((option) => (
          <label key={option} className={CHECK}>
            <input
              type="checkbox"
              name={name}
              value={option}
              defaultChecked={Array.isArray(row.value) && row.value.includes(option)}
              className={CHECK_BOX}
            />{' '}
            {option.replace(/_/g, ' ')}
          </label>
        ))}
        <small className={HINT}>{hint}</small>
      </fieldset>
    );
  } else if (row.type === 'enum' || row.type === 'boolean') {
    const options = row.type === 'boolean' ? ['yes', 'no'] : row.options;
    input = (
      <label className={FIELD} htmlFor={id}>
        <span>{label}</span>
        <select id={id} name={name} defaultValue={single} className={HUB_CONTROL}>
          <option value="">Not given</option>
          {options.map((option) => (
            <option key={option} value={option}>
              {option.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
        <small className={HINT}>{hint}</small>
      </label>
    );
  } else {
    input = (
      <label className={FIELD} htmlFor={id}>
        <span>{label}</span>
        <input
          id={id}
          name={name}
          defaultValue={single}
          inputMode={row.type === 'number' ? 'decimal' : undefined}
          maxLength={200}
          autoComplete="off"
          className={HUB_CONTROL}
        />
        <small className={HINT}>{hint}</small>
      </label>
    );
  }
  return (
    <div data-ai={row.drafted ? 'drafted' : undefined}>
      {input}
      {row.drafted ? (
        <input type="hidden" name={draftedField(row.key)} value={draftedValue(row.value)} />
      ) : null}
    </div>
  );
}

/** The review: names, every attribute, what was refused and what is missing, then propose. */
function ReviewForm({
  orgId,
  review,
  restart,
}: {
  orgId: string;
  review: Review;
  restart: () => void;
}) {
  const [state, action, pending] = useActionState(proposeReviewed, { error: null });
  const { suggestion } = review;
  const rows = reviewRows(suggestion);
  const names = [
    {
      name: 'brand',
      label: 'Brand',
      value: suggestion.brand,
      max: PROPOSAL_LIMITS.brand,
      required: true,
    },
    {
      name: 'model',
      label: 'Model or product name',
      value: suggestion.model,
      max: PROPOSAL_LIMITS.model,
      required: true,
    },
    {
      name: 'title',
      label: 'Name for the catalogue (optional)',
      value: suggestion.title,
      max: PROPOSAL_LIMITS.title,
      required: false,
    },
  ];
  return (
    <form onSubmit={keeping(action)} className={FORM}>
      <AiDraftNote>
        We read these details from your material. Check each one against the product and change what
        is wrong: nothing is sent until you propose.
      </AiDraftNote>
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="categoryId" value={review.categoryId} />
      <input type="hidden" name="aiCallId" value={review.meta.callId} />
      <input type="hidden" name="schema" value={JSON.stringify(suggestion.schema)} />
      {review.photoIds.map((photoId) => (
        <input key={photoId} type="hidden" name="photoIds" value={photoId} />
      ))}
      <div className={FIELD_ROW}>
        {names.map((n) => (
          <label key={n.name} className={FIELD}>
            <span>{n.label}</span>
            <input
              name={n.name}
              required={n.required}
              maxLength={n.max}
              autoComplete="off"
              defaultValue={n.value ?? ''}
              className={HUB_CONTROL}
            />
            {n.value ? (
              <>
                <small className={HINT}>Drafted by AI: check it.</small>
                <input type="hidden" name={draftedField(n.name)} value={draftedValue(n.value)} />
              </>
            ) : null}
          </label>
        ))}
      </div>
      <h3 className={SUB_TITLE}>Details</h3>
      {rows.map((row) => (
        <AttributeInput key={row.key} row={row} />
      ))}
      {suggestion.refused.length > 0 ? (
        <section aria-labelledby="refused-title" className="flex min-w-0 flex-col gap-2">
          <h3 id="refused-title" className={SUB_TITLE}>
            Not used
          </h3>
          <Muted>
            These did not fit our catalogue, or came without the words they were read from, so we
            left them out.
          </Muted>
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
            {suggestion.refused.map((r, i) => (
              <li
                key={`${r.key}-${i}`}
                className="px-3 py-2 text-sm [overflow-wrap:anywhere] text-ink"
              >
                <span>
                  <strong>{r.label ?? r.key}</strong>: “{r.raw}”. {r.message}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {suggestion.missing.length > 0 ? (
        <Muted>
          Not found in your material: {suggestion.missing.map((m) => m.label).join(', ')}. Our team
          needs them to list the product; add them if you know them.
        </Muted>
      ) : null}
      {suggestion.photoIssues.length > 0 ? (
        <Muted>
          {suggestion.photoIssues.length === 1 ? 'A photo is' : 'Some photos are'}{' '}
          {[...new Set(suggestion.photoIssues.flatMap((p) => p.checks))]
            .map((c) => PHOTO_ISSUE[c] ?? c)
            .join('; ')}
          . Our team may ask for better ones.
        </Muted>
      ) : null}
      <label className={FIELD}>
        <span>Note for our catalogue team (optional)</span>
        <textarea
          name="note"
          maxLength={PROPOSAL_LIMITS.note}
          className={cn(HUB_CONTROL, 'min-h-20')}
        />
      </label>
      {state.error ? <Refusal title="Not proposed.">{errorText(state.error)}</Refusal> : null}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          className={hubCta('brand')}
          disabled={pending}
          aria-busy={pending || undefined}
        >
          {pending ? 'Proposing…' : 'Propose the product'}
        </button>
        <button type="button" className={hubCta('ghost')} onClick={restart}>
          Start again
        </button>
      </div>
    </form>
  );
}

export function Extractor({
  orgId,
  categories,
}: {
  orgId: string;
  categories: readonly LeafChoice[];
}) {
  const [state, action, pending] = useActionState(readListing, ASKING);
  const [round, setRound] = useState(0);
  const [restarted, setRestarted] = useState(-1);
  if (state.step === 'review' && restarted !== round) {
    return <ReviewForm orgId={orgId} review={state} restart={() => setRestarted(round)} />;
  }
  return (
    <form onSubmit={keeping(action, () => setRound((r) => r + 1))} className={FORM}>
      <input type="hidden" name="orgId" value={orgId} />
      <label className={FIELD}>
        <span>Category</span>
        <select name="categoryId" required defaultValue="" className={HUB_CONTROL}>
          <option value="" disabled>
            Choose the product’s category
          </option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <small className={HINT}>We read the details this category lists.</small>
      </label>
      <BrochurePicker />
      <PhotoPicker
        label={`Photos of the product (optional, up to ${MAX_EXTRACTION_PHOTOS})`}
        max={MAX_EXTRACTION_PHOTOS}
        kind="product"
        hint="The box, the label and the product itself read best. They go with your proposal."
      />
      <label className={FIELD}>
        <span>Anything we should know (optional)</span>
        <textarea
          name="note"
          maxLength={500}
          placeholder="The range name, the sizes you stock."
          className={cn(HUB_CONTROL, 'min-h-20')}
        />
      </label>
      {state.step === 'ask' && state.reason ? (
        <Refusal title="No suggestion.">{NO_DRAFT[state.reason]}</Refusal>
      ) : null}
      {state.step === 'ask' && state.error ? (
        <Refusal title="Not read.">{errorText(state.error)}</Refusal>
      ) : null}
      <div>
        <button
          type="submit"
          className={hubCta('brand')}
          disabled={pending}
          aria-busy={pending || undefined}
        >
          {pending ? 'Reading…' : 'Suggest the details'}
        </button>
      </div>
    </form>
  );
}
