import { Network } from "../types/enums"

export const isStellarNetwork = (network: Network | string | null | undefined): boolean =>
  network === Network.STELLAR_MAINNET || network === Network.STELLAR_TESTNET
