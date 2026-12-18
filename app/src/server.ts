// GajiBukti — demo server (Node, no framework).
//
// Serves the public dashboard + a JSON API:
//   GET  /api/health  -> { ok, mode, version, contract }
//   POST /api/check   -> { answers, income_band, mode: "DEMO", ... }
//                        or { error: "DATA TIDAK CUKUP", ... } when no record.
//
// Modes:
// - DEMO (default): answers questions against the clearly-labelled
//   FICTIONAL fixture payslip. No signup, no wallet, no key needed.
//   Every response carries mode:"DEMO" so demo and real data can never mix.
// - LIVE: only when T3N_API_KEY + GAJIBUKTI_CONTRACT_ID are set (key
//   claimed 18 Dec 2026, contract z:<tid>:gajibukti id 1316 registered
//   on testnet). Calls the real TEE contract through the SDK
//   (src/live.ts). The sealed record is the same clearly-labelled
//   fictional fixture; answers carry mode:"LIVE" plus the contract
//   name/id so a judge can see the answer came out of the enclave.
//   store/forget are wired in src/live.ts but deliberately NOT exposed
//   over HTTP: a public endpoint must never let a visitor overwrite or
//   delete the sealed record.

import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DEMO_PAYSLIP, evaluate, validateRules, type Rules } from "./check.js";
import { liveCheck, NoRecordError } from "./live.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", ".."); // gajibukti/
const PORT = Number(process.env.PORT ?? 3000);
const MODE = process.env.T3N_API_KEY && process.env.GAJIBUKTI_CONTRACT_ID ? "LIVE" : "DEMO";
const VERSION = "0.1.0";

let checksServed = 0;

function send(res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(text);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c as Buffer));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");

  if (req.method === "GET" && url.pathname === "/api/health") {
    return send(res, 200, {
      ok: true,
      mode: MODE,
      version: VERSION,
      contract: process.env.GAJIBUKTI_CONTRACT_ID ?? null,
      checks_served: checksServed,
    });
  }

  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    try {
      const html = await readFile(join(ROOT, "web", "index.html"), "utf8");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(html);
    } catch {
      return send(res, 500, { error: "dashboard not found" });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/check") {
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return send(res, 400, { error: "invalid JSON" });
    }
    const rules = (body as { rules?: Rules })?.rules;
    if (!rules || typeof rules !== "object") {
      return send(res, 400, { error: "body must be { rules: {...} }" });
    }
    const ruleError = validateRules(rules);
    if (ruleError) return send(res, 400, { error: ruleError });

    if (MODE === "LIVE") {
      try {
        const outcome = await liveCheck(rules);
        checksServed += 1;
        return send(res, 200, {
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
          return send(res, 200, { error: "DATA TIDAK CUKUP", mode: "LIVE" });
        }
        return send(res, 502, {
          error: "LIVE check failed: TEE call did not complete",
          mode: "LIVE",
        });
      }
    }

    // DEMO mode: fictional fixture only, always labelled.
    const outcome = evaluate(DEMO_PAYSLIP, rules);
    if (outcome === null) {
      return send(res, 200, { error: "DATA TIDAK CUKUP", mode: "DEMO" });
    }
    checksServed += 1;
    return send(res, 200, {
      answers: outcome.answers,
      income_band: outcome.income_band,
      all_passed: Object.values(outcome.answers).every(Boolean),
      mode: "DEMO",
      note: "DEMO — fictional payslip (PT Contoh Sejahtera). Not a real person's data.",
    });
  }

  return send(res, 404, { error: "not found" });
});

server.listen(PORT, () => {
  console.log(`GajiBukti demo server listening on http://localhost:${PORT} (mode=${MODE})`);
});
