import "./caatinga-polyfills.js";
export { Client } from "./client.js";
export * from "./types.js";

export const networks = {
  testnet: {
    networkPassphrase: "Test SDF Network ; September 2015",
    contractId: "CBPVHJKAJU7DHFZTU6BGFZ647ME6CE62B7WEPZB4NDYLGWRPRPBBICCV",
  },
} as const;