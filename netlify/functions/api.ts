// GajiBukti — Netlify Function adapter for /api/health + /api/check.
//
// Same behaviour and response shapes as app/src/server.ts (the Docker /
// long-running Node path, which stays untouched):
// - LIVE only when T3N_API_KEY + GAJIBUKTI_CONTRACT_ID are set in the
//   Netlify environment (secrets typed by Mad in the Netlify dashboard,
//   never in this repo). Answers come from the real TEE contract via
//   app/src/live.ts and carry mode:"LIVE" + contract name/id.
// - DEMO otherwise: clearly-labelled fictional fixture via
//   app/src/check.ts, every response carries mode:"DEMO".
// - store/forget are deliberately NOT exposed over HTTP, exactly like
//   server.ts: a public endpoint must never let a visitor overwrite or
//   delete the sealed record.
//
// Serverless note: the tenant session in live.ts is cached in a
// module-level promise, so a warm container reuses it; a cold container
// pays WASM load + trust-anchor fetch + handshake + authenticate on the
// first LIVE check. /api/health kicks that warm-up off in the
// background (the dashboard fetches health first) without blocking.

import { DEMO_PAYSLIP, evaluate, validateRules, type Rules } from "../../app/src/check.js";
import { liveCheck, NoRecordError, warmLive } from "../../app/src/live.js";

const VERSION = "0.1.0";
const MODE = process.env.T3N_API_KEY && process.env.GAJIBUKTI_CONTRACT_ID ? "LIVE" : "DEMO";

let checksServed = 0;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export default async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);

  if (req.method === "GET" && url.pathname === "/api/health") {
    if (MODE === "LIVE") {
      // Best-effort warm-up so the first /api/check on this container
      // does not pay the full TEE handshake. Never blocks health.
      void warmLive().catch(() => {});
    }
    return json(200, {
      ok: true,
      mode: MODE,
      version: VERSION,
      contract: process.env.GAJIBUKTI_CONTRACT_ID ?? null,
      checks_served: checksServed,
    });
  }

  if (req.method === "POST" && url.pathname === "/api/check") {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return json(400, { error: "invalid JSON" });
    }
    const rules = (body as { rules?: Rules })?.rules;
    if (!rules || typeof rules !== "object") {
      return json(400, { error: "body must be { rules: {...} }" });
    }
    const ruleError = validateRules(rules);
    if (ruleError) return json(400, { error: ruleError });

    if (MODE === "LIVE") {
      try {
        const outcome = await liveCheck(rules);
        checksServed += 1;
        return json(200, {
          answers: outcome.answers,
          income_band: outcome.income_band,
          all_passed: Object.values(outcome.answers).every(Boolean),
          mode: "LIVE",
          contract: process.env.GAJIBUKTI_CONTRACT_NAME ?? null,
          contract_id: Number(process.env.GAJIBUKTI_CONTRACT_ID),
          note: "LIVE — answered inside the Terminal 3 TEE by the sealed record. The sealed fixture is fictional (PT Contoh Sejahtera); no raw value ever leaves the enclave.",
        });
      } catch (err) {
        if (err instanceof NoRecordError) {
          return json(200, { error: "DATA TIDAK CUKUP", mode: "LIVE" });
        }
        return json(502, {
          error: "LIVE check failed: TEE call did not complete",
          mode: "LIVE",
        });
      }
    }

    // DEMO mode: fictional fixture only, always labelled.
    const outcome = evaluate(DEMO_PAYSLIP, rules);
    if (outcome === null) {
      return json(200, { error: "DATA TIDAK CUKUP", mode: "DEMO" });
    }
    checksServed += 1;
    return json(200, {
      answers: outcome.answers,
      income_band: outcome.income_band,
      all_passed: Object.values(outcome.answers).every(Boolean),
      mode: "DEMO",
      note: "DEMO — fictional payslip (PT Contoh Sejahtera). Not a real person's data.",
    });
  }

  return json(404, { error: "not found" });
}

export const config = { path: "/api/*" };
