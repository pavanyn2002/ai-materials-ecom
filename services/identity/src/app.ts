import { createApp, type ZodApp } from '@platform/http';
import type { Clock, Edition } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Db } from '@platform/outbox';
import { createAddressService } from './addresses';
import { createApiKeys } from './auth/api-keys';
import { createUserAdmin } from './admin';
import {
  createChallenges,
  DEFAULT_OTP_POLICY,
  type OtpPolicy,
  type OtpTestContacts,
} from './auth/challenges';
import { createContactService } from './auth/contacts';
import { createOtpService } from './auth/otp';
import { looksLikeJwt, type ServiceTokenSigner } from './auth/service-tokens';
import { createSessionService, type SessionService } from './auth/sessions';
import { createConsentService } from './consents';
import type { IdentityCrypto } from './crypto';
import type { Messenger } from './messenger';
import { createOrgService } from './orgs/service';
import { createPersonalData } from './personal-data';
import type { IdentitySettings } from './settings';
import { registerRoutes } from './routes';
import { registerAccountRoutes } from './routes-account';
import { createLocaleService } from './locale';
import { registerApiKeyRoutes } from './routes-api-keys';
import { registerAdminRoutes } from './routes-admin';
import { registerInternalRoutes } from './routes-internal';
import { registerOpsRoutes } from './routes-ops';
import { registerOrgRoutes } from './routes-orgs';
import { registerPersonalDataRoutes } from './routes-personal-data';
import { createStaffService } from './staff/service';
import { createStaffSso, type StaffSsoConfig, type StaffTestSignIn } from './staff/sso';

export const SERVICE_NAME = 'identity';

export interface IdentityDeps {
  db: Db;
  crypto: IdentityCrypto;
  clock: Clock;
  messenger: Messenger;
  signer: ServiceTokenSigner;
  otpPolicy?: Partial<OtpPolicy>;
  /** Supply to share the session cache with callers (tests); created otherwise. */
  sessions?: SessionService;
  /** Staff sign-in; staff routes answer STAFF_SSO_DISABLED (503) without it. */
  staffSso?: StaffSsoConfig;
  /** Staging only: fixed, unsent codes for these contacts (R0-16). */
  otpTestContacts?: OtpTestContacts;
  /** Staging only: POST /v1/auth/staff/test-session for the smoke suite (R0-16). */
  staffTestSignIn?: StaffTestSignIn;
  /** Values on core-api's register (configuration.md S3); the shipped ones when not given. */
  settings?: IdentitySettings;
  /** The organisation kinds people may open themselves; every kind when not given. */
  selfServeKinds?: readonly string[];
  /**
   * The edition (editions.md E-D9): the kinds of business it has, and seller API keys only with
   * Materials. Combined when not given.
   */
  edition?: Edition;
  /** A vendor business's seats on its plan, from Network (pro-subscription.md P8). */
  seats?: (orgId: string) => Promise<number>;
  logger?: Logger | false;
}

/** Builds the Identity HTTP app (docs/design/identity.md). */
export async function buildApp(deps: IdentityDeps): Promise<ZodApp> {
  const { db, crypto, clock, messenger } = deps;
  const sessions = deps.sessions ?? createSessionService({ db, clock });
  const challenges = createChallenges({
    db,
    crypto,
    clock,
    messenger,
    policy: { ...DEFAULT_OTP_POLICY, ...deps.otpPolicy },
    ...(deps.otpTestContacts ? { testContacts: deps.otpTestContacts } : {}),
  });
  const base = { db, crypto, clock, sessions };

  return createApp(
    {
      service: SERVICE_NAME,
      title: 'Identity & Accounts',
      logger: deps.logger ?? false,
      // Identity verifies its own tokens locally; other services use remoteAuthenticator.
      auth: {
        authenticate: (token) =>
          looksLikeJwt(token) ? deps.signer.verify(token) : sessions.resolve(token),
      },
    },
    (app) => {
      registerRoutes(app, {
        db,
        crypto,
        sessions,
        otp: createOtpService({ ...base, challenges, settings: deps.settings }),
      });
      registerAccountRoutes(app, {
        crypto,
        consents: createConsentService({ db, clock, settings: deps.settings }),
        contacts: createContactService({ db, crypto, clock, challenges }),
        locale: createLocaleService({ db, clock }),
      });
      registerOrgRoutes(app, {
        orgs: createOrgService({
          ...base,
          messenger,
          settings: deps.settings,
          selfServeKinds: deps.selfServeKinds,
          edition: deps.edition,
          seats: deps.seats,
        }),
        addresses: createAddressService({ db, clock, settings: deps.settings }),
      });
      registerInternalRoutes(app, { db, crypto, signer: deps.signer, sessions });
      // Sellers' API keys (docs/design/seller-api.md §4.1).
      registerApiKeyRoutes(app, {
        keys: createApiKeys({ db, clock, edition: deps.edition }),
        clock,
      });
      registerPersonalDataRoutes(app, {
        personalData: createPersonalData(base),
        consents: createConsentService({ db, clock, settings: deps.settings }),
      });
      registerOpsRoutes(app, { db });
      registerAdminRoutes(app, {
        sso: createStaffSso({ ...base, ...(deps.staffSso ? { config: deps.staffSso } : {}) }),
        staff: createStaffService({ ...base, emailDomains: deps.staffSso?.emailDomains }),
        users: createUserAdmin(base),
        ...(deps.staffTestSignIn ? { testSignIn: deps.staffTestSignIn } : {}),
      });
    },
  );
}
