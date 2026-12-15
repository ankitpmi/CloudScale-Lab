
import http from "k6/http";
import { check, sleep } from "k6";

export const options = {
  scenarios: {
    autoscaling_load: {
      executor: "ramping-vus",

      startVUs: 1,

      stages: [
        { duration: "30s", target: 5 },
        { duration: "30s", target: 10 },
        { duration: "30s", target: 20 },
        { duration: "2m", target: 20 },
        { duration: "30s", target: 0 },
      ],

      gracefulRampDown: "10s",
    },
  },

  thresholds: {
    http_req_failed: ["rate<0.05"],
  },
};

const BASE_URL = __ENV.BASE_URL || "http://localhost:8080";

export default function () {
  const response = http.get(
    `${BASE_URL}/api/work?durationMs=1000`,
    {
      timeout: "15s",
      tags: {
        endpoint: "api-work",
      },
    },
  );

  check(response, {
    "status is 200": (res) => res.status === 200,
  });

  sleep(0.1);
}
