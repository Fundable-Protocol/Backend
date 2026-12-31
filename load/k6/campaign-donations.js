import http from "k6/http";
import { check } from "k6";

import { BASE_URL, CAMPAIGN_ID, options, report } from "./config.js";

export { options };

export function setup() {
  if (!CAMPAIGN_ID) {
    throw new Error("CAMPAIGN_ID is required, e.g. CAMPAIGN_ID=abc123 k6 run load/k6/campaign-donations.js");
  }

  return { path: `/api/v1/campaigns/${CAMPAIGN_ID}/donations` };
}

export default function (data) {
  const response = http.get(`${BASE_URL}${data.path}`);

  check(response, {
    "status is 200": (r) => r.status === 200,
    "returns json": (r) => (r.headers["Content-Type"] || "").includes("application/json"),
  });
}

export function handleSummary(data) {
  report(data, "campaign-donations", `GET /api/v1/campaigns/${CAMPAIGN_ID}/donations`);
  return {};
}
