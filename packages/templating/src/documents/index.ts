// @platform/templating/documents: document templates (docs/design/adaptability.md §6.4, R3-30).
// The logic-less language, the HTML allow-list and CSS sanitiser, the statutory text check, the
// kinds' contract and the invoice kinds shared by Payments (which renders invoices) and core-api
// (which keeps the templates on its definition register).
export {
  BLOCK_MARK,
  MARK,
  MAX_TEMPLATE_CHARS,
  lookup,
  parseDocumentTemplate,
  renderNodes,
  type CodePartial,
  type ParsedTemplate,
  type Scope,
  type TemplateNode,
} from './language';
export {
  sanitiseDeclarations,
  sanitiseStylesheet,
  STATUTORY_PARTY_CLASS,
  STATUTORY_PARTY_STYLE,
  type Sanitised,
} from './css';
export { htmlProblems, sanitiseHtmlStyles, scanHtml, visibleText } from './html';
export {
  escapeNamed,
  escapeNumeric,
  missingStatutoryText,
  pickTemplate,
  renderDocument,
  renderWithFallback,
  SCOPE_PATTERN,
  templateKey,
  templateProblems,
  TEMPLATE_STATUTORY_MISSING,
  type DocumentKind,
  type TemplateItem,
  type TemplateScope,
} from './kind';
export {
  INVOICE_DOCUMENT_KINDS,
  INVOICE_SAMPLES,
  INVOICE_SHIPPED,
  INVOICE_VARIABLES,
  invoiceDocumentKind,
  type InvoiceLineVariables,
  type InvoiceVariables,
} from './invoice';
