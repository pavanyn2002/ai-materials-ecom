// @platform/authz: principals, the permission registry and deny-by-default route checks.
export {
  acceptsApiKeys,
  authorize,
  authorizeApiKey,
  bearerToken,
  cityScopeOf,
  inCityScope,
  isApiKeyToken,
  validateDeclaration,
  type ApiKeyPrincipal,
  type Membership,
  type Principal,
  type PrincipalKind,
  type RouteAuth,
  type RouteKind,
} from './authorize';
export {
  API_KEY_SECURITY_SCHEME,
  installAuthz,
  requireApiKey,
  refreshPrincipal,
  requirePrincipal,
  SECURITY_SCHEME,
  type AuthzOptions,
} from './fastify';
export { isPermission, PERMISSIONS, type Permission } from './permissions';
export {
  remoteAuthenticator,
  serviceTokenProvider,
  type RemoteAuthOptions,
  type ServiceTokenProviderOptions,
} from './remote';
