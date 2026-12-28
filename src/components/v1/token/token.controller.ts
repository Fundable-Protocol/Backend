import type { Request, RequestHandler, Response } from "express"
import { sendError, sendSuccess } from "../../../utils/apiResponse"
import { getTokensForNetwork, isTokenNetwork, TOKEN_NETWORKS } from "../../../config/tokens"
import type { SupportedToken, TokenNetwork } from "../../../config/tokens"
import { enrichSupportedToken } from "../../../services/stellar/issuerMetadata.service"

export type TokenEnricher = (
  network: TokenNetwork,
  token: SupportedToken,
) => Promise<SupportedToken>

export const createListTokensHandler = (
  enrichToken: TokenEnricher = enrichSupportedToken,
): RequestHandler =>
  async (req: Request, res: Response): Promise<void> => {
    const network = req.query.network
    if (!isTokenNetwork(network)) {
      sendError(res, 400, {
        code: "UNKNOWN_NETWORK",
        message: `network query parameter must be one of: ${TOKEN_NETWORKS.join(", ")}`,
      })
      return
    }
    const tokens = await Promise.all(
      getTokensForNetwork(network).map((token) => enrichToken(network, token)),
    )
    sendSuccess(res, { network, tokens })
  }

export const listTokens = createListTokensHandler()
