export interface DatabaseSslOptions {
    rejectUnauthorized: boolean;
    ca?: string;
}

const TRUE_VALUES = new Set(['true', '1', 'yes', 'on']);
const FALSE_VALUES = new Set(['false', '0', 'no', 'off']);

const parseBoolean = (name: string, value: string): boolean => {
    const normalized = value.trim().toLowerCase();
    if (TRUE_VALUES.has(normalized)) return true;
    if (FALSE_VALUES.has(normalized)) return false;
    throw new Error(
        `${name} must be one of true/false, 1/0, yes/no, or on/off; got "${value}"`
    );
};

/**
 * Resolve PostgreSQL SSL options from the environment.
 *
 * - `DATABASE_SSL` explicitly enables/disables SSL. When unset, SSL is
 *   enabled in production/staging (preserving previous behaviour) and
 *   disabled in development/test so local setups stay frictionless.
 * - When SSL is enabled, server certificates are validated by default
 *   (`rejectUnauthorized: true`). Set
 *   `DATABASE_SSL_REJECT_UNAUTHORIZED=false` only as an explicit,
 *   deliberate override (e.g. a provider with a self-signed chain you
 *   cannot pin yet) — it re-opens the connection to MITM attacks.
 * - `DATABASE_SSL_CA` supplies a custom CA certificate (PEM). Escaped
 *   `\n` sequences are converted to real newlines so the certificate can
 *   be stored on a single line in an env file.
 */
export const resolveDatabaseSslOptions = (
    env: NodeJS.ProcessEnv = process.env
): DatabaseSslOptions | undefined => {
    const nodeEnv = (env.NODE_ENV ?? 'development').trim().toLowerCase();
    const sslEnabled =
        env.DATABASE_SSL === undefined || env.DATABASE_SSL.trim() === ''
            ? nodeEnv === 'production' || nodeEnv === 'staging'
            : parseBoolean('DATABASE_SSL', env.DATABASE_SSL);

    if (!sslEnabled) return undefined;

    const rejectUnauthorized =
        env.DATABASE_SSL_REJECT_UNAUTHORIZED === undefined ||
        env.DATABASE_SSL_REJECT_UNAUTHORIZED.trim() === ''
            ? true
            : parseBoolean(
                  'DATABASE_SSL_REJECT_UNAUTHORIZED',
                  env.DATABASE_SSL_REJECT_UNAUTHORIZED
              );

    const ca = env.DATABASE_SSL_CA?.trim()
        ? env.DATABASE_SSL_CA.trim().replace(/\\n/g, '\n')
        : undefined;

    return ca ? { rejectUnauthorized, ca } : { rejectUnauthorized };
};

export default resolveDatabaseSslOptions;
