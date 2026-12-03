/**
 * Read-only check of an address in identity-registry, and of what a
 * treasury's compliance policy lets it do. Simulates reads against Stellar
 * RPC: no account, no signature, nothing is sent.
 *
 *   npm run check -- <ADDRESS> --registry <C...>
 *   npm run check -- <ADDRESS> --treasury <C...>   # uses the treasury's registry
 */
import { parseArgs } from "node:util";

import { Networks, rpc } from "@stellar/stellar-sdk";

import { report, toPolicy, toStanding, type Kind, type Policy } from "./report.js";

const NETWORKS: Record<string, { rpcUrl?: string; passphrase: string }> = {
  testnet: { rpcUrl: "https://soroban-testnet.stellar.org", passphrase: Networks.TESTNET },
  mainnet: { passphrase: Networks.PUBLIC },
};

const USAGE = `Usage: npm run check -- <ADDRESS> [--registry C...] [--treasury C...]
                         [--network testnet|mainnet] [--rpc-url URL]

At least one of --registry and --treasury. With a treasury that has a compliance
policy, its registry is used. Mainnet needs --rpc-url.`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      registry: { type: "string" },
      treasury: { type: "string" },
      network: { type: "string", default: "testnet" },
      "rpc-url": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const address = positionals[0];
  if (values.help || !address || (!values.registry && !values.treasury)) {
    console.log(USAGE);
    process.exitCode = values.help ? 0 : 2;
    return;
  }
  const network = NETWORKS[values.network!];
  if (!network) throw new Error(`Unknown network ${values.network}: use testnet or mainnet`);
  const rpcUrl = values["rpc-url"] ?? network.rpcUrl;
  if (!rpcUrl) throw new Error(`--rpc-url is required on ${values.network}`);

  const server = new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith("http://") });
  const read = async (contractId: string, method: string, args?: Record<string, unknown>) =>
    (await server.queryContract(contractId, method, args, network.passphrase)).result as unknown;

  let treasury: { id: string; policy: Policy | undefined } | undefined;
  if (values.treasury) {
    treasury = { id: values.treasury, policy: await readPolicy(read, values.treasury) };
  }
  const registry = treasury?.policy?.registry ?? values.registry;
  if (treasury?.policy && values.registry && values.registry !== treasury.policy.registry) {
    console.warn(`Note: the treasury uses registry ${treasury.policy.registry}, not ${values.registry}.`);
  }
  if (!registry) {
    console.log(report(address, [], treasury).join("\n"));
    return;
  }

  const standings = [];
  for (const kind of ["Kyc", "Kyb"] as Kind[]) {
    const args = { subject: address, kind: { tag: kind, values: undefined } };
    standings.push(toStanding(kind, await read(registry, "status", args), await read(registry, "attestation", args)));
  }
  console.log(`Registry ${registry}`);
  console.log(report(address, standings, treasury).join("\n"));
}

/** A treasury deployed before compliance policies (< 0.5.0) has no `compliance` method. */
async function readPolicy(
  read: (id: string, method: string) => Promise<unknown>,
  treasury: string,
): Promise<Policy | undefined> {
  try {
    return toPolicy(await read(treasury, "compliance"));
  } catch (e) {
    if (/compliance/.test(String(e)) && /method|function|not found|exist/i.test(String(e))) {
      console.warn("Note: this treasury predates compliance policies (budget-treasury < 0.5.0).");
      return undefined;
    }
    throw e;
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
