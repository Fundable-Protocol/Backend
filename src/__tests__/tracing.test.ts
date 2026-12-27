import test from 'node:test';
import assert from 'node:assert/strict';

import {
    initTracing,
    isTracingEnabled,
    resolveOtlpTracesUrl,
    shutdownTracing,
} from '../telemetry/tracing';

test('resolveOtlpTracesUrl appends /v1/traces when missing', () => {
    assert.equal(
        resolveOtlpTracesUrl('http://localhost:4318'),
        'http://localhost:4318/v1/traces'
    );
    assert.equal(
        resolveOtlpTracesUrl('http://localhost:4318/'),
        'http://localhost:4318/v1/traces'
    );
    assert.equal(
        resolveOtlpTracesUrl('http://localhost:4318/v1/traces'),
        'http://localhost:4318/v1/traces'
    );
});

test('initTracing is a no-op when OTEL_EXPORTER_OTLP_ENDPOINT is unset or empty', async () => {
    await shutdownTracing();

    assert.equal(initTracing({}), null);
    assert.equal(isTracingEnabled(), false);

    assert.equal(initTracing({ OTEL_EXPORTER_OTLP_ENDPOINT: '   ' }), null);
    assert.equal(isTracingEnabled(), false);

    await shutdownTracing();
    assert.equal(isTracingEnabled(), false);
});

test('initTracing starts and shuts down OpenTelemetry SDK when endpoint is set', async () => {
    await shutdownTracing();

    const handle = initTracing({
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://localhost:4318',
        OTEL_SERVICE_NAME: 'fundable-backend-test',
    });

    assert.ok(handle);
    assert.equal(handle.endpoint, 'http://localhost:4318/v1/traces');
    assert.equal(handle.serviceName, 'fundable-backend-test');
    assert.equal(isTracingEnabled(), true);

    await shutdownTracing();
    assert.equal(isTracingEnabled(), false);
});
