// GajiBukti — Quickstart: one working, authenticated Terminal 3 call.
//
// From the official Terminal 3 docs (Quickstart), adapted only in that the
// API key is read from the environment (T3N_API_KEY) and never hard-coded.
// Needs the key Mad claims once at https://www.terminal3.io/claim-page
// (sign-in with a work email). Without the key this script exits with an
// honest message instead of faking a connection.

import {
  T3nClient,
  setEnvironment,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
} from "@terminal3/t3n-sdk";

setEnvironment("testnet"); // the public SDK defaults to testnet — set explicitly

const T3N_API_KEY = process.env.T3N_API_KEY;
if (!T3N_API_KEY) {
  console.error(
    "T3N_API_KEY is not set. Claim a free key at https://www.terminal3.io/claim-page " +
      "(sign-in with a work email, once) and export T3N_API_KEY before running this.",
  );
  process.exit(2);
}

const wasmComponent = await loadWasmComponent(); // all crypto runs inside this component
const address = eth_get_address(T3N_API_KEY);
const t3n = new T3nClient({
  // Verifies you're really talking to a genuine T3N enclave, not just
  // whatever the server claims — see "Verify the trust anchor" in the docs.
  trustAnchor: await resolveTrustAnchor("testnet"),
  wasmComponent,
  handlers: {
    EthSign: metamask_sign(address, undefined, T3N_API_KEY),
  },
});

await t3n.handshake();
const did = await t3n.authenticate(createEthAuthInput(address));
const tenantDid = did.value; // did:t3n:... — reuse this exact variable in every later step
console.log("Connected as:", tenantDid);
