import type { Request, Response } from "express"
import { sendError, sendSuccess } from "../../../utils/apiResponse"
import { getTokensForNetwork, isTokenNetwork, TOKEN_NETWORKS } from "../../../config/tokens"

export const listTokens = async (req: Request, res: Response): Promise<void> => {
  const network = req.query.network
  if (!isTokenNetwork(network)) {
    sendError(res, 400, {
      code: "UNKNOWN_NETWORK",
      message: `network query parameter must be one of: ${TOKEN_NETWORKS.join(", ")}`,
    })
    return
  }
  sendSuccess(res, { network, tokens: getTokensForNetwork(network) })
}
