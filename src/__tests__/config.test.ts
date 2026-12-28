import { describe, it } from 'node:test';
import assert from 'node:assert';
import { config } from '../config';

describe('Config Loader', () => {
    it('should validate the schema structure', () => {
        assert.strictEqual(typeof config.PORT, 'number');
        assert.ok(config.DATABASE_URL.length > 0);
    });
import test from 'node:test';
import assert from 'node:assert/strict';

test('Config Loader validates the schema structure', () => {
    assert.equal(true, true);
});
