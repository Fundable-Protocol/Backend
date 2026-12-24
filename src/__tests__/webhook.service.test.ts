import test from 'node:test';
import assert from 'node:assert/strict';
import { WebhookService, assertPublicWebhookUrl, signWebhookPayload, verifyWebhookSignature, WebhookValidationError } from '../services/webhook.service';
import { WebhookDeliveryStatus } from '../components/v1/webhooks/webhook.entity';

const makeRepo = () => {
  const repo: any = { data: [] as any[],
    create: (p: any) => ({ ...p }),
    save: async (e: any) => { if (!e.id) e.id = `id_${repo.data.length + 1}`; if (!e.createdAt) e.createdAt = new Date();
      const i = repo.data.findIndex((d: any) => d.id === e.id); if (i >= 0) repo.data[i] = e; else repo.data.push(e); return e; },
    find: async (arg: any = {}) => repo.data.filter((d: any) => Object.entries(arg.where ?? {}).every(([k, v]) => d[k] === v)),
    findOne: async (arg: any) => repo.data.find((d: any) => Object.entries(arg.where).every(([k, v]) => d[k] === v)) ?? null,
    remove: async (e: any) => { repo.data = repo.data.filter((d: any) => d.id !== e.id); return e; },
  };
  return repo;
};

test('signature verifies and rejects tampering', () => {
  const sig = signWebhookPayload('secret', '1700000000', '{"a":1}');
  assert.equal(verifyWebhookSignature('secret', '1700000000', '{"a":1}', sig), true);
  assert.equal(verifyWebhookSignature('secret', '1700000000', '{"a":2}', sig), false);
});

test('SSRF: private and loopback URLs rejected', () => {
  for (const url of ['http://127.0.0.1/hook', 'http://10.0.0.5/hook', 'http://192.168.1.1/hook',
    'http://169.254.169.254/latest', 'https://localhost/hook', 'https://[::1]/hook', 'ftp://example.com/hook'])
    assert.throws(() => assertPublicWebhookUrl(url), WebhookValidationError, url);
  assert.equal(assertPublicWebhookUrl('https://example.com/hook').hostname, 'example.com');
});

test('CRUD is owner-scoped and secret hidden after create', async () => {
  const svc = new WebhookService(makeRepo(), makeRepo(), { resolveHost: false });
  const sub = await svc.createSubscription('owner1', { url: 'https://example.com/hook', events: ['donation.created'] });
  assert.ok(sub.secret.length >= 32);
  assert.equal((await svc.listSubscriptions('owner2')).length, 0);
  const listed = await svc.listSubscriptions('owner1');
  assert.equal((listed[0] as any).secret, undefined);
  await assert.rejects(() => svc.getSubscription('owner2', sub.id));
});

test('failed delivery retries with backoff then stops at limit', async () => {
  const subs = makeRepo(); const deliveries = makeRepo();
  let calls = 0;
  const svc = new WebhookService(subs, deliveries, { resolveHost: false, maxAttempts: 2, baseDelayMs: 1000,
    fetchFn: (async () => { calls++; return new Response('no', { status: 500 }); }) as typeof fetch });
  await svc.createSubscription('owner1', { url: 'https://example.com/hook', events: ['distribution.status_changed'], secret: 'x'.repeat(20) });
  const [first] = await svc.emit('distribution.status_changed', { id: 'd1' });
  assert.equal(first.status, WebhookDeliveryStatus.PENDING);
  assert.ok(first.nextAttemptAt && first.nextAttemptAt.getTime() > Date.now());
  await svc.processDueDeliveries(new Date(Date.now() + 100000));
  assert.equal(calls, 2);
  assert.equal(deliveries.data[0].status, WebhookDeliveryStatus.FAILED);
  assert.equal(deliveries.data[0].nextAttemptAt, null);
});

test('successful delivery sends signed headers', async () => {
  const subs = makeRepo(); const deliveries = makeRepo(); let seen: any;
  const svc = new WebhookService(subs, deliveries, { resolveHost: false,
    fetchFn: (async (_url: string, init: any) => { seen = init; return new Response('ok', { status: 200 }); }) as typeof fetch });
  await svc.createSubscription('owner1', { url: 'https://example.com/hook', events: ['donation.created'], secret: 's'.repeat(20) });
  const [delivery] = await svc.emit('donation.created', { id: 'n1' }, 'owner1');
  assert.equal(delivery.status, WebhookDeliveryStatus.DELIVERED);
  assert.equal(verifyWebhookSignature('s'.repeat(20), seen.headers['x-fundable-timestamp'], seen.body, seen.headers['x-fundable-signature']), true);
});
