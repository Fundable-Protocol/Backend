// Default environment values for the unit test suite. Existing process.env
// values win, so callers can override any key.
const testEnvDefaults: Record<string, string> = {
    DATABASE_HOST: 'localhost',
    DATABASE_PORT: '5432',
    DATABASE_USERNAME: 'postgres',
    DATABASE_PASSWORD: 'postgres',
    DATABASE_NAME: 'fundable_test',
    DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/fundable_test',
};

for (const [key, value] of Object.entries(testEnvDefaults)) {
    if (!process.env[key]) {
        process.env[key] = value;
    }
}
