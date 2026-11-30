// Grounded assistance on the web (docs/design/grounded-assistance.md §3.1, §3.2, A2, A7, A9;
// plan TD-20): every reason, kind and refusal has its words in English, Hindi and Kannada;
// a note is shown labelled as AI with each point's records, or in words why there is none; the
// approval form is read only as core-api takes it; a shown note's call joins the approval forms.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { tradeAssist } from '../src/i18n/messages/trade-assist';
import {
  KIND_KEYS,
  noteCallId,
  noteReasonKey,
  readApproval,
  readNote,
  rowNoOf,
  SUBSTITUTION_ERROR_KEYS,
  substitutesHref,
  substitutionErrorKey,
  type NoteState,
} from '../src/lib/account/assist';

vi.mock('../src/app/account/(signed-in)/boqs/substitutes-actions', () => ({
  explainSubstitutes: async () => 'unavailable',
  explainComparison: async () => 'unavailable',
  approveSubstitution: async () => undefined,
}));

const { GroundedNote } = await import('../src/components/account/grounded-note');
const { NotePanel } = await import('../src/components/account/note-panel');

const LANGUAGES = ['en', 'hi', 'kn'] as const;
const BOQ = 'boq_01M4T0000000000000000000B1';
const VARIANT = 'var_01M4T0000000000000000000V1';
const CALL = 'aic_01M4T0000000000000000000C1';
const ORG = 'org_01M4T0000000000000000000T1';

const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const value of Array.isArray(v) ? v : [v]) f.append(k, value);
  }
  return f;
};

const shown: NoteState = {
  draft: {
    points: [
      {
        text: 'Substitute A is ivory where the row asks for grey.',
        cites: [
          {
            key: 'f4',
            text: 'Substitute A differs in colour.',
            source: { kind: 'variant', id: VARIANT, label: 'Matt tile 600 ivory', at: null },
          },
          {
            key: 'f6',
            text: 'Prices are as offered now.',
            source: { kind: 'assumption', id: null, label: 'Place and quantity', at: null },
          },
        ],
      },
    ],
  },
  meta: { callId: CALL },
};

describe('the words (A7)', () => {
  it('has a message for every reason, kind and refusal in each language', () => {
    const keys = [
      ...Object.values(KIND_KEYS),
      ...Object.values(SUBSTITUTION_ERROR_KEYS),
      'errGeneric',
      'reasonDisabled',
      'reasonQuota',
      'reasonFailed',
      'reasonUngrounded',
      'reasonNothing',
    ];
    for (const language of LANGUAGES) {
      for (const key of keys) {
        expect(tradeAssist[language][key as keyof (typeof tradeAssist)['en']], key).toBeTruthy();
      }
    }
  });

  it('says why there is no note, and "not just now" for anything it does not know', () => {
    expect(noteReasonKey(undefined)).toBeNull();
    expect(noteReasonKey(shown)).toBeNull();
    expect(noteReasonKey('unavailable')).toBe('reasonFailed');
    expect(noteReasonKey({ draft: null, reason: 'disabled' })).toBe('reasonDisabled');
    expect(noteReasonKey({ draft: null, reason: 'quota' })).toBe('reasonQuota');
    expect(noteReasonKey({ draft: null, reason: 'ungrounded' })).toBe('reasonUngrounded');
    expect(noteReasonKey({ draft: null, reason: 'nothing_to_explain' })).toBe('reasonNothing');
    expect(noteReasonKey({ draft: null, reason: 'refused' })).toBe('reasonFailed');
    expect(substitutionErrorKey(undefined)).toBeNull();
    expect(substitutionErrorKey('DIFFERENCES_CHANGED')).toBe('errDifferences');
    expect(substitutionErrorKey('SOMETHING_ELSE')).toBe('errGeneric');
  });
});

describe('a note as core-api sent it', () => {
  it('is read only when shaped as a note or a reason', () => {
    expect(readNote({ draft: null, reason: 'quota' })).toEqual({ draft: null, reason: 'quota' });
    expect(readNote({ draft: { points: [] }, meta: { callId: CALL } })).toEqual({
      draft: { points: [] },
      meta: { callId: CALL },
    });
    expect(readNote(undefined)).toBe('unavailable');
    expect(readNote({ draft: null })).toBe('unavailable');
    expect(readNote({ draft: { points: 'x' }, meta: { callId: CALL } })).toBe('unavailable');
    expect(readNote({ draft: { points: [] } })).toBe('unavailable');
    expect(noteCallId(shown)).toBe(CALL);
    expect(noteCallId({ draft: null, reason: 'quota' })).toBeNull();
    expect(noteCallId('unavailable')).toBeNull();
  });

  it('is shown labelled as AI, each point with the records it rests on', () => {
    const html = renderToStaticMarkup(
      <GroundedNote note={shown} locale="en" variant="substitutes" />,
    );
    expect(html).toContain('Drafted by AI.');
    expect(html).toContain('A note on these differences');
    expect(html).toContain('Substitute A is ivory where the row asks for grey.');
    expect(html).toContain('Matt tile 600 ivory · What the figures assume');
    // The cited records' own statements, to check the point against.
    expect(html).toContain(
      '<li>Substitute A differs in colour.</li><li>Prices are as offered now.</li>',
    );
    const compared = renderToStaticMarkup(
      <GroundedNote note={shown} locale="hi" variant="comparison" />,
    );
    expect(compared).toContain(tradeAssist.hi.compareNoteTitle);
  });

  it('says in words why there is none, and nothing before it is asked for', () => {
    const render = (note: NoteState) =>
      renderToStaticMarkup(<GroundedNote note={note} locale="en" variant="substitutes" />);
    expect(render(undefined)).toBe('');
    expect(render('unavailable')).toContain(tradeAssist.en.reasonFailed);
    expect(render({ draft: null, reason: 'ungrounded' })).toContain('did not hold to the records');
    expect(render({ draft: null, reason: 'ungrounded' })).not.toContain('Drafted by AI');
  });

  it('is asked for with a POST form that carries only what names the records', () => {
    const html = renderToStaticMarkup(
      <NotePanel
        action={async () => 'unavailable'}
        fields={{ boqId: BOQ, rowNo: '3' }}
        variant="substitutes"
        approvalForms={['approve-a']}
      />,
    );
    expect(html).toContain('Explain these differences');
    expect(html).toContain(`name="boqId" value="${BOQ}"`);
    expect(html).toContain('name="rowNo" value="3"');
    // No note yet: no call joins an approval form.
    expect(html).not.toContain('aiCallId');
  });
});

describe('the approval form', () => {
  it('is read as core-api takes it: the substitute, the differences ticked, the note’s call', () => {
    expect(
      readApproval(
        form({
          boqId: BOQ,
          rowNo: '3',
          variantId: VARIANT,
          orgId: ORG,
          aiCallId: CALL,
          acknowledged: ['brand', 'attribute:colour', 'brand'],
        }),
      ),
    ).toEqual({
      boqId: BOQ,
      rowNo: 3,
      orgId: ORG,
      body: { variantId: VARIANT, acknowledged: ['brand', 'attribute:colour'], aiCallId: CALL },
    });
    expect(readApproval(form({ boqId: BOQ, rowNo: '3', variantId: VARIANT }))).toEqual({
      boqId: BOQ,
      rowNo: 3,
      orgId: null,
      body: { variantId: VARIANT, acknowledged: [] },
    });
  });

  it('refuses anything malformed, and drops a call id that is not one', () => {
    const good = { boqId: BOQ, rowNo: '3', variantId: VARIANT };
    expect(readApproval(form({ ...good, boqId: 'boq_1' }))).toBeNull();
    expect(readApproval(form({ ...good, rowNo: '0' }))).toBeNull();
    expect(readApproval(form({ ...good, rowNo: '1001' }))).toBeNull();
    expect(readApproval(form({ ...good, variantId: 'x' }))).toBeNull();
    expect(readApproval(form({ ...good, orgId: 'someone' }))).toBeNull();
    expect(readApproval(form({ ...good, acknowledged: ['x'.repeat(81)] }))).toBeNull();
    expect(readApproval(form({ ...good, aiCallId: 'made-up' }))?.body).toEqual({
      variantId: VARIANT,
      acknowledged: [],
    });
    expect(rowNoOf('12')).toBe(12);
    expect(rowNoOf('1e2')).toBeNull();
    expect(rowNoOf(undefined)).toBeNull();
  });

  it('links a row’s substitutes, for a business’s BOQ with the business', () => {
    expect(substitutesHref(BOQ, 3)).toBe(`/account/boqs/${BOQ}/rows/3/substitutes`);
    expect(substitutesHref(BOQ, 3, ORG)).toBe(`/account/boqs/${BOQ}/rows/3/substitutes?for=${ORG}`);
  });
});
