// Languages public API (docs/design/adaptability.md §9; R3-34): the `i18n.languages.list` setting,
// the `translation_pack` definition kind, the service the routes and app.ts use, and its routes.
// The pure rules are exported for their tests. Nothing else reaches into this module.
export * from './definitions';
export * from './template-rules';
export { createLanguages, type Languages, type ServedPack } from './service';
export { registerLanguageRoutes } from './routes';
