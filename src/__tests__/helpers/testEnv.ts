/**
 * Provides the minimum environment required by src/config so that modules
 * importing it (logger, errorHandler, utils) can be loaded in unit tests
 * without a local .env file. Import this before any module under test.
 * Values already present in the environment are left untouched.
 */
const defaults: Record<string, string> = {
    DATABASE_URL: 'postgres://user:password@localhost:5432/db',
    DATABASE_HOST: 'localhost',
    DATABASE_PORT: '5432',
    DATABASE_USERNAME: 'user',
    DATABASE_PASSWORD: 'password',
    DATABASE_NAME: 'db',
    JWT_SECRET: 'test_jwt_secret_that_is_at_least_32_chars',
    HASH_PEPPER: 'test_hash_pepper_16+',
};

for (const [key, value] of Object.entries(defaults)) {
    if (!process.env[key]) process.env[key] = value;
}
