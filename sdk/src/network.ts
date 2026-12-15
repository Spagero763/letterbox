import { Asset, Networks } from "@stellar/stellar-sdk";

export interface Network {
  name: string;
  rpcUrl: string;
  passphrase: string;
  friendbotUrl?: string;
  /** Base URL of a block explorer, for links in output. */
  explorer: string;
}

export const TESTNET: Network = {
  name: "testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  passphrase: Networks.TESTNET,
  friendbotUrl: "https://friendbot.stellar.org",
  explorer: "https://stellar.expert/explorer/testnet",
};

export const PUBLIC: Network = {
  name: "public",
  rpcUrl: "https://mainnet.sorobanrpc.com",
  passphrase: Networks.PUBLIC,
  explorer: "https://stellar.expert/explorer/public",
};

export const STROOPS_PER_LUMEN = 10_000_000n;

export function assetContract(asset: Asset, network: Network): string {
  return asset.contractId(network.passphrase);
}
