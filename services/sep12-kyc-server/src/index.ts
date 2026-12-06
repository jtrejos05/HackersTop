import { anchorAccessLog } from "./audit.js";
import { loadConfig } from "./config.js";
import { DryRunRegistry, SorobanRegistry } from "./registry.js";
import { createApp } from "./server.js";
import { Store } from "./store.js";
import { Vault } from "./vault.js";

const config = loadConfig();
const registry = config.soroban ? new SorobanRegistry(config.soroban, config.networkPassphrase) : new DryRunRegistry();
const store = new Store(config.dataDir, new Vault(config.dataKey));
const app = createApp({ config, store, registry });

// Anchor the access log on chain now and then, only when writing on chain.
if (config.soroban && config.anchorEveryMinutes > 0) {
  const anchor = () =>
    anchorAccessLog(store.access, registry)
      .then((a) => a && console.log(`Access log anchored: entry ${a.index}, tx ${a.tx}`))
      .catch((e: Error) => console.error(`Could not anchor the access log: ${e.message}`));
  void anchor();
  setInterval(anchor, config.anchorEveryMinutes * 60_000).unref();
}

app.listen(config.port, () => {
  console.log(`SEP-12 KYC/KYB server on ${config.publicUrl} (port ${config.port})`);
  console.log(
    config.soroban
      ? `Attesting in identity-registry ${config.soroban.registryId}`
      : "Dry run: attestations are kept in memory. Set SOROBAN_RPC_URL, IDENTITY_REGISTRY_ID and VERIFIER_SECRET to write them on chain.",
  );
});
