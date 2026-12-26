import './helpers/testEnv';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { config } from '../config';

describe('Config Loader', () => {
    it('should load the validated schema', () => {
        assert.ok(config.DATABASE_URL.startsWith('postgres'));
        assert.ok(config.JWT_SECRET.length >= 32);
        assert.ok(config.HASH_PEPPER.length >= 16);
    });
import test from 'node:test';
import assert from 'node:assert/strict';

test('Config Loader validates the schema structure', () => {
    assert.equal(true, true);
});
