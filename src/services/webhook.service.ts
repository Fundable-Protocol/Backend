import { createHmac, randomBytes, timingSafeEqual } from "crypto"
import { lookup } from "dns/promises"
import { isIP } from "net"
import type { Repository } from "typeorm"
import { WebhookDeliveryEntity, WebhookDeliveryStatus, WebhookSubscriptionEntity } from "../components/v1/webhooks/webhook.entity"
import logger from "../utils/logger"

export const WEBHOOK_EVENTS = [
  "distribution.created", "distribution.status_changed",
  "donation.created", "donation.status_changed",
] as const
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]

export class WebhookValidationError extends Error {
  public readonly code = "WEBHOOK_VALIDATION_ERROR"
}
export class WebhookNotFoundError extends Error {
  public readonly code = "WEBHOOK_NOT_FOUND"
  constructor() { super("Webhook subscription not found") }
}

const isPrivateIp = (ip: string): boolean => {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number)
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
  }
  const lower = ip.toLowerCase()
  return lower === "::1" || lower.startsWith("fe8") || lower.startsWith("fe9") ||
    lower.startsWith("fea") || lower.startsWith("feb") || lower.startsWith("fc") ||
    lower.startsWith("fd") || lower.startsWith("::ffff:127.") || lower.startsWith("::ffff:10.") ||
    lower.startsWith("::ffff:192.168.")
}

export const assertPublicWebhookUrl = (raw: string): URL => {
  let url: URL
  try { url = new URL(raw) } catch { throw new WebhookValidationError("url must be a valid URL") }
  if (!["http:", "https:"].includes(url.protocol)) throw new WebhookValidationError("url must use http or https")
  if (url.username || url.password) throw new WebhookValidationError("url must not contain credentials")
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "")
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal"))
    throw new WebhookValidationError("url must not point to a private or loopback host")
  if (isIP(host) && isPrivateIp(host)) throw new WebhookValidationError("url must not point to a private or loopback address")
  return url
}

const assertResolvedPublic = async (url: URL): Promise<void> => {
  const host = url.hostname.replace(/^\[|\]$/g, "")
  if (isIP(host)) return
  const records = await lookup(host, { all: true })
  if (!records.length || records.some((r) => isPrivateIp(r.address)))
    throw new WebhookValidationError("url resolves to a private or loopback address")
}

export const signWebhookPayload = (secret: string, timestamp: string, body: string): string =>
  "sha256=" + createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")

export const verifyWebhookSignature = (secret: string, timestamp: string, body: string, signature: string): boolean => {
  const expected = Buffer.from(signWebhookPayload(secret, timestamp, body))
  const given = Buffer.from(signature)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

export interface WebhookServiceOptions {
  maxAttempts?: number
  baseDelayMs?: number
  fetchFn?: typeof fetch
  resolveHost?: boolean
}

export class WebhookService {
  private readonly maxAttempts: number
  private readonly baseDelayMs: number
  private readonly fetchFn: typeof fetch
  private readonly resolveHost: boolean
  constructor(
    private readonly subscriptions: Repository<WebhookSubscriptionEntity>,
    private readonly deliveries: Repository<WebhookDeliveryEntity>,
    options: WebhookServiceOptions = {},
  ) {
    this.maxAttempts = options.maxAttempts ?? Number(process.env.WEBHOOK_MAX_ATTEMPTS || 5)
    this.baseDelayMs = options.baseDelayMs ?? Number(process.env.WEBHOOK_RETRY_BASE_MS || 30000)
    this.fetchFn = options.fetchFn ?? fetch
    this.resolveHost = options.resolveHost ?? true
  }

  private validateEvents(events: string[]): void {
    if (!events.length || events.some((e) => !(WEBHOOK_EVENTS as readonly string[]).includes(e)))
      throw new WebhookValidationError(`events must be a non-empty subset of: ${WEBHOOK_EVENTS.join(", ")}`)
  }

  async createSubscription(ownerId: string, input: { url: string; events: string[]; secret?: string; active?: boolean }) {
    assertPublicWebhookUrl(input.url); this.validateEvents(input.events)
    const sub = this.subscriptions.create({
      ownerId, url: input.url, events: [...new Set(input.events)],
      secret: input.secret || randomBytes(32).toString("hex"), active: input.active ?? true,
    })
    return this.subscriptions.save(sub)
  }

  async listSubscriptions(ownerId: string) {
    const rows = await this.subscriptions.find({ where: { ownerId }, order: { createdAt: "DESC" } })
    return rows.map(({ secret: _secret, ...rest }) => rest)
  }

  async getSubscription(ownerId: string, id: string) {
    const sub = await this.subscriptions.findOne({ where: { id, ownerId } })
    if (!sub) throw new WebhookNotFoundError()
    const { secret: _secret, ...rest } = sub
    return rest
  }

  async updateSubscription(ownerId: string, id: string, input: { url?: string; events?: string[]; secret?: string; active?: boolean }) {
    const sub = await this.subscriptions.findOne({ where: { id, ownerId } })
    if (!sub) throw new WebhookNotFoundError()
    if (input.url !== undefined) { assertPublicWebhookUrl(input.url); sub.url = input.url }
    if (input.events !== undefined) { this.validateEvents(input.events); sub.events = [...new Set(input.events)] }
    if (input.secret !== undefined) sub.secret = input.secret
    if (input.active !== undefined) sub.active = input.active
    const saved = await this.subscriptions.save(sub)
    const { secret: _secret, ...rest } = saved
    return rest
  }

  async deleteSubscription(ownerId: string, id: string): Promise<void> {
    const sub = await this.subscriptions.findOne({ where: { id, ownerId } })
    if (!sub) throw new WebhookNotFoundError()
    await this.subscriptions.remove(sub)
  }

  async emit(event: WebhookEvent, data: Record<string, unknown>, ownerId?: string): Promise<WebhookDeliveryEntity[]> {
    const where: Record<string, unknown> = { active: true }
    if (ownerId) where.ownerId = ownerId
    const subs = (await this.subscriptions.find({ where })).filter((s) => s.events.includes(event))
    const payload = { event, createdAt: new Date().toISOString(), data }
    const created: WebhookDeliveryEntity[] = []
    for (const sub of subs) {
      const delivery = await this.deliveries.save(this.deliveries.create({
        subscriptionId: sub.id, event, payload, attempt: 0,
        status: WebhookDeliveryStatus.PENDING, nextAttemptAt: new Date(),
        responseStatus: null, lastError: null,
      }))
      created.push(await this.attemptDelivery(delivery, sub))
    }
    return created
  }

  async processDueDeliveries(now = new Date()): Promise<number> {
    const due = (await this.deliveries.find({ where: { status: WebhookDeliveryStatus.PENDING } }))
      .filter((d) => !d.nextAttemptAt || d.nextAttemptAt <= now)
    let processed = 0
    for (const delivery of due) {
      const sub = await this.subscriptions.findOne({ where: { id: delivery.subscriptionId } })
      if (!sub || !sub.active) continue
      await this.attemptDelivery(delivery, sub)
      processed++
    }
    return processed
  }

  async attemptDelivery(delivery: WebhookDeliveryEntity, sub: WebhookSubscriptionEntity): Promise<WebhookDeliveryEntity> {
    const body = JSON.stringify(delivery.payload)
    const timestamp = String(Math.floor(Date.now() / 1000))
    delivery.attempt += 1
    try {
      const url = assertPublicWebhookUrl(sub.url)
      if (this.resolveHost) await assertResolvedPublic(url)
      const response = await this.fetchFn(sub.url, {
        method: "POST", redirect: "error",
        headers: {
          "content-type": "application/json",
          "x-fundable-event": delivery.event,
          "x-fundable-timestamp": timestamp,
          "x-fundable-signature": signWebhookPayload(sub.secret, timestamp, body),
        },
        body, signal: AbortSignal.timeout(10000),
      })
      delivery.responseStatus = response.status
      if (response.ok) {
        delivery.status = WebhookDeliveryStatus.DELIVERED
        delivery.nextAttemptAt = null; delivery.lastError = null
      } else {
        throw new Error(`Receiver responded ${response.status}`)
      }
    } catch (error) {
      delivery.lastError = error instanceof Error ? error.message : String(error)
      if (delivery.attempt >= this.maxAttempts) {
        delivery.status = WebhookDeliveryStatus.FAILED; delivery.nextAttemptAt = null
      } else {
        delivery.status = WebhookDeliveryStatus.PENDING
        delivery.nextAttemptAt = new Date(Date.now() + this.baseDelayMs * 2 ** (delivery.attempt - 1))
      }
      logger.warn(`Webhook delivery ${delivery.id} attempt ${delivery.attempt} failed: ${delivery.lastError}`)
    }
    return this.deliveries.save(delivery)
  }
}
