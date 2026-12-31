import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveDatabaseSslOptions } from '../config/persistence/database-ssl';

test('development without DATABASE_SSL stays frictionless (no SSL)', () => {
    assert.equal(resolveDatabaseSslOptions({ NODE_ENV: 'development' }), undefined);
    assert.equal(resolveDatabaseSslOptions({}), undefined);
});

test('production/staging default to SSL with certificate validation', () => {
    assert.deepEqual(resolveDatabaseSslOptions({ NODE_ENV: 'production' }), {
        rejectUnauthorized: true,
    });
    assert.deepEqual(resolveDatabaseSslOptions({ NODE_ENV: 'staging' }), {
        rejectUnauthorized: true,
    });
});

test('DATABASE_SSL=false disables SSL even in production', () => {
    assert.equal(
        resolveDatabaseSslOptions({ NODE_ENV: 'production', DATABASE_SSL: 'false' }),
        undefined
    );
});

test('DATABASE_SSL=true enables validated SSL in development', () => {
    assert.deepEqual(
        resolveDatabaseSslOptions({ NODE_ENV: 'development', DATABASE_SSL: 'true' }),
        { rejectUnauthorized: true }
    );
});

test('DATABASE_SSL_CA is passed through and still validates by default', () => {
    const ca = '-----BEGIN CERTIFICATE-----\\nMIIB\\n-----END CERTIFICATE-----';
    assert.deepEqual(
        resolveDatabaseSslOptions({ NODE_ENV: 'production', DATABASE_SSL_CA: ca }),
        {
            rejectUnauthorized: true,
            ca: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----',
        }
    );
});

test('rejectUnauthorized=false only when explicitly overridden', () => {
    assert.deepEqual(
        resolveDatabaseSslOptions({
            NODE_ENV: 'production',
            DATABASE_SSL_REJECT_UNAUTHORIZED: 'false',
        }),
        { rejectUnauthorized: false }
    );
});

test('boolean spellings are accepted case-insensitively', () => {
    assert.deepEqual(
        resolveDatabaseSslOptions({ NODE_ENV: 'development', DATABASE_SSL: 'YES' }),
        { rejectUnauthorized: true }
    );
    assert.equal(
        resolveDatabaseSslOptions({ NODE_ENV: 'production', DATABASE_SSL: '0' }),
        undefined
    );
});

test('invalid boolean values throw instead of silently weakening SSL', () => {
    assert.throws(
        () => resolveDatabaseSslOptions({ DATABASE_SSL: 'maybe' }),
        /DATABASE_SSL must be one of/
    );
    assert.throws(
        () =>
            resolveDatabaseSslOptions({
                NODE_ENV: 'production',
                DATABASE_SSL_REJECT_UNAUTHORIZED: 'nope',
            }),
        /DATABASE_SSL_REJECT_UNAUTHORIZED must be one of/
    );
});
