import type { Response } from "express";
import type { IRequest } from "../../../types/global";
import { sendError, sendSuccess } from "../../../utils/apiResponse";
import { checkRecipients } from "../../../services/stellar/recipients";
import type { CheckRecipientsInput } from "./recipient-check.validation";

export const checkDistributionRecipients = async (req: IRequest, res: Response): Promise<void> => {
  try {
    const input = req.body as CheckRecipientsInput;
    const results = await checkRecipients(input);
    sendSuccess(res, results);
  } catch (error) {
    sendError(res, 502, {
      code: "HORIZON_UNAVAILABLE",
      message: error instanceof Error ? error.message : "Unable to check recipient accounts",
    });
  }
};
