// Staging's banner (docs/design/adaptability.md §10.4, R3-39): every app says, on every page,
// when it is the practice deployment with test data, so nobody mistakes it for the real one.
// Production and developers' stacks show nothing. The words come from the app, in its language.

/** The deployments an app knows (`APP_ENV`). */
export type AppEnvironment = 'development' | 'staging' | 'production';

/** Whether the banner shows: on staging only, never in production. */
export const showsEnvironmentBanner = (environment: string | undefined): boolean =>
  environment === 'staging';

export interface EnvironmentBannerProps {
  environment: AppEnvironment | undefined;
  /** "Staging — test data", in the page's language. */
  label: string;
}

export function EnvironmentBanner({ environment, label }: EnvironmentBannerProps) {
  if (!showsEnvironmentBanner(environment)) return null;
  return (
    <div className="ui-env-banner" role="note" data-environment={environment}>
      {label}
    </div>
  );
}
