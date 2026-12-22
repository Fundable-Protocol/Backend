import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { configSchema as backendConfigSchema } from '../config';
import {
    configSchema as indexerConfigSchema,
    loadConfig as loadIndexerConfig,
} from '../../indexer/common/src/config/env';

const envExamplePath = resolve(__dirname, '../../.env.example');

const parseEnvExample = (): Record<string, string> => {
    const content = readFileSync(envExamplePath, 'utf8');
    const entries: Record<string, string> = {};

    for (const line of content.split(/\r?\n/)) {
        const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
        if (match) {
            entries[match[1]] = match[2];
        }
    }

    return entries;
};

test('.env.example defines every key in the backend config schema', () => {
    const exampleKeys = new Set(Object.keys(parseEnvExample()));
    const schemaKeys = Object.keys(backendConfigSchema.shape);

    const missing = schemaKeys.filter((key) => !exampleKeys.has(key));

    assert.deepEqual(
        missing,
        [],
        `.env.example is missing backend config keys: ${missing.join(', ')}`
    );
});

test('.env.example defines every key in the indexer config schema', () => {
    const exampleKeys = new Set(Object.keys(parseEnvExample()));
    const schemaKeys = Object.keys(indexerConfigSchema.shape);

    const missing = schemaKeys.filter((key) => !exampleKeys.has(key));

    assert.deepEqual(
        missing,
        [],
        `.env.example is missing indexer config keys: ${missing.join(', ')}`
    );
});

test('.env.example values satisfy the backend and indexer config schemas', () => {
    const exampleEnv = parseEnvExample();

    assert.equal(backendConfigSchema.safeParse(exampleEnv).success, true);
    assert.doesNotThrow(() => loadIndexerConfig(exampleEnv));
});
