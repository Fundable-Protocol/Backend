import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import express, {
    type NextFunction,
    type Request,
    type RequestHandler,
    type Response,
} from 'express';
import type { AddressInfo } from 'node:net';

import EnhancedRouter from '../utils/enhancedRouter';

type Layer = {
    route?: { stack: { method: string; handle: RequestHandler }[] };
    handle: RequestHandler;
};

const getStack = (router: EnhancedRouter) =>
    (router.getRouter() as unknown as { stack: Layer[] }).stack;

/** Invokes the wrapped handler registered on the first route and waits for settle. */
const invokeRouteHandler = async (router: EnhancedRouter, index = 0) => {
    const layer = getStack(router)[0];
    const handle = layer.route
        ? layer.route.stack[index].handle
        : layer.handle;
    const next = mock.fn();
    handle({} as Request, {} as Response, next as unknown as NextFunction);
    await new Promise((resolve) => setImmediate(resolve));
    return next;
};

describe('EnhancedRouter', () => {
    const methods = [
        'get',
        'post',
        'put',
        'delete',
        'patch',
        'options',
        'head',
    ] as const;

    for (const method of methods) {
        it(`${method}() forwards async rejections to next(error)`, async () => {
            const router = new EnhancedRouter();
            const error = new Error(`${method} failed`);
            router[method]('/x', async () => {
                throw error;
            });

            const next = await invokeRouteHandler(router);

            assert.equal(next.mock.callCount(), 1);
            assert.equal(next.mock.calls[0].arguments[0], error);
        });
    }

    it('all() and use() forward async rejections to next(error)', async () => {
        const error = new Error('rejected');

        const allRouter = new EnhancedRouter();
        allRouter.all('/x', () => Promise.reject(error));
        const allNext = await invokeRouteHandler(allRouter);
        assert.deepEqual(allNext.mock.calls[0].arguments, [error]);

        const useRouter = new EnhancedRouter();
        useRouter.use('/x', async () => {
            throw error;
        });
        const useNext = await invokeRouteHandler(useRouter);
        assert.deepEqual(useNext.mock.calls[0].arguments, [error]);
    });

    it('wraps every handler in a chain', async () => {
        const router = new EnhancedRouter();
        const error = new Error('second');
        router.post(
            '/x',
            (_req, _res, next) => next(),
            async () => {
                throw error;
            }
        );

        const first = await invokeRouteHandler(router, 0);
        assert.deepEqual(first.mock.calls[0].arguments, []);

        const second = await invokeRouteHandler(router, 1);
        assert.deepEqual(second.mock.calls[0].arguments, [error]);
    });

    it('does not call next when an async handler resolves', async () => {
        const router = new EnhancedRouter();
        router.get('/x', async () => undefined);

        const next = await invokeRouteHandler(router);
        assert.equal(next.mock.callCount(), 0);
    });

    it('delivers async errors to express error middleware end-to-end', async () => {
        const router = new EnhancedRouter();
        router.get('/ok', async (_req, res) => {
            res.json({ ok: true });
        });
        router.get('/fail', async () => {
            await Promise.resolve();
            throw new Error('async boom');
        });

        const app = express();
        app.use(router.getRouter());
        app.use(
            (err: Error, _req: Request, res: Response, _next: NextFunction) => {
                res.status(500).json({ caught: err.message });
            }
        );

        const server = app.listen(0);
        try {
            await new Promise((resolve) => server.once('listening', resolve));
            const { port } = server.address() as AddressInfo;
            const base = `http://127.0.0.1:${port}`;

            const ok = await fetch(`${base}/ok`);
            assert.equal(ok.status, 200);
            assert.deepEqual(await ok.json(), { ok: true });

            const fail = await fetch(`${base}/fail`);
            assert.equal(fail.status, 500);
            assert.deepEqual(await fail.json(), { caught: 'async boom' });
        } finally {
            server.closeAllConnections?.();
            await new Promise((resolve) => server.close(resolve));
        }
    });
});
