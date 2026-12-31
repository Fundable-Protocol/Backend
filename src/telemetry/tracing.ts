import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';

export interface TracingHandle {
    sdk: NodeSDK;
    endpoint: string;
    serviceName: string;
}

let activeSdk: NodeSDK | null = null;

export const resolveOtlpTracesUrl = (endpoint: string): string => {
    const trimmed = endpoint.trim().replace(/\/+$/, '');
    if (trimmed.endsWith('/v1/traces')) {
        return trimmed;
    }
    return `${trimmed}/v1/traces`;
};

export const initTracing = (
    env: NodeJS.ProcessEnv = process.env
): TracingHandle | null => {
    const rawEndpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
    if (!rawEndpoint) {
        return null;
    }

    if (activeSdk) {
        return {
            sdk: activeSdk,
            endpoint: resolveOtlpTracesUrl(rawEndpoint),
            serviceName: env.OTEL_SERVICE_NAME?.trim() || 'fundable-backend',
        };
    }

    const endpoint = resolveOtlpTracesUrl(rawEndpoint);
    const serviceName = env.OTEL_SERVICE_NAME?.trim() || 'fundable-backend';

    const traceExporter = new OTLPTraceExporter({
        url: endpoint,
    });

    const sdk = new NodeSDK({
        serviceName,
        traceExporter,
        instrumentations: [
            new HttpInstrumentation(),
            new ExpressInstrumentation(),
            new PgInstrumentation(),
        ],
    });

    sdk.start();
    activeSdk = sdk;

    return { sdk, endpoint, serviceName };
};

export const isTracingEnabled = (): boolean => activeSdk !== null;

export const shutdownTracing = async (): Promise<void> => {
    if (!activeSdk) {
        return;
    }
    const sdk = activeSdk;
    activeSdk = null;
    await sdk.shutdown();
};
