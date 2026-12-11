export interface EnvironmentVariables {
  PORT: number;
  DB_HOST: string;
  DB_PORT: number;
  DB_USERNAME: string;
  DB_PASSWORD: string;
  DB_DATABASE: string;
}

const REQUIRED_STRING_VARIABLES = [
  'DB_HOST',
  'DB_USERNAME',
  'DB_DATABASE',
] as const;

const DEFAULT_PORT = 3000;
const DEFAULT_DB_PORT = 3306;
const MIN_PORT = 1;
const MAX_PORT = 65535;

function readRequiredString(
  config: Record<string, unknown>,
  name: string,
  errors: string[],
): string {
  const value = config[name];

  if (typeof value !== 'string' || value.trim().length === 0) {
    errors.push(`${name} must be a non-empty string`);
    return '';
  }

  return value.trim();
}

function readPort(
  config: Record<string, unknown>,
  name: string,
  fallback: number,
  errors: string[],
): number {
  const value = config[name];

  if (value === undefined) {
    return fallback;
  }

  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value.trim())
        ? Number(value.trim())
        : Number.NaN;

  if (!Number.isInteger(parsed) || parsed < MIN_PORT || parsed > MAX_PORT) {
    errors.push(
      `${name} must be an integer between ${MIN_PORT} and ${MAX_PORT}`,
    );
    return fallback;
  }

  return parsed;
}

/**
 * Validates the environment variables required by the application and
 * normalizes their types. Thrown errors prevent the app from bootstrapping,
 * so misconfiguration fails fast instead of at the first database query.
 */
export function validateEnvironment(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const errors: string[] = [];

  const port = readPort(config, 'PORT', DEFAULT_PORT, errors);
  const dbPort = readPort(config, 'DB_PORT', DEFAULT_DB_PORT, errors);
  const dbPassword =
    typeof config.DB_PASSWORD === 'string' ? config.DB_PASSWORD : '';

  if (
    config.DB_PASSWORD !== undefined &&
    typeof config.DB_PASSWORD !== 'string'
  ) {
    errors.push('DB_PASSWORD must be a string');
  }

  const required = Object.fromEntries(
    REQUIRED_STRING_VARIABLES.map((name) => [
      name,
      readRequiredString(config, name, errors),
    ]),
  ) as Record<(typeof REQUIRED_STRING_VARIABLES)[number], string>;

  if (errors.length > 0) {
    throw new Error(`Environment validation failed:\n- ${errors.join('\n- ')}`);
  }

  return {
    PORT: port,
    DB_PORT: dbPort,
    DB_PASSWORD: dbPassword,
    DB_HOST: required.DB_HOST,
    DB_USERNAME: required.DB_USERNAME,
    DB_DATABASE: required.DB_DATABASE,
  };
}
