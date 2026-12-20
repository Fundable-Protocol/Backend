import test from 'node:test';
import assert from 'node:assert/strict';
import * as Sentry from '@sentry/node';
import type { Response } from 'express';

import type { IRequest } from '../types/global';
import {
    captureRequestError,
    closeSentry,
    initSentry,
    isSentryEnabled,
    scrubSentryEvent,
} from '../utils/sentry';

const TEST_DSN = 'https://public@example.ingest.sentry.io/123456';

const createMockTransport = () => {
    const events: Sentry.ErrorEvent[] = [];

    const transport: Sentry.NodeOptions['transport'] = (options) =>
        Sentry.createTransport(options, async (request) => {
            const raw =
                typeof request.body === 'string'
                    ? request.body
                    : new TextDecoder().decode(request.body);

            const lines = raw.split('\n').filter(Boolean);
            for (let i = 1; i < lines.length; i += 2) {
                const header = JSON.parse(lines[i]) as { type?: string };
                if (header.type === 'event' && lines[i + 1]) {
                    events.push(JSON.parse(lines[i + 1]) as Sentry.ErrorEvent);
                }
            }

            return { statusCode: 200 };
        });

    return { transport, events };
};

test('initSentry stays disabled when SENTRY_DSN is unset', async () => {
    const previousDsn = process.env.SENTRY_DSN;
    delete process.env.SENTRY_DSN;

    try {
        await closeSentry();
        const initialized = initSentry();
        assert.equal(initialized, false);
        assert.equal(isSentryEnabled(), false);

        assert.doesNotThrow(() => {
            captureRequestError(new Error('unhandled error'));
        });
    } finally {
        if (previousDsn !== undefined) {
            process.env.SENTRY_DSN = previousDsn;
        }
    }
});

test('captureRequestError sends error with request ID, route, and scrubbed headers/body via mocked transport', async () => {
    const { transport, events } = createMockTransport();

    const initialized = initSentry({
        dsn: TEST_DSN,
        environment: 'test',
        transport,
    });
    assert.equal(initialized, true);
    assert.equal(isSentryEnabled(), true);

    try {
        const req = {
            method: 'POST',
            baseUrl: '/v1/campaigns',
            route: { path: '/:id/donate' },
            path: '/v1/campaigns/42/donate',
            originalUrl: '/v1/campaigns/42/donate',
            headers: {
                authorization: 'Bearer super-secret-jwt',
                cookie: 'session=secret-cookie',
                'x-api-key': 'secret-api-key',
                'x-request-id': 'req-12345',
                'user-agent': 'fundable-test-agent',
            },
            body: {
                password: 'my-secret-password',
                amount: 100,
            },
        } as unknown as IRequest;

        const res = {
            locals: { requestId: 'req-12345' },
        } as unknown as Response;

        captureRequestError(new Error('Unexpected database failure'), req, res);

        await Sentry.flush(2000);

        assert.equal(events.length, 1);

        const event = events[0];
        assert.equal(event.tags?.request_id, 'req-12345');
        assert.equal(event.tags?.route, '/v1/campaigns/:id/donate');
        assert.equal(event.tags?.method, 'POST');

        // Sensitive headers and body must be scrubbed
        assert.equal(event.request?.headers?.authorization, '[Filtered]');
        assert.equal(event.request?.headers?.cookie, '[Filtered]');
        assert.equal(event.request?.headers?.['x-api-key'], '[Filtered]');
        assert.equal(event.request?.data, '[Filtered]');

        // Non-sensitive headers remain intact
        assert.equal(
            event.request?.headers?.['user-agent'],
            'fundable-test-agent'
        );
    } finally {
        await closeSentry();
    }
});

test('scrubSentryEvent scrubs auth headers, cookies, and request body case-insensitively', () => {
    const event = {
        request: {
            headers: {
                Authorization: 'Bearer secret',
                'X-Auth-Token': 'token-123',
                Cookie: 'sid=abc',
                'Content-Type': 'application/json',
            },
            data: { secret: 'value' },
            cookies: { sid: 'abc' },
        },
    } as unknown as Sentry.ErrorEvent;

    const scrubbed = scrubSentryEvent(event);

    assert.equal(scrubbed.request?.headers?.Authorization, '[Filtered]');
    assert.equal(scrubbed.request?.headers?.['X-Auth-Token'], '[Filtered]');
    assert.equal(scrubbed.request?.headers?.Cookie, '[Filtered]');
    assert.equal(scrubbed.request?.headers?.['Content-Type'], 'application/json');
    assert.equal(scrubbed.request?.data, '[Filtered]');
    assert.equal(scrubbed.request?.cookies, undefined);
});
