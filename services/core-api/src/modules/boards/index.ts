// Moodboards public API (docs/design/storefront.md, client-boards.md). Other modules reach it only
// through what is exported here.
export * from './rules';
export * from './client-rules';
export * from './settings';
export {
  moodboardDecisions,
  moodboardItems,
  moodboards,
  moodboardShares,
  type Moodboard,
  type MoodboardDecision,
  type MoodboardItem,
  type MoodboardShare,
} from './schema';
export {
  createBoards,
  type BoardPorts,
  type BoardTemplate,
  type Boards,
  type BoardSummary,
} from './service';
export { createClientBoards, type ClientBoardPorts, type ClientBoards } from './client';
export { registerBoardRoutes } from './routes';
export { registerClientBoardRoutes } from './routes-client';
// Its part in a person's data rights (docs/design/data-rights.md §6).
export { boardsPersonalData } from './personal-data';
