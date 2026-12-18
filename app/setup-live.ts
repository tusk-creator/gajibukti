// GajiBukti — LIVE setup (milestone 2, 18 Dec 2026).
//
// Idempotent setup against Terminal 3 testnet, following the official
// docs walkthrough (create-organisation -> register-contract):
//   1. Organisation (reuse if one already exists — creation is NOT
//      idempotent, so myOrgs() is checked first).
//   2. Agent "GajiBukti Checker" created through the org + funded with
//      5 test credits from our own balance. Its one-time API key is
//      appended straight to ../.env and never printed.
//   3. TEE contract registered (tail "gajibukti", version 0.1.0) from
//      the WASM built in ../contract. contract_id recorded in .env.
//   4. Vault map "gajibukti-vault" created private, readers/writers =
//      this contract only (or ACL updated if the map already exists).
//
// Secrets: T3N_API_KEY / AGENT_API_KEY are read/written via .env only
// (mode 600) and never printed, logged, or committed.

import { readFile, appendFile, chmod, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  T3nClient,
  TenantClient,
  setEnvironment,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
  toBaseUnits,
  formatTokens,
  getNodeUrl,
} from "@terminal3/t3n-sdk";

const HERE = dirname(fileURLToPath(import.meta.url)); // app/
const ROOT = join(HERE, ".."); // gajibukti/
const ENV_PATH = join(ROOT, ".env");
const WASM_PATH = join(ROOT, "contract", "target", "wasm32-wasip2", "release", "gajibukti.wasm");
const CONTRACT_TAIL = "gajibukti";
const CONTRACT_VERSION = "0.1.0";
const MAP_TAIL = "gajibukti-vault";
const ORG_NAME = "GajiBukti Tim Muse Mad";
const AGENT_NAME = "GajiBukti Checker";

setEnvironment("testnet");

const apiKey = process.env.T3N_API_KEY;
if (!apiKey) {
  console.error("T3N_API_KEY is not set. Source ../.env first (set -a && . ../.env && set +a).");
  process.exit(2);
}

/** Append KEY=value lines to .env for keys not already present. Never prints values. */
async function ensureEnv(entries: Record<string, string>): Promise<string[]> {
  let existing = "";
  try {
    existing = await readFile(ENV_PATH, "utf8");
  } catch {
    existing = "";
  }
  const present = new Set(
    existing
      .split("\n")
      .map((l) => l.split("=")[0]?.trim())
      .filter(Boolean),
  );
  const added: string[] = [];
  for (const [k, v] of Object.entries(entries)) {
    if (!present.has(k)) {
      await appendFile(ENV_PATH, `${k}=${v}\n`, { mode: 0o600 });
      added.push(k);
    }
    // Keep the in-process env in sync so a retry never re-creates
    // an organisation/agent/contract that already exists.
    if (!process.env[k]) process.env[k] = v;
  }
  await chmod(ENV_PATH, 0o600);
  return added;
}

async function main() {
  const wasmComponent = await loadWasmComponent();
  const address = eth_get_address(apiKey!);
  const t3n = new T3nClient({
    trustAnchor: await resolveTrustAnchor("testnet"),
    wasmComponent,
    handlers: { EthSign: metamask_sign(address, undefined, apiKey!) },
  });
  await t3n.handshake();
  const tenantDid = (await t3n.authenticate(createEthAuthInput(address))).value;
  console.log("Connected as:", tenantDid);

  const balance = await t3n.getBalance();
  console.log("Balance (credits):", formatTokens(balance.available));

  // 1) Organisation — reuse existing, never create a second one by accident.
  const orgs = (await t3n.myOrgs()).map((d) => d.value);
  let orgDid = process.env.ORG_DID && orgs.includes(process.env.ORG_DID) ? process.env.ORG_DID : orgs[0];
  if (!orgDid) {
    orgDid = (await t3n.createOrganisation(ORG_NAME)).value;
    console.log(`Created organisation "${ORG_NAME}":`, orgDid);
  } else {
    console.log("Organisation (existing):", orgDid);
  }

  // 2) Agent through the org + 5 test credits from our own balance.
  let agentDid = process.env.AGENT_DID;
  if (!agentDid) {
    const agent = await t3n.createAgent(orgDid, AGENT_NAME);
    agentDid = agent.agentDid.value;
    // One-time key: straight into .env, never printed.
    await ensureEnv({ ORG_DID: orgDid, AGENT_DID: agentDid, AGENT_API_KEY: agent.apiKey });
    console.log(`Created agent "${AGENT_NAME}":`, agentDid, "(key stored in .env, not printed)");
    const funded = await t3n.fundAgent(agentDid, toBaseUnits(5), { note: "gajibukti initial credit" });
    console.log("Funded agent with 5 credits, ledger seq:", funded.seqNo);
  } else {
    console.log("Agent (existing):", agentDid);
    await ensureEnv({ ORG_DID: orgDid });
  }

  // 3) Register the TEE contract (skip if the tail is already registered
  //    and we already recorded its contract_id).
  const tenant = new TenantClient({
    environment: "testnet",
    t3n,
    tenantDid,
    baseUrl: getNodeUrl(),
  });
  const registered = await tenant.contracts.list();
  console.log("Registered contracts:", registered);
  const canonical = `z:${tenantDid.replace("did:t3n:", "")}:${CONTRACT_TAIL}`;
  let contractId = process.env.GAJIBUKTI_CONTRACT_ID
    ? Number(process.env.GAJIBUKTI_CONTRACT_ID)
    : undefined;
  let version = process.env.GAJIBUKTI_CONTRACT_VERSION ?? CONTRACT_VERSION;
  if (!registered.includes(canonical) || contractId === undefined) {
    if (registered.includes(canonical) && contractId === undefined) {
      // Registered before but id never recorded: no lookup API exists,
      // so register a patch version to obtain a fresh id (docs pattern).
      version = "0.1.1";
      console.log(`Contract ${canonical} exists but id unknown; registering ${version} for a fresh id.`);
    }
    const wasm = await readFile(WASM_PATH);
    const result = await tenant.contracts.register({
      tail: CONTRACT_TAIL,
      version,
      wasm: new Uint8Array(wasm),
    });
    contractId = result.contract_id;
    console.log("Registered contract:", result.name, "contract_id:", contractId, "version:", version);
  } else {
    console.log("Contract (existing):", canonical, "contract_id:", contractId, "version:", version);
  }
  await ensureEnv({
    GAJIBUKTI_CONTRACT_ID: String(contractId),
    GAJIBUKTI_CONTRACT_NAME: canonical,
    GAJIBUKTI_CONTRACT_VERSION: version,
    TENANT_DID: tenantDid,
  });

  // 4) Vault map: private, only this contract may read/write.
  const status = await tenant.maps.getStatus(MAP_TAIL);
  console.log(`Map ${MAP_TAIL} status:`, status);
  if (status === "absent") {
    const created = await tenant.maps.create({
      tail: MAP_TAIL,
      visibility: "private",
      writers: { only: [contractId] },
      readers: { only: [contractId] },
    });
    console.log("Created map:", JSON.stringify(created));
  } else if (status === "active") {
    const updated = await tenant.maps.update(MAP_TAIL, {
      writers: { only: [contractId] },
      readers: { only: [contractId] },
    });
    console.log("Updated map ACL to contract_id", contractId, JSON.stringify(updated));
  } else {
    throw new Error(`Map ${MAP_TAIL} is "${status}"; wait for the sweeper and re-run.`);
  }

  const summary = {
    tenant_did: tenantDid,
    organisation: { name: ORG_NAME, did: orgDid },
    agent: { name: AGENT_NAME, did: agentDid },
    contract: { name: canonical, tail: CONTRACT_TAIL, version, contract_id: contractId },
    map: { tail: MAP_TAIL, name: `z:${tenantDid.replace("did:t3n:", "")}:${MAP_TAIL}` },
    environment: "testnet",
    setup_at: new Date().toISOString(),
  };
  await writeFile(join(ROOT, "LIVE-SETUP.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log("Wrote LIVE-SETUP.json (no secrets). Setup complete.");
}

try {
  await main();
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  // Retry once ONLY for transport drops (the first attempt can lose a
  // socket through the proxy). Validation/contract errors are real:
  // re-running would only repeat side effects.
  if (/socket|ECONNRESET|ETIMEDOUT|fetch failed|network/i.test(message)) {
    console.error("Transport drop, retrying once:", message);
    await main();
  } else {
    throw err;
  }
}
