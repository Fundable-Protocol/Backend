import test from 'node:test';
import assert from 'node:assert/strict';

import initiateSeeding, {
    isProduction,
    seedDatabase,
} from '../config/persistence/seeder';

test('isProduction only matches NODE_ENV=production', () => {
    assert.equal(isProduction({ NODE_ENV: 'production' }), true);
    assert.equal(isProduction({ NODE_ENV: 'development' }), false);
    assert.equal(isProduction({ NODE_ENV: 'test' }), false);
    assert.equal(isProduction({}), false);
});

test('production guard: seedDatabase refuses without querying', async () => {
    let queries = 0;
    const db = {
        query: async () => {
            queries += 1;
            throw new Error('must not query in production');
        },
    };

    const result = await seedDatabase(db, { NODE_ENV: 'production' });

    assert.deepEqual(result, { seeded: false, reason: 'production' });
    assert.equal(queries, 0);
});

test('production guard: initiateSeeding exits safely without a database', async () => {
    const result = await initiateSeeding({ NODE_ENV: 'production' });
    assert.deepEqual(result, { seeded: false, reason: 'production' });
});

test('seedDatabase issues only idempotent inserts, twice', async () => {
    const statements: string[] = [];
    const db = {
        query: async (sql: string) => {
            statements.push(sql);
            return [];
        },
    };

    const first = await seedDatabase(db, { NODE_ENV: 'development' });
    const firstRun = [...statements];
    const second = await seedDatabase(db, { NODE_ENV: 'development' });

    assert.deepEqual(first, { seeded: true });
    assert.deepEqual(second, { seeded: true });
    assert.ok(firstRun.length >= 8);
    assert.deepEqual(statements.slice(firstRun.length), firstRun);
    for (const sql of firstRun) {
        assert.match(sql, /ON CONFLICT|WHERE NOT EXISTS/);
    }
    const joined = firstRun.join('\n');
    for (const table of [
        '"User"',
        '"wallet"',
        '"FeeConfig"',
        '"campaigns"',
        '"donations"',
        '"Distribution"',
        '"permissions"',
        '"roles"',
    ]) {
        assert.ok(joined.includes(table), `seeds ${table}`);
    }
});
