// GajiBukti — LIVE path: real calls into the TEE contract on T3N testnet.
//
// The server holds one authenticated tenant session (the customer's own
// session in this deployment) and executes the registered contract
// `z:<tid>:gajibukti` through the SDK. store/forget are self-only in the
// contract; check answers threshold questions with YA/TIDAK + band and
// never returns a raw value. DEMO mode never touches this module.
//
// Secrets: T3N_API_KEY is read from the environment only. It is never
// logged, returned, or written anywhere by this code.

import {
  T3nClient,
  TenantClient,
  setEnvironment,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
  getNodeUrl,
} from "@terminal3/t3n-sdk";
import type { PayslipRecord, Rules, CheckOutcome } from "./check.js";

const CONTRACT_TAIL = "gajibukti";
const CONTRACT_VERSION = process.env.GAJIBUKTI_CONTRACT_VERSION ?? "0.1.0";

export class NoRecordError extends Error {
  constructor() {
    super("DATA TIDAK CUKUP");
    this.name = "NoRecordError";
  }
}

let tenantPromise: Promise<TenantClient> | null = null;

async function tenant(): Promise<TenantClient> {
  if (!tenantPromise) {
    tenantPromise = (async () => {
      const apiKey = process.env.T3N_API_KEY;
      if (!apiKey) throw new Error("T3N_API_KEY is not set");
      setEnvironment("testnet");
      const wasmComponent = await loadWasmComponent();
      const address = eth_get_address(apiKey);
      const t3n = new T3nClient({
        trustAnchor: await resolveTrustAnchor("testnet"),
        wasmComponent,
        handlers: { EthSign: metamask_sign(address, undefined, apiKey) },
      });
      await t3n.handshake();
      const tenantDid = (await t3n.authenticate(createEthAuthInput(address))).value;
      return new TenantClient({
        environment: "testnet",
        t3n,
        tenantDid,
        baseUrl: getNodeUrl(),
      });
    })();
    // A failed session must not poison later requests.
    tenantPromise.catch(() => {
      tenantPromise = null;
    });
  }
  return tenantPromise;
}

/** Contract replies are JSON; the SDK may hand back an object or a string. */
function decode(raw: unknown): Record<string, unknown> {
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return { raw };
    }
  }
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  return { raw };
}

function isNoRecord(value: unknown): boolean {
  return typeof value === "string" && value.includes("DATA TIDAK CUKUP");
}

async function executeOnce(functionName: string, input?: unknown): Promise<Record<string, unknown>> {
  const client = await tenant();
  let raw: unknown;
  try {
    raw = await client.contracts.execute(CONTRACT_TAIL, {
      version: CONTRACT_VERSION,
      functionName,
      ...(input === undefined ? {} : { input }),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (isNoRecord(message)) throw new NoRecordError();
    throw err;
  }
  const decoded = decode(raw);
  // Contract-level errors can also arrive as a 2xx JSON error value.
  const errText = typeof decoded.error === "string" ? decoded.error : undefined;
  if (errText) {
    if (isNoRecord(errText)) throw new NoRecordError();
    throw new Error(errText);
  }
  return decoded;
}

async function execute(functionName: string, input?: unknown): Promise<Record<string, unknown>> {
  try {
    return await executeOnce(functionName, input);
  } catch (err) {
    if (err instanceof NoRecordError) throw err;
    // One retry on a fresh session: a long-lived server can hold a
    // stale session, and the first call can drop a socket.
    console.error(
      `live ${functionName} failed, retrying on fresh session:`,
      err instanceof Error ? err.message : err,
    );
    tenantPromise = null;
    return executeOnce(functionName, input);
  }
}

/** Seal the customer's own payslip inside the enclave. Self-only. */
export async function liveStore(record: PayslipRecord): Promise<{ stored: boolean }> {
  const out = await execute("store", record);
  return { stored: out.stored === true };
}

/**
 * Ask threshold questions against the sealed payslip.
 * Throws NoRecordError when nothing is sealed — the API renders that as
 * "DATA TIDAK CUKUP" and never invents a number.
 */
export async function liveCheck(rules: Rules): Promise<CheckOutcome> {
  const out = await execute("check", { rules });
  const answers = out.answers as Record<string, boolean> | undefined;
  const band = out.income_band as string | undefined;
  if (!answers || typeof band !== "string") {
    throw new Error("unexpected contract response shape");
  }
  return { answers, income_band: band };
}

/** Delete the customer's sealed payslip. Self-only. */
export async function liveForget(): Promise<{ deleted: boolean }> {
  const out = await execute("forget");
  return { deleted: out.deleted === true };
}

/**
 * Establish the tenant session ahead of the first check (serverless
 * cold-start mitigation: the dashboard fetches /api/health first).
 * Best-effort — callers must not block on or surface its failure.
 */
export async function warmLive(): Promise<void> {
  await tenant();
}
