import * as Sentry from '@sentry/node';
import type { Response } from 'express';

import type { IRequest } from '../types/global';

const SENSITIVE_HEADER_KEYS = new Set([
    'authorization',
    'proxy-authorization',
    'cookie',
    'set-cookie',
    'x-api-key',
    'x-auth-token',
    'x-access-token',
    'x-refresh-token',
]);

const REDACTED = '[Filtered]';

let sentryEnabled = false;

export interface InitSentryOptions {
    dsn?: string;
    environment?: string;
    transport?: Sentry.NodeOptions['transport'];
}

export const scrubHeaders = (
    headers?: Record<string, unknown>
): Record<string, unknown> | undefined => {
    if (!headers) {
        return headers;
    }

    const scrubbed: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(headers)) {
        if (SENSITIVE_HEADER_KEYS.has(key.toLowerCase())) {
            scrubbed[key] = REDACTED;
        } else {
            scrubbed[key] = value;
        }
    }
    return scrubbed;
};

export const scrubSentryEvent = (
    event: Sentry.ErrorEvent
): Sentry.ErrorEvent => {
    if (event.request) {
        if (event.request.headers) {
            event.request.headers = scrubHeaders(
                event.request.headers as Record<string, unknown>
            ) as Record<string, string>;
        }

        if ('data' in event.request && event.request.data !== undefined) {
            event.request.data = REDACTED;
        }

        if ('cookies' in event.request && event.request.cookies !== undefined) {
            delete event.request.cookies;
        }
    }

    return event;
};

export const initSentry = (options: InitSentryOptions = {}): boolean => {
    const dsn = (options.dsn ?? process.env.SENTRY_DSN)?.trim();

    if (!dsn) {
        sentryEnabled = false;
        return false;
    }

    Sentry.init({
        dsn,
        environment: options.environment ?? process.env.NODE_ENV ?? 'development',
        tracesSampleRate: 0,
        beforeSend(event) {
            return scrubSentryEvent(event);
        },
        ...(options.transport ? { transport: options.transport } : {}),
    });

    sentryEnabled = true;
    return true;
};

export const isSentryEnabled = (): boolean => sentryEnabled;

const extractRequestId = (
    req?: IRequest,
    res?: Response
): string | undefined => {
    const localsRequestId = res?.locals?.requestId;
    if (typeof localsRequestId === 'string' && localsRequestId.trim()) {
        return localsRequestId.trim();
    }

    const reqWithId = req as (IRequest & { requestId?: string }) | undefined;
    if (typeof reqWithId?.requestId === 'string' && reqWithId.requestId.trim()) {
        return reqWithId.requestId.trim();
    }

    const headerValue = req?.headers?.['x-request-id'];
    if (typeof headerValue === 'string' && headerValue.trim()) {
        return headerValue.trim();
    }
    if (Array.isArray(headerValue) && headerValue[0]?.trim()) {
        return headerValue[0].trim();
    }

    return undefined;
};

const extractRoute = (req?: IRequest): string | undefined => {
    if (!req) {
        return undefined;
    }

    const routePath =
        typeof req.route?.path === 'string' ? req.route.path : undefined;
    if (routePath) {
        return `${req.baseUrl || ''}${routePath}`;
    }

    return req.path || req.originalUrl || undefined;
};

export const captureRequestError = (
    error: Error,
    req?: IRequest,
    res?: Response
): void => {
    if (!sentryEnabled) {
        return;
    }

    const requestId = extractRequestId(req, res);
    const route = extractRoute(req);

    Sentry.withScope((scope) => {
        if (requestId) {
            scope.setTag('request_id', requestId);
        }
        if (route) {
            scope.setTag('route', route);
        }
        if (req?.method) {
            scope.setTag('method', req.method);
        }

        if (req) {
            scope.addEventProcessor((event) => {
                event.request = {
                    ...event.request,
                    method: req.method,
                    url: req.originalUrl || req.url,
                    headers: { ...(req.headers as Record<string, string>) },
                    data: req.body,
                };
                return event;
            });
        }

        Sentry.captureException(error);
    });
};

export const closeSentry = async (timeout = 2000): Promise<boolean> => {
    sentryEnabled = false;
    return Sentry.close(timeout);
};
