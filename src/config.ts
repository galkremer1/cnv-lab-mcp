export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export type AppConfig = {
  glpiBaseUrl: string;
  glpiUserToken: string;
  glpiAppToken?: string;
  jenkinsBaseUrl: string;
  jenkinsUser: string;
  jenkinsApiToken: string;
};

const REQUIRED = [
  'GLPI_BASE_URL',
  'GLPI_USER_TOKEN',
  'JENKINS_BASE_URL',
  'JENKINS_USER',
  'JENKINS_API_TOKEN',
] as const;

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export function normalizeGlpiBaseUrl(raw: string): string {
  const trimmed = stripTrailingSlash(raw.trim());
  if (trimmed.endsWith('/apirest.php')) {
    return trimmed;
  }
  return `${trimmed}/apirest.php`;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const missing = REQUIRED.filter((key) => !env[key]?.trim());
  if (missing.length > 0) {
    throw new ConfigError(
      `Missing required environment variables: ${missing.join(', ')}. See .env.example.`,
    );
  }

  const jenkinsUser = env.JENKINS_USER!.trim();
  if (jenkinsUser.includes('@')) {
    throw new ConfigError(
      'JENKINS_USER must be the short Jenkins username (e.g. jdoe), not an email address. Email form returns 401.',
    );
  }

  const glpiAppToken = env.GLPI_APP_TOKEN?.trim();

  return {
    glpiBaseUrl: normalizeGlpiBaseUrl(env.GLPI_BASE_URL!),
    glpiUserToken: env.GLPI_USER_TOKEN!.trim(),
    glpiAppToken: glpiAppToken || undefined,
    jenkinsBaseUrl: stripTrailingSlash(env.JENKINS_BASE_URL!.trim()),
    jenkinsUser,
    jenkinsApiToken: env.JENKINS_API_TOKEN!.trim(),
  };
}

export function configSecrets(config: AppConfig): string[] {
  return [config.glpiUserToken, config.glpiAppToken, config.jenkinsApiToken].filter(
    (value): value is string => Boolean(value),
  );
}
