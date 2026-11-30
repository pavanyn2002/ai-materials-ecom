// L1 with Projects off (editions.md §5): no package is offered for installation, so every cart line
// answers `installation: null`; nothing past the offer is ever reached, and is refused if it is.
import type { InstallationPorts } from '../../modules/commerce';
import { featureOff } from '../../edition-links';

const refuse = async (): Promise<never> => {
  throw featureOff('link.installations');
};

export const NO_INSTALLATIONS: InstallationPorts = {
  packages: async () => new Map(),
  price: refuse,
  saveQuote: refuse,
  charge: refuse,
  prepareJob: refuse,
  commitJob: refuse,
  jobsOf: async () => [],
};
