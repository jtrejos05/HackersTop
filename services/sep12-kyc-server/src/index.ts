import { loadConfig } from "./config.js";
import { DryRunRegistry, SorobanRegistry } from "./registry.js";
import { createApp } from "./server.js";
import { Store } from "./store.js";
import { Vault } from "./vault.js";

const config = loadConfig();
const registry = config.soroban
  ? new SorobanRegistry(config.soroban, config.networkPassphrase)
  : new DryRunRegistry();
const app = createApp({ config, store: new Store(config.dataDir, new Vault(config.dataKey)), registry });

app.listen(config.port, () => {
  console.log(`SEP-12 KYC/KYB server on ${config.publicUrl} (port ${config.port})`);
  console.log(
    config.soroban
      ? `Attesting in identity-registry ${config.soroban.registryId}`
      : "Dry run: attestations are kept in memory. Set SOROBAN_RPC_URL, IDENTITY_REGISTRY_ID and VERIFIER_SECRET to write them on chain.",
  );
});
