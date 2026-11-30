// Personal-data breach register public API (docs/design/dpdp-loose-ends.md). Other modules reach
// it only through what is exported here.
export * from './rules';
export * from './settings';
export {
  dataBreaches,
  dataBreachNotices,
  dataBreachSteps,
  type DataBreach,
  type DataBreachNotice,
  type DataBreachStep,
} from './schema';
export {
  createBreaches,
  type BreachInput,
  type Breaches,
  type FactsInput,
  type NoticeInput,
  type StepInput,
} from './service';
export { registerBreachRoutes } from './routes';
