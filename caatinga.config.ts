import { readFileSync } from "node:fs";
import { defineConfig } from "@caatinga/core";

// The BRLT asset contract is created by scripts/setup-asset.sh, not by
// Caatinga: built-in asset contracts can't be Caatinga contracts or
// dependencies, so its ID is read from the file that script writes.
const asset = JSON.parse(readFileSync(new URL("./asset.testnet.json", import.meta.url), "utf8"));

export default defineConfig({
  project: "parcela",
  defaultNetwork: "testnet",

  contracts: {
    parcela: {
      path: "./contracts/parcela",
      wasm: "./target/wasm32v1-none/release/parcela.wasm",
      deployArgs: {
        admin: "${source.address}",
        asset: asset.contractId,
        // 1% platform fee, paid to the deploying (platform) account
        fee_bps: 100,
        fee_to: "${source.address}",
        // a plan defaults after its second missed installment
        max_missed: 2,
      },
    },
  },

  networks: {
    testnet: {
      rpcUrl: "https://soroban-testnet.stellar.org",
      networkPassphrase: "Test SDF Network ; September 2015",
    },
  },

  // Needed for `ctg status` to show bindings as fresh.
  frontend: {
    bindingsOutput: "./bindings",
  },

  // Checks after every deploy (and on `ctg wire`) that the contract points
  // at the right asset and has the expected fee.
  postDeployRead: [
    { contract: "parcela", method: "asset", args: {}, expect: { matcher: "contains", value: asset.contractId } },
    { contract: "parcela", method: "fee_bps", args: {}, expect: "100" },
    { contract: "parcela", method: "fee_to", args: {}, expect: { matcher: "contains", value: "${source.address}" } },
  ],

  smoke: {
    reads: [
      { contract: "parcela", method: "version", expect: "1" },
      { contract: "parcela", method: "plan_count", expect: { matcher: "reachable" } },
    ],
  },
});
