/* global __ENV, __VU */
// Status: Active. k6, лише локальний API. Сесії Playwright не потрапляють у звіт.
import http from "k6/http";
import { check, sleep } from "k6";
import { Counter } from "k6/metrics";

const base = "http://127.0.0.1:3000";
const peak = Number(__ENV.QA_VUS || 10);
if (!Number.isInteger(peak) || peak < 1 || peak > 1000) {
  throw new Error("QA_VUS: 1–1000");
}
const sessions = (__ENV.QA_STATES || "")
  .split("|")
  .filter(Boolean)
  .map((file) => {
    const { cookies } = JSON.parse(open(file));
    const session = cookies.find(
      (c) => c.domain === "127.0.0.1" && c.name.endsWith("session_token"),
    );
    if (!session?.value) throw new Error("Немає локальної сесії");
    return session.name + "=" + session.value;
  });
if (
  sessions.length &&
  (sessions.length !== peak || new Set(sessions).size !== peak)
) {
  throw new Error("Кожному VU потрібна окрема тестова сесія");
}

const errors = new Counter("qa_errors");
export const options = {
  stages: [
    { duration: "10s", target: peak },
    { duration: "30s", target: peak },
    { duration: "5s", target: 0 },
  ],
  maxRedirects: 0,
  summaryTrendStats: ["med", "p(95)", "p(99)", "max"],
  thresholds: {
    qa_errors: [{ threshold: "count<5", abortOnFail: true }],
    checks: ["rate==1"],
    http_req_failed: ["rate==0"],
    "http_req_duration{flow:session}": ["p(95)<2000"],
  },
};

export default function () {
  const cookie = sessions[__VU - 1];
  const headers = cookie ? { Cookie: cookie } : {};
  const res = http.get(base + "/api/auth/get-session", {
    headers,
    timeout: "5s",
    tags: { flow: "session" },
  });
  let ok = check(res, {
    "session matches profile": (r) => {
      if (r.status !== 200) return false;
      try {
        const body = r.json();
        return cookie
          ? /^qa\.mass\..+@example\.com$/.test(body?.user?.email)
          : body === null;
      } catch {
        return false;
      }
    },
  });
  if (ok && cookie) {
    const pull = http.get(base + "/api/v2/sync/pull?since=0&limit=500", {
      headers,
      timeout: "5s",
      tags: { flow: "pull" },
    });
    ok = check(pull, {
      "pull returns operations": (r) => {
        try {
          return r.status === 200 && Array.isArray(r.json("ops"));
        } catch {
          return false;
        }
      },
    });
  }
  errors.add(ok ? 0 : 1);
  sleep(1 + Math.random() * 2);
}
