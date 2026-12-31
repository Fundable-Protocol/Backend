import http from "k6/http";
import { check } from "k6";

import { BASE_URL, PAGE_SIZE, options, report } from "./config.js";

// NOTE: `GET /api/v1/campaigns` is not implemented on `dev` yet, so this
// scenario reports the 404 as an error until the list endpoint lands. Point
// CAMPAIGN_LIST_PATH at the real route when it ships.
const PATH = __ENV.CAMPAIGN_LIST_PATH || "/api/v1/campaigns";

export { options };

export default function () {
  const response = http.get(`${BASE_URL}${PATH}?limit=${PAGE_SIZE}`);

  check(response, {
    "status is 200": (r) => r.status === 200,
    "returns json": (r) => (r.headers["Content-Type"] || "").includes("application/json"),
  });
}

export function handleSummary(data) {
  report(data, "campaign-list", `GET ${PATH}`);
  return {};
}
