/**
 * Shared k6 configuration.
 *
 * Every value can be overridden with an environment variable so the same
 * scripts run against local, staging or production-like deployments:
 *
 *   BASE_URL       API origin (default http://localhost:3000)
 *   CAMPAIGN_ID    campaign the donations script reads (required for it)
 *   PAGE_SIZE      page size for list endpoints (default 20)
 *   VUS            peak virtual users (default 10)
 *   RAMP_SECONDS   ramp up/down duration (default 30)
 *   HOLD_SECONDS   steady state duration (default 60)
 *   P95_MS         p95 latency budget in ms (default 800)
 *   MAX_ERROR_RATE failed request ratio budget (default 0.01)
 */

export const BASE_URL = (__ENV.BASE_URL || "http://localhost:3000").replace(/\/$/, "");
export const CAMPAIGN_ID = __ENV.CAMPAIGN_ID || "";
export const PAGE_SIZE = Number(__ENV.PAGE_SIZE || 20);

const VUS = Number(__ENV.VUS || 10);
const RAMP_SECONDS = Number(__ENV.RAMP_SECONDS || 30);
const HOLD_SECONDS = Number(__ENV.HOLD_SECONDS || 60);
const P95_MS = Number(__ENV.P95_MS || 800);
const MAX_ERROR_RATE = Number(__ENV.MAX_ERROR_RATE || 0.01);

export const options = {
  stages: [
    { duration: `${RAMP_SECONDS}s`, target: VUS },
    { duration: `${HOLD_SECONDS}s`, target: VUS },
    { duration: `${RAMP_SECONDS}s`, target: 0 },
  ],
  thresholds: {
    http_req_failed: [`rate<${MAX_ERROR_RATE}`],
    http_req_duration: [`p(95)<${P95_MS}`],
  },
};

/** Latency + error-rate summary printed by every scenario. */
export function report(data, scenario, endpoint) {
  const duration = data.metrics.http_req_duration;
  const failed = data.metrics.http_req_failed;
  const requests = data.metrics.http_reqs ? data.metrics.http_reqs.values.count : 0;

  console.log(
    `[${scenario}] ${endpoint} requests=${requests} ` +
      `p95=${duration ? duration.values["p(95)"].toFixed(1) : "n/a"}ms ` +
      `error_rate=${failed ? (failed.values.rate * 100).toFixed(2) : "n/a"}%`,
  );
}
