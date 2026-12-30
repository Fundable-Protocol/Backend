import { describe, it } from 'node:test';
import assert from 'node:assert';
import { config } from '../config';

describe('Config Loader', () => {
    it('should validate the schema structure', () => {
        assert.strictEqual(typeof config.PORT, 'number');
        assert.strictEqual(typeof config.DATABASE_PORT, 'number');
    });
});
