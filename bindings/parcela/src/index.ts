import "./caatinga-polyfills.js";
export { Client } from "./client.js";
export * from "./types.js";

export const networks = {
  testnet: {
    networkPassphrase: "Test SDF Network ; September 2015",
    contractId: "CCDOAKGVCQDSHJ7E6MHYNY32DFGVDMLC3ETC6JMXJ56UYUUFWAAWTQJG",
  },
} as const;