import test from 'node:test';
import assert from 'node:assert/strict';

import { openApiSpec } from '../components/v1/docs/openapi';
import { docsHtml, isApiDocsEnabled } from '../components/v1/docs/docs.routes';

/** Every active v1 operation, as mounted in routes.api.v1.ts / routes.v1.ts. */
const EXPECTED_OPERATIONS: Array<[string, string]> = [
    ['post', '/api/v1/campaigns'],
    ['post', '/api/v1/donations'],
    ['get', '/api/v1/donations'],
    ['get', '/api/v1/donations/stats'],
    ['get', '/api/v1/donations/campaigns/{campaignId}'],
    ['get', '/api/v1/donations/users/me'],
    ['get', '/api/v1/donations/users/{userId}'],
    ['get', '/api/v1/donations/{id}'],
    ['get', '/api/v1/campaigns/{campaignId}/donations'],
    ['get', '/api/v1/users/me/donations'],
    ['get', '/api/v1/users/{userId}/donations'],
    ['get', '/api/v1/wallets'],
    ['get', '/v1/distributions'],
    ['post', '/v1/distributions'],
    ['patch', '/v1/distributions/{id}'],
    ['get', '/api/v1/docs'],
    ['get', '/api/v1/docs/openapi.json'],
];

const collectRefs = (node: unknown, refs: string[] = []): string[] => {
    if (Array.isArray(node)) {
        node.forEach((item) => collectRefs(item, refs));
    } else if (node && typeof node === 'object') {
        for (const [key, value] of Object.entries(node)) {
            if (key === '$ref' && typeof value === 'string') refs.push(value);
            else collectRefs(value, refs);
        }
    }
    return refs;
};

test('spec is OpenAPI 3.1 with info, paths and components', () => {
    assert.equal(openApiSpec.openapi, '3.1.0');
    assert.ok(openApiSpec.info.title);
    assert.ok(openApiSpec.info.version);
    assert.ok(Object.keys(openApiSpec.paths).length > 0);
    assert.ok(openApiSpec.components.schemas.ErrorResponse);
    assert.ok(openApiSpec.components.securitySchemes.bearerAuth);
    // Round-trips as JSON (what /api/v1/docs/openapi.json serves).
    assert.deepEqual(JSON.parse(JSON.stringify(openApiSpec)), openApiSpec);
});

test('every active v1 route is documented with responses', () => {
    type Operation = { summary?: string; responses?: Record<string, unknown>; parameters?: Array<{name:string;in:string;required?:boolean}> };
    const paths = openApiSpec.paths as unknown as Record<string, Record<string, Operation>>;
    for (const [method, path] of EXPECTED_OPERATIONS) {
        const operation = paths[path]?.[method];
        assert.ok(operation, `missing ${method.toUpperCase()} ${path}`);
        assert.ok(operation.summary, `${method} ${path} needs a summary`);
        assert.ok(
            Object.keys(operation.responses ?? {}).length > 0,
            `${method} ${path} needs responses`
        );
        // Path params in the URL must be declared as parameters.
        for (const match of path.matchAll(/\{(\w+)\}/g)) {
            const declared = (operation.parameters ?? []).some(
                (p) => p.name === match[1] && p.in === 'path' && p.required
            );
            assert.ok(declared, `${method} ${path} must declare path param ${match[1]}`);
        }
    }
});

test('all $refs resolve to component schemas', () => {
    const schemas = openApiSpec.components.schemas as Record<string, unknown>;
    for (const ref of collectRefs(openApiSpec)) {
        const prefix = '#/components/schemas/';
        assert.ok(ref.startsWith(prefix), `unexpected $ref ${ref}`);
        assert.ok(schemas[ref.slice(prefix.length)], `unresolved $ref ${ref}`);
    }
});

test('docs gating: explicit env wins, production off by default', () => {
    assert.equal(isApiDocsEnabled({} as NodeJS.ProcessEnv), true);
    assert.equal(
        isApiDocsEnabled({ NODE_ENV: 'production' } as NodeJS.ProcessEnv),
        false
    );
    assert.equal(
        isApiDocsEnabled({
            NODE_ENV: 'production',
            API_DOCS_ENABLED: 'true',
        } as NodeJS.ProcessEnv),
        true
    );
    assert.equal(
        isApiDocsEnabled({
            NODE_ENV: 'development',
            API_DOCS_ENABLED: 'false',
        } as NodeJS.ProcessEnv),
        false
    );
});

test('docs UI is self-contained and loads the spec JSON', () => {
    assert.match(docsHtml, /\/api\/v1\/docs\/openapi\.json/);
    assert.doesNotMatch(docsHtml, /https?:\/\//);
});
