// Document templates (docs/design/adaptability.md §6.4, R3-30): the logic-less language, the HTML
// allow-list, the CSS sanitiser, the visible text and the statutory check, choosing a template
// and falling back to the shipped one.
import { describe, expect, it } from 'vitest';
import {
  escapeNamed,
  escapeNumeric,
  htmlProblems,
  INVOICE_SAMPLES,
  INVOICE_SHIPPED,
  invoiceDocumentKind,
  parseDocumentTemplate,
  pickTemplate,
  renderDocument,
  renderNodes,
  renderWithFallback,
  sanitiseDeclarations,
  sanitiseHtmlStyles,
  sanitiseStylesheet,
  STATUTORY_PARTY_STYLE,
  templateKey,
  templateProblems,
  TEMPLATE_STATUTORY_MISSING,
  visibleText,
  type DocumentKind,
  type Scope,
} from '../src/documents/index';

const SCOPE: Scope = {
  scalars: ['name', 'order.id'],
  blocks: ['express', 'order.id'],
  lists: {
    items: {
      scalars: ['label', 'price'],
      blocks: ['price'],
      lists: { tags: { scalars: ['this'] } },
      partials: { badge: { render: (c) => `<b>${escapeNumeric(String(c.label))}</b>` } },
    },
  },
  partials: {
    'statutory.footer': { locked: true, render: () => '<p>Registered office: Bengaluru</p>' },
    note: { render: () => '<i>note</i>' },
  },
};

const render = (source: string, variables: Record<string, unknown>) => {
  const parsed = parseDocumentTemplate(source, SCOPE);
  if (!parsed.ok) throw new Error(parsed.problems.join('; '));
  return renderNodes(parsed.template.nodes, variables, escapeNumeric);
};

const problems = (source: string) => {
  const parsed = parseDocumentTemplate(source, SCOPE);
  return parsed.ok ? [] : parsed.problems;
};

describe('the template language', () => {
  it('prints variables, optional blocks, lists (nested) and code blocks exactly as written', () => {
    const source = `Hi {{name}},
{{#if express}}express {{else}}standard {{/if}}order {{order.id}}:
{{#each items}}- {{label}}{{#if price}} at {{price}}{{/if}} {{> badge}}{{#each tags}}[{{this}}]{{/each}}
{{/each}}{{> statutory.footer}}`;
    expect(
      render(source, {
        name: 'Priya',
        express: false,
        order: { id: 'o1' },
        items: [
          { label: 'tile', price: '₹10', tags: ['a', 'b'] },
          { label: 'grout', price: null, tags: [] },
        ],
      }),
    ).toBe(`Hi Priya,
standard order o1:
- tile at ₹10 <b>tile</b>[a][b]
- grout <b>grout</b>
<p>Registered office: Bengaluru</p>`);
  });

  it('escapes every value, so a value cannot inject markup or script (XSS)', () => {
    const out = render('<p>{{name}}</p>', {
      name: '<script>alert(1)</script><img src=x onerror="alert(2)">\'&',
    });
    expect(out).toBe(
      '<p>&#60;script&#62;alert(1)&#60;/script&#62;&#60;img src=x onerror=&#34;alert(2)&#34;&#62;&#39;&#38;</p>',
    );
    expect(escapeNamed('<a href="x">\'&')).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  });

  it('reads own properties only, and prints nothing for a missing or null value', () => {
    expect(
      render('[{{name}}][{{order.id}}]', { name: null, order: Object.create({ id: 'x' }) }),
    ).toBe('[][]');
  });

  it('refuses raw output, helpers, undeclared names, parent paths and data variables', () => {
    expect(problems('{{{name}}}')[0]).toMatch(/Raw output/);
    expect(problems('{{&name}}')[0]).toMatch(/Raw output/);
    expect(problems('{{money name}}')[0]).toMatch(/plain variable/);
    expect(problems('{{name x=1}}')[0]).toMatch(/plain variable/);
    expect(problems('{{constructor}}')[0]).toMatch(/not a variable here/);
    expect(problems('{{order.__proto__}}')[0]).toMatch(/not a variable here/);
    expect(problems('{{#each items}}{{../name}}{{/each}}')[0]).toMatch(/Only names/);
    expect(problems('{{#each items}}{{@index}}{{/each}}')[0]).toMatch(/Only names/);
    expect(problems('{{#each items}}{{name}}{{/each}}')[0]).toMatch(/not a variable here/);
    expect(problems('{{"text"}}')[0]).toMatch(/Only names/);
  });

  it('allows only #if over declared blocks and #each over declared lists', () => {
    expect(problems('{{#if name}}x{{/if}}')[0]).toMatch(/not an optional block/);
    expect(problems('{{#each order}}x{{/each}}')[0]).toMatch(/not a list/);
    expect(problems('{{#with order}}x{{/with}}')[0]).toMatch(/Only \{\{#if/);
    expect(problems('{{#unless express}}x{{/unless}}')[0]).toMatch(/Only \{\{#if/);
    expect(problems('{{^express}}x{{/express}}')[0]).toMatch(/Only \{\{#if/);
    expect(problems('{{#if express}}a{{else if express}}b{{/if}}')[0]).toMatch(/else if/);
    expect(problems('{{#each items}}a{{else}}b{{/each}}')[0]).toMatch(/no \{\{else\}\}/);
    expect(problems('{{#each items as |i|}}a{{/each}}')[0]).toMatch(/Only \{\{#if/);
    expect(problems('{{~name~}}')[0]).toMatch(/plain variable/);
  });

  it('keeps statutory blocks out of blocks and unknown partials out', () => {
    expect(problems('{{#if express}}{{> statutory.footer}}{{/if}}')[0]).toMatch(/statutory block/);
    expect(problems('{{> nope}}')[0]).toMatch(/not a block of this document/);
    expect(problems('{{> (lookup name)}}')[0]).toMatch(/not a block of this document/);
    expect(problems('{{> note name}}')[0]).toMatch(/not a block of this document/);
    expect(problems('{{#> note}}x{{/note}}')[0]).toMatch(/not allowed/);
    expect(problems('{{#each items}}{{> note}}{{/each}}')[0]).toMatch(/not a block/);
    expect(problems('{{! a comment }}{{name}}')).toEqual([]);
  });

  it('names own partials and lists only, never the prototype’s', () => {
    expect(problems('{{> constructor}}')[0]).toMatch(/not a block of this document/);
    expect(problems('{{> __proto__}}')[0]).toMatch(/not a block of this document/);
    expect(problems('{{#each constructor}}{{label}}{{/each}}')[0]).toMatch(/not a list/);
  });

  it('refuses a template that does not parse or is too long', () => {
    expect(problems('{{#if express}}')[0]).toMatch(/not valid/);
    expect(problems('x'.repeat(200_001))[0]).toMatch(/longer than/);
  });
});

describe('the HTML allow-list', () => {
  const skeleton = (source: string) => {
    const parsed = parseDocumentTemplate(source, SCOPE);
    if (!parsed.ok) throw new Error(parsed.problems.join('; '));
    return htmlProblems(parsed.template.skeleton);
  };

  it('takes a plain document with its variables in text', () => {
    expect(
      skeleton(
        '<!doctype html><html lang="kn"><head><meta charset="utf-8"><title>{{name}}</title><style>p{color:#222}</style></head><body><table class="t"><tr><td colspan="2" style="text-align:right">{{name}}</td></tr></table></body></html>',
      ),
    ).toEqual([]);
  });

  it('refuses scripts, links, frames, forms, comments and event attributes', () => {
    expect(skeleton('<script>x</script>')).toContain('<script> is not allowed.');
    expect(skeleton('<a href="https://x">y</a>')).toContain('<a> is not allowed.');
    expect(skeleton('<iframe src="x"></iframe>')).toContain('<iframe> is not allowed.');
    expect(skeleton('<link rel="stylesheet" href="x">')).toContain('<link> is not allowed.');
    expect(skeleton('<p onclick="x">y</p>')[0]).toMatch(/onclick attribute is not allowed/);
    expect(skeleton('<p hidden>y</p>')[0]).toMatch(/hidden attribute is not allowed/);
    expect(skeleton('<!-- {{> statutory.footer}} -->')).toContain('HTML comments are not allowed.');
    expect(skeleton('<svg><text>x</text></svg>')).toContain('<svg> is not allowed.');
  });

  it('takes embedded pictures only', () => {
    expect(skeleton('<img src="https://cdn.example/logo.png">')[0]).toMatch(/embedded/);
    expect(skeleton('<img src="data:image/svg+xml;base64,PHN2Zz4=">')[0]).toMatch(/embedded/);
    expect(skeleton('<img src="data:image/png;base64,iVBORw0KGgo=" alt="Logo">')).toEqual([]);
    expect(skeleton('<img alt="none">')[0]).toMatch(/embedded data/);
  });

  it('keeps {{…}} out of tags and stylesheets', () => {
    expect(skeleton('<p class="{{name}}">x</p>')[0]).toMatch(/text only/);
    expect(skeleton('<p {{name}}>x</p>')[0]).toMatch(/text only/);
    expect(skeleton('<style>p{color:{{name}};}</style>')[0]).toMatch(/inside <style>/);
  });

  it('reads the HTML as the browser does, whichever branch prints', () => {
    // `</ ` opens a bogus comment to the next `>`: the script is not inside the class.
    expect(skeleton('</ <p class="><script>x</script>">').length).toBeGreaterThan(0);
    expect(skeleton('<{{name}} class="x">')[0]).toMatch(/cannot follow </);
    expect(skeleton('{{#if express}}<{{/if}}img src=x>')[0]).toMatch(/cannot follow </);
    // Printed without the title, the script would be markup.
    expect(skeleton('{{#if express}}<title>{{/if}}<script>x</script></title>')).toContain(
      '{{#if}}, {{else}} and {{#each}} cannot open or close inside <title>.',
    );
    expect(skeleton('<title>{{name}}</title>')).toEqual([]);
  });

  it('refuses character references in a style attribute, which the browser decodes', () => {
    expect(skeleton('<p style="display:&#110;one">x</p>')[0]).toMatch(/character references/);
    expect(skeleton('<p style="background:u&#114;l(https://x)">x</p>')[0]).toMatch(
      /character references/,
    );
    expect(sanitiseHtmlStyles('<p class=" style=x" style="d&#105;splay:none">x</p>')).toBe(
      '<p class=" style=x" style="">x</p>',
    );
  });

  it('refuses CSS the sanitiser would change, in a stylesheet or an attribute', () => {
    expect(skeleton('<style>p{display:none}</style>')[0]).toMatch(/display: none/);
    expect(skeleton('<p style="position:fixed;top:-999px">x</p>').length).toBe(2);
  });
});

describe('the CSS sanitiser', () => {
  const TODAY = `body{font:12px/1.5 system-ui,sans-serif;color:#222}h1{font-size:18px;margin:0 0 4px}
table{width:100%;border-collapse:collapse;margin-top:16px}td,th{border:1px solid #ccc;padding:6px;text-align:left}
.n{text-align:right}.muted{color:#666}`;

  it('returns clean CSS character for character (today’s frames)', () => {
    expect(sanitiseStylesheet(TODAY)).toEqual({ css: TODAY, removed: [] });
    const report = `
header{background:#1b5e20;color:#fff;padding:1.4rem 2.5rem}
header .title{font-size:1rem;opacity:.9}
.condition{display:inline-block;border-radius:.3rem}
.photos{display:flex;flex-wrap:wrap;gap:.4rem}
.photos img{width:160px;height:120px;object-fit:cover;border:1px solid #ccc}
.room{page-break-inside:avoid}
`;
    expect(sanitiseStylesheet(report)).toEqual({ css: report, removed: [] });
    expect(sanitiseStylesheet('p{color:rgb(0,0,0);background:rgba(0,0,0,.5)}').removed).toEqual([]);
  });

  it('removes what hides text', () => {
    const cases = [
      'display:none',
      'visibility:hidden',
      'opacity:0',
      'opacity:.2',
      'font-size:2px',
      'font-size:3pt',
      'font-size:0.2rem',
      'font-size:.5em',
      'font-size:50%',
      'font-size:smaller',
      'font:1px serif',
      'position:fixed',
      'position:absolute',
      'top:-9999px',
      'left:-9999px',
      'transform:translateX(-9999px)',
      'clip-path:inset(50%)',
      'clip:rect(0 0 0 0)',
      'margin-left:-9999px',
      'text-indent:-9999px',
      'letter-spacing:-5px',
      'color:transparent',
      'color:rgba(0,0,0,0)',
      'color:#0000',
      'color:#00000000',
      'z-index:-1',
      'filter:opacity(0)',
      'overflow:hidden',
      'display:table-column',
      'margin:0-999px',
      'font:0 serif',
      'font:0.1vw serif',
      'font:1e-1px serif',
      'font-size:0.5rem',
      'color:rgb(0 0 0 / 1%)',
      'color:oklch(0 0 0 / 0)',
      'color:#00000010',
    ];
    for (const declaration of cases) {
      const out = sanitiseStylesheet(`p{${declaration};color:#222}`);
      expect(out.css, declaration).toBe('p{color:#222}');
      expect(out.removed, declaration).toHaveLength(1);
    }
  });

  it('removes what reaches out or computes', () => {
    for (const declaration of [
      'background:url(https://evil.example/x.png)',
      'background-color:expression(alert(1))',
      'color:var(--x)',
      'width:calc(100% - 1px)',
      'background:\\75 rl(x)',
      'font-family:"a" url(x)',
    ]) {
      expect(sanitiseStylesheet(`p{${declaration}}`).css, declaration).toBe('p{}');
    }
  });

  it('removes at-rules, comments and odd rules', () => {
    const out = sanitiseStylesheet(
      '@import url(https://x/y.css);p{color:#222}/* hi */@font-face{font-family:x;src:url(x)}@media print{p{display:none}}h1{x}',
    );
    expect(out.css).toBe('p{color:#222}h1{}');
    expect(out.removed).toHaveLength(4);
  });

  it('reads strings, comments and brackets as the browser does', () => {
    for (const css of [
      'p{font-family:"x\n;display:none}',
      "p{font-family:'x;display:none}",
      'p{font-family:x/*"*/;display:none}',
      'p{color:red/*}*/;display:none} q{color:red}',
      'p{color:rgb(0}a);display:none;b{color:red}',
      'p{font-family:"a}b"}',
    ]) {
      const out = sanitiseStylesheet(css);
      expect(out.removed.length, css).toBeGreaterThan(0);
      expect(out.css, css).not.toMatch(/display:none/);
    }
    expect(sanitiseDeclarations('font-family:"x\n;display:none').css).toBe('');
    expect(sanitiseDeclarations('color:#222/* note */').css).toBe('color:#222');
  });

  it('fixes the root size', () => {
    expect(sanitiseStylesheet('html{font-size:1px}').css).toBe('html{}');
    expect(sanitiseStylesheet(':root{font:20px serif}').css).toBe(':root{}');
  });

  it('sanitises a style attribute’s declarations', () => {
    expect(sanitiseDeclarations('color:#222; display:none ;font-weight:700')).toEqual({
      css: 'color:#222;font-weight:700',
      removed: ['display: none (it hides text)'],
    });
  });

  it('sanitises the CSS of a rendered page and leaves clean pages as they are', () => {
    const clean =
      '<html><head><style>p{color:#222}</style></head><body><p style="color:#333">x</p></body></html>';
    expect(sanitiseHtmlStyles(clean)).toBe(clean);
    expect(
      sanitiseHtmlStyles('<style>p{display:none}</style><p style="opacity:0;color:#333">x</p>'),
    ).toBe('<style>p{}</style><p style="color:#333">x</p>');
  });
});

describe('visibleText', () => {
  it('is the printed text: no head, title, style or comments; entities decoded', () => {
    expect(
      visibleText(
        '<html><head><title>T</title><style>p{color:red}</style></head><body><!-- c --><p>A&amp;B&#160;&#x20B9;1</p><p>Billed to <strong>X</strong></p></body></html>',
      ),
    ).toBe('A&B ₹1 Billed to X');
  });

  it('reads attribute values as attributes, not text', () => {
    expect(visibleText('<img alt="Billed > to" src="data:image/png;base64,AA=="><p>x</p>')).toBe(
      'x',
    );
  });
});

/** The code of what `fn` throws. */
const thrown = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  throw new Error('did not throw');
};

const KIND: DocumentKind = {
  kind: 'sample.doc',
  label: 'Sample',
  statutory: true,
  version: 1,
  variables: SCOPE,
  escape: escapeNumeric,
  shipped: '<html><body><h1>{{name}}</h1>{{> statutory.footer}}</body></html>',
  samples: [{ name: 'Sample', express: true, order: { id: 'o1' }, items: [] }],
};

describe('the statutory check', () => {
  it('passes the shipped template and every sample', () => {
    expect(templateProblems(KIND, KIND.shipped)).toEqual([]);
  });

  it('refuses a template without a locked block', () => {
    const out = templateProblems(KIND, '<html><body><h1>{{name}}</h1></body></html>');
    expect(out[0]).toMatch(new RegExp(`^${TEMPLATE_STATUTORY_MISSING}: \\{\\{> statutory.footer`));
  });

  it('refuses a locked block that does not print: in the title, or hidden by CSS', () => {
    expect(
      templateProblems(KIND, '<html><head><title>{{> statutory.footer}}</title></head></html>')[0],
    ).toMatch(new RegExp(`^${TEMPLATE_STATUTORY_MISSING}`));
    const hidden = templateProblems(
      KIND,
      '<style>.x{display:none}</style><div class="x">{{> statutory.footer}}</div>',
    );
    expect(hidden).toContain('CSS display: none (it hides text).');
  });

  it('renders with the shipped template, and refuses one whose real text lacks a block', () => {
    expect(renderDocument(KIND, null, { name: 'A' })).toBe(
      '<html><body><h1>A</h1><p>Registered office: Bengaluru</p></body></html>',
    );
    expect(
      thrown(() =>
        renderDocument(KIND, '<head><title>{{> statutory.footer}}</title></head>', { name: 'A' }),
      ),
    ).toBe(TEMPLATE_STATUTORY_MISSING);
    expect(thrown(() => renderDocument(KIND, '<p>{{name}}</p>', { name: 'A' }))).toBe(
      TEMPLATE_STATUTORY_MISSING,
    );
    expect(thrown(() => renderDocument(KIND, '<p>{{nope}}</p>{{> statutory.footer}}', {}))).toBe(
      'TEMPLATE_INVALID',
    );
  });
});

describe('the invoice kinds', () => {
  const invoice = invoiceDocumentKind('invoice.platform')!;

  it('ship today’s frame, which passes its own check', () => {
    expect(templateProblems(invoice, INVOICE_SHIPPED)).toEqual([]);
  });

  it('refuse an invoice template without the recipient’s GSTIN block', () => {
    const out = templateProblems(invoice, INVOICE_SHIPPED.replace('{{> statutory.recipient}}', ''));
    expect(out).toEqual([
      `${TEMPLATE_STATUTORY_MISSING}: {{> statutory.recipient}} must be printed on every document of this kind.`,
    ]);
  });

  it('refuse one that prints the GSTIN by hand instead of the locked block', () => {
    const out = templateProblems(
      invoice,
      INVOICE_SHIPPED.replace(
        '{{> statutory.recipient}}',
        '<p>Billed to {{recipient.name}} GSTIN {{recipient.gstin}}</p>',
      ),
    );
    expect(out[0]).toMatch(/statutory.recipient/);
  });

  it('take a restyled invoice in Kannada around the locked blocks', () => {
    const kannada = INVOICE_SHIPPED.replace('<html>', '<html lang="kn">')
      .replace('color:#222', 'color:#0d3b66;font-family:"Noto Sans Kannada",sans-serif')
      .replace(
        '{{#if debit}}Debit note{{else}}Tax invoice{{/if}}',
        '{{#if debit}}ಡೆಬಿಟ್ ಪತ್ರ{{else}}ತೆರಿಗೆ ಸರಕುಪಟ್ಟಿ{{/if}}',
      );
    expect(templateProblems(invoice, kannada)).toEqual([]);
    const html = renderDocument(
      invoice,
      kannada,
      INVOICE_SAMPLES[1] as unknown as Record<string, unknown>,
    );
    expect(html).toContain('ತೆರಿಗೆ ಸರಕುಪಟ್ಟಿ');
    expect(visibleText(html)).toContain('GSTIN 27AAAPZ1234C1Z9');
  });
});

describe('the parties’ names at one size (consumer-protection-2026.md CP4)', () => {
  const invoice = invoiceDocumentKind('invoice.supply')!;
  const sample = (n: number) => INVOICE_SAMPLES[n] as unknown as Record<string, unknown>;
  const OPEN = `<strong class="statutory-party" style="${STATUTORY_PARTY_STYLE}">`;
  const PARTY = /<strong class="statutory-party" style="([^"]*)">([^<]*)<\/strong>/g;
  /** Each party's name with its inline style, as the rendered document prints them. */
  const parties = (html: string) => [...html.matchAll(PARTY)].map((m) => [m[2], m[1]]);
  const at = (style: string, ...names: string[]) => names.map((name) => [name, style]);

  it('prints the supplier’s name and the platform’s in the same element, class and inline style', () => {
    const html = renderDocument(invoice, null, sample(0));
    expect(STATUTORY_PARTY_STYLE).toBe('font-size:12px !important;font-weight:700 !important');
    expect(parties(html)).toEqual(
      at(STATUTORY_PARTY_STYLE, 'Sample Tiles LLP', 'Sample Platform Private Limited'),
    );
    expect(html).toContain(`Issued on the supplier’s behalf by ${OPEN}`);
  });

  it('names the service provider on a s.9(5) invoice at the platform’s size', () => {
    const html = renderDocument(invoiceDocumentKind('invoice.platform')!, null, sample(2));
    // The platform signs it too (r.46(q), FG-05), at the same size.
    expect(parties(html)).toEqual(
      at(
        STATUTORY_PARTY_STYLE,
        'Sample Platform Private Limited',
        'Sample Plumbing Works',
        'Sample Platform Private Limited',
      ),
    );
    expect(visibleText(html)).toContain('Service provided by Sample Plumbing Works');
    // Without a provider (every other invoice), no line.
    expect(renderDocument(invoice, null, sample(1))).not.toContain('Service provided by');
  });

  it('keeps the names’ inline size whatever a template’s stylesheet does to their paragraphs', () => {
    // A stylesheet the sanitiser allows (6 px is its smallest size), shrinking the muted
    // paragraph that names the platform and enlarging the first one that names the supplier.
    const restyled = INVOICE_SHIPPED.replace(
      '</style>',
      '.muted{font-size:6px}p:first-of-type{font-size:28px}strong{font-size:9px !important}</style>',
    );
    expect(templateProblems(invoice, restyled)).toEqual([]);
    for (const n of [0, 2]) {
      const html = renderDocument(invoiceDocumentKind('invoice.platform')!, restyled, sample(n));
      // The stylesheet stays as written, and the inline `!important` style, which outranks
      // any stylesheet rule (even an `!important` one), survives sanitising unchanged.
      expect(html).toContain('.muted{font-size:6px}p:first-of-type{font-size:28px}');
      // Two parties, and on the s.9(5) sample (no IRN) the signatory's name (FG-05).
      expect(parties(html).map(([, style]) => style)).toEqual(
        Array(n === 0 ? 2 : 3).fill(STATUTORY_PARTY_STYLE),
      );
    }
    expect(sanitiseDeclarations(STATUTORY_PARTY_STYLE)).toEqual({
      css: STATUTORY_PARTY_STYLE,
      removed: [],
    });
    expect(sanitiseHtmlStyles(OPEN)).toBe(OPEN);
  });

  it('refuses any rule that styles the names, by their class or by the class attribute', () => {
    for (const css of [
      '.statutory-party{font-size:30px}',
      '.statutory-party { font-size: inherit; font-weight: 700; }',
      '.muted .statutory-party{font-weight:400}',
      'p,.statutory-party{color:#333}',
      '[class*=party]{font-size:8px}',
      'strong[class~="statutory-party"]{font-size:8px}',
    ]) {
      const out = sanitiseStylesheet(css);
      expect(out.removed[0], css).toMatch(/print at one size/);
      expect(out.css, css).toBe('');
    }
    const restyled = INVOICE_SHIPPED.replace('</style>', '.statutory-party{font-size:9px}</style>');
    expect(templateProblems(invoice, restyled)[0]).toMatch(/statutory-party .*print at one size/);
    expect(templateProblems(invoice, INVOICE_SHIPPED)).toEqual([]);
  });
});

describe('choosing a template', () => {
  const item = (key: string) => ({ key, html: key, ref: key });

  it('prefers the registration’s state, then its language, then English', () => {
    const items = [
      item('toolkit.quote:default:en'),
      item('toolkit.quote:default:kn'),
      item('toolkit.quote:state:29:en'),
      item('invoice.platform:default:kn'),
    ];
    expect(pickTemplate(items, 'toolkit.quote', { state: '29', language: 'kn' })?.key).toBe(
      'toolkit.quote:state:29:en',
    );
    expect(pickTemplate(items, 'toolkit.quote', { state: '27', language: 'kn' })?.key).toBe(
      'toolkit.quote:default:kn',
    );
    expect(pickTemplate(items, 'toolkit.quote', { language: 'hi' })?.key).toBe(
      'toolkit.quote:default:en',
    );
    expect(pickTemplate(items, 'invoice.platform', {})).toBeNull();
    expect(templateKey('credit_note', 'state:29', 'hi')).toBe('credit_note:state:29:hi');
  });

  it('falls back to the shipped template, without a ref, when a template cannot be used', () => {
    const vars = { name: 'A' };
    expect(renderWithFallback(KIND, null, vars)).toEqual({
      html: renderDocument(KIND, null, vars),
      ref: null,
    });
    const used = renderWithFallback(
      KIND,
      { key: 'k', html: '<h2>{{name}}</h2>{{> statutory.footer}}', ref: 'r1' },
      vars,
    );
    expect(used).toEqual({
      html: '<h2>A</h2><p>Registered office: Bengaluru</p>',
      ref: 'r1',
    });
    const fell = renderWithFallback(KIND, { key: 'k', html: '<h2>{{name}}</h2>', ref: 'r1' }, vars);
    expect(fell.ref).toBeNull();
    expect(fell.fallback?.code).toBe(TEMPLATE_STATUTORY_MISSING);
    expect(fell.html).toBe(renderDocument(KIND, null, vars));
  });
});

describe('Rule 46 fields and debit notes (gst-documents.md §2, FG-05)', () => {
  const sample = (n: number) => INVOICE_SAMPLES[n] as unknown as Record<string, unknown>;
  const shipped = (kind: string, n: number) =>
    visibleText(renderDocument(invoiceDocumentKind(kind)!, null, sample(n)));

  it('prints whether tax is payable on reverse charge on every sample', () => {
    for (const [n] of INVOICE_SAMPLES.entries()) {
      expect(shipped('invoice.platform', n)).toContain(
        'Whether tax is payable on reverse charge: No',
      );
    }
    const yes = { ...sample(1), reverseCharge: true };
    expect(
      visibleText(renderDocument(invoiceDocumentKind('invoice.platform')!, null, yes)),
    ).toContain('Whether tax is payable on reverse charge: Yes');
  });

  it('prints the signature block only on a document without an IRN', () => {
    expect(shipped('credit_note', 0)).not.toContain('Authorised signatory');
    expect(shipped('invoice.platform', 1)).toContain(
      'For Sample Platform Private Limited Authorised signatory',
    );
    expect(shipped('debit_note', 3)).toContain('For Sample Steel LLP Authorised signatory');
  });

  it('prints a debit note as one, against its invoice', () => {
    const text = shipped('debit_note', 3);
    expect(text).toContain('Debit note');
    expect(text).toContain('Debit note SAMPLE/2627/0004');
    expect(text).toContain('Against invoice SAMPLE/2627/0000 dated 2026-10-20');
    expect(text).not.toContain('Tax invoice');
  });

  it('refuses a template without the reverse-charge or signature block', () => {
    for (const block of ['statutory.reverse_charge', 'statutory.signature']) {
      const out = templateProblems(
        invoiceDocumentKind('debit_note')!,
        INVOICE_SHIPPED.replace(`{{> ${block}}}`, ''),
      );
      expect(out[0]).toContain(`{{> ${block}}} must be printed`);
    }
    expect(templateProblems(invoiceDocumentKind('debit_note')!, INVOICE_SHIPPED)).toEqual([]);
  });

  it('prints the shipped debit note as before (snapshot)', () => {
    expect(renderDocument(invoiceDocumentKind('debit_note')!, null, sample(3))).toMatchSnapshot();
    expect(
      renderDocument(invoiceDocumentKind('invoice.platform')!, null, sample(1)),
    ).toMatchSnapshot();
  });
});
