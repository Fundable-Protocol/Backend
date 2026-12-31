import { AsyncLocalStorage } from 'node:async_hooks';
import { NextFunction, Response } from 'express';
import { ulid } from 'ulidx';

import { IRequest } from '../types/global';

export const REQUEST_ID_HEADER = 'X-Request-Id';

const VALID_REQUEST_ID_PATTERN = /^[a-zA-Z0-9._-]{1,128}$/;

export const requestIdStorage = new AsyncLocalStorage<string>();

export const isValidRequestId = (value: unknown): value is string => {
    return typeof value === 'string' && VALID_REQUEST_ID_PATTERN.test(value);
};

export const getRequestId = (): string | undefined => {
    return requestIdStorage.getStore();
};

export const requestIdMiddleware = (
    req: IRequest,
    res: Response,
    next: NextFunction
): void => {
    const incoming = req.headers?.['x-request-id'];
    const candidate = Array.isArray(incoming) ? incoming[0] : incoming;
    const requestId = isValidRequestId(candidate) ? candidate : ulid();

    if (!res.locals) {
        res.locals = {};
    }
    res.locals.requestId = requestId;
    req.requestId = requestId;
    res.setHeader(REQUEST_ID_HEADER, requestId);

    requestIdStorage.run(requestId, () => {
        next();
    });
};

export default requestIdMiddleware;
