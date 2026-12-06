import manifest from "../../../../deployments/testnet.json";

/** Testnet instances deployed by scripts/demo-identity.sh (deployments/testnet.json). */
export const NETWORK = {
  passphrase: manifest.network_passphrase,
  rpcUrl: manifest.rpc_url,
  horizonUrl: "https://horizon-testnet.stellar.org",
  friendbotUrl: "https://friendbot.stellar.org",
};

export const REGISTRY: string = manifest.contracts["identity-registry"].contract_id;
export const TREASURY: string = manifest.contracts["budget-treasury-kyc-demo"].contract_id;

/** The demo foundation. Its NIT is made up; its hash is what the ledger holds. */
export const FOUNDATION = {
  name: "Fundación Comedor La Esperanza",
  nit: "900123456-8",
  treasury: TREASURY,
  project: "Comedor comunitario",
};

/** Where the demo foundation publishes its stellar.toml (deployments/fundacion-demo). */
export const FOUNDATION_DOMAIN = "fundacion.rodion.com.co";

/** Seeds of the project and funding source the demo treasury budgets (scripts/demo-identity.sh). */
export const PROJECT_SEED = "demo-project-comedor";
export const SOURCE_SEED = "demo-source-donaciones";

/** A donor the council revoked in the demo, to show what a revoked address looks like. */
export const REVOKED_DONOR = "GAJ4YHCDG7BDX73V2KPIULSAXFNVBPJ7PXKQE2LUU37ATZVVEUPSEDYW";

export const EXPLORER = "https://stellar.expert/explorer/testnet";
export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const addressUrl = (a: string) => `${EXPLORER}/${a.startsWith("C") ? "contract" : "account"}/${a}`;
