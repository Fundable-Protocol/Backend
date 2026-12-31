import './helpers/testEnv';

import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { NextFunction, Response } from 'express';

import fingerprintMiddleware from '../appMiddlewares/fingerprint.middleware';
import type { IRequest } from '../types/global';

const sha256 = (value: string) =>
    crypto.createHash('sha256').update(value).digest('hex');

const makeRequest = (
    headers: Record<string, string | string[]> = {},
    ip?: string,
    remoteAddress?: string
) => ({ headers, ip, socket: { remoteAddress } }) as unknown as IRequest;

const run = (req: IRequest) => {
    const next = mock.fn();
    fingerprintMiddleware(req, {} as Response, next as unknown as NextFunction);
    return next;
};

describe('fingerprintMiddleware', () => {
    it('hashes user-agent, ip, accept-language and accept with SHA-256', () => {
        const req = makeRequest(
            {
                'user-agent': 'Mozilla/5.0',
                accept: 'application/json',
                'accept-language': 'en-US',
            },
            '10.0.0.1'
        );

        const next = run(req);

        const expected = sha256(
            ['Mozilla/5.0', '10.0.0.1', 'en-US', 'application/json'].join('||')
        );
        assert.equal(req.fingerprint?.hash, expected);
        assert.match(req.fingerprint!.hash, /^[0-9a-f]{64}$/);
        assert.deepEqual(req.fingerprint?.components, {
            userAgent: 'Mozilla/5.0',
            language: 'en-US',
            ip: '10.0.0.1',
        });
        assert.equal(next.mock.callCount(), 1);
        assert.deepEqual(next.mock.calls[0].arguments, []);
    });

    it('is deterministic for identical requests', () => {
        const headers = { 'user-agent': 'UA', accept: '*/*' };
        const a = makeRequest({ ...headers }, '1.1.1.1');
        const b = makeRequest({ ...headers }, '1.1.1.1');

        run(a);
        run(b);

        assert.equal(a.fingerprint?.hash, b.fingerprint?.hash);
    });

    it('changes when any hashed header changes', () => {
        const base = {
            'user-agent': 'UA',
            accept: '*/*',
            'accept-language': 'en',
        };
        const hashOf = (
            headers: Record<string, string>,
            ip = '1.1.1.1'
        ) => {
            const req = makeRequest(headers, ip);
            run(req);
            return req.fingerprint!.hash;
        };

        const original = hashOf(base);
        assert.notEqual(hashOf({ ...base, 'user-agent': 'UA2' }), original);
        assert.notEqual(hashOf({ ...base, accept: 'text/html' }), original);
        assert.notEqual(
            hashOf({ ...base, 'accept-language': 'fr' }),
            original
        );
        assert.notEqual(hashOf(base, '2.2.2.2'), original);
        // Headers outside the fingerprint do not affect it.
        assert.equal(hashOf({ ...base, 'x-custom': 'ignored' }), original);
    });

    it('uses empty strings for missing headers', () => {
        const req = makeRequest({}, undefined, undefined);

        run(req);

        assert.equal(req.fingerprint?.hash, sha256('||||||'));
        assert.deepEqual(req.fingerprint?.components, {
            userAgent: '',
            language: '',
            ip: '',
        });
    });

    it('resolves the ip from proxy headers before req.ip', () => {
        const realIp = makeRequest(
            { 'x-real-ip': '9.9.9.9', 'x-forwarded-for': '8.8.8.8' },
            '1.1.1.1'
        );
        run(realIp);
        assert.equal(realIp.fingerprint?.components.ip, '9.9.9.9');
        assert.equal(realIp.fingerprint?.hash, sha256('||9.9.9.9||||'));

        const forwarded = makeRequest(
            { 'x-forwarded-for': '8.8.8.8, 7.7.7.7' },
            '1.1.1.1'
        );
        run(forwarded);
        assert.equal(forwarded.fingerprint?.components.ip, '8.8.8.8');

        const socketOnly = makeRequest({}, undefined, '6.6.6.6');
        run(socketOnly);
        assert.equal(socketOnly.fingerprint?.components.ip, '6.6.6.6');
    });
});
