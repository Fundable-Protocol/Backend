import http from "k6/http";
import { check } from "k6";

import { BASE_URL, options, report } from "./config.js";

// `GET /` is the API's liveness endpoint: the service has no dedicated
// `/health` route, so the root handler is what a load balancer probes.
export { options };

export default function () {
  const response = http.get(`${BASE_URL}/`);

  check(response, {
    "status is 200": (r) => r.status === 200,
  });
}

export function handleSummary(data) {
  report(data, "health", "GET /");
  return {};
}
