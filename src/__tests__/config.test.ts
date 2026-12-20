import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppConfigs } from '../config';

const validEnvironment = {
    PORT: '3000',
    DATABASE_URL: 'postgres://user:password@localhost:5432/db',
    DATABASE_HOST: 'localhost',
    DATABASE_PORT: '5432',
    DATABASE_USERNAME: 'postgres',
    DATABASE_PASSWORD: 'postgres',
    DATABASE_NAME: 'db',
    JWT_SECRET: 'a'.repeat(32),
    HASH_PEPPER: 'b'.repeat(16),
    NODE_ENV: 'development',
    ALLOWED_ORIGINS: 'http://localhost:3000, http://localhost:3001',
    CAIRO_MOCK: 'true',
};

test('config loader returns the consumer-compatible appConfigs shape', () => {
    const config = createAppConfigs(validEnvironment);

    assert.equal(config.port, 3000);
    assert.equal(config.environment, 'development');
    assert.equal(config.isDev, true);
    assert.equal(config.isLocalDev, true);
    assert.equal(config.dbConfigs.DATABASE_NAME, 'db');
    assert.deepEqual(config.allowedOrigins, [
        'http://localhost:3000',
        'http://localhost:3001',
    ]);
});

test('config loader rejects missing database and auth values', () => {
    assert.throws(
        () => createAppConfigs({ ...validEnvironment, DATABASE_HOST: '', JWT_SECRET: 'short' }),
        /Invalid environment configuration/
    );
});

test('config loader requires Cairo credentials when mocking is disabled', () => {
    assert.throws(
        () => createAppConfigs({ ...validEnvironment, CAIRO_MOCK: 'false' }),
        /Invalid environment configuration/
    );
});
