// ICU-lite messages (docs/design/i18n.md §3): the parser and formatter live in
// `@platform/contracts/message-format` since R3-34, so core-api checks a translation pack's messages
// with the same parser the apps format them with (adaptability.md §9).
export * from '@platform/contracts/message-format';
