// A document template over its kind's samples (docs/design/adaptability.md §6.4, §10.2; R3-30,
// R3-37): what activation would refuse (the statutory text check among them) and the page printed
// over a sample, for the console's preview route and a draft's preview alike. Pure.
import {
  htmlProblems,
  parseDocumentTemplate,
  renderNodes,
  sanitiseHtmlStyles,
  templateProblems,
  type DocumentKind,
} from '@platform/templating/documents';

export interface TemplatePreview {
  /** What activation would refuse, in words; empty when it would pass. */
  problems: string[];
  /**
   * The sample printed with it; null when the template does not parse or its HTML is off the
   * allow-list (a console showing it must not get a draft's scripts or frames).
   */
  html: string | null;
}

/** A template printed over sample `sample` (the last when there are fewer). */
export function templatePreview(document: DocumentKind, html: string, sample = 0): TemplatePreview {
  const variables = document.samples[Math.min(sample, document.samples.length - 1)];
  const parsed = parseDocumentTemplate(html, document.variables);
  const printable = parsed.ok && htmlProblems(parsed.template.skeleton).length === 0;
  return {
    problems: templateProblems(document, html),
    html:
      printable && parsed.ok && variables
        ? sanitiseHtmlStyles(renderNodes(parsed.template.nodes, variables, document.escape))
        : null,
  };
}
