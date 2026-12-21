import { z } from "zod";
import { Network } from "../../../types/enums";

export const MAX_RECIPIENT_CHECK_BATCH_SIZE = Math.max(1, Number(process.env.DISTRIBUTION_RECIPIENT_CHECK_MAX_BATCH_SIZE) || 100);

export const checkRecipientsSchema = z.object({
  network: z.enum([Network.MAINNET, Network.TESTNET]),
  assetCode: z.string().trim().min(1).max(12),
  issuer: z.string().trim().min(1),
  addresses: z.array(z.string().trim().min(1)).min(1).max(MAX_RECIPIENT_CHECK_BATCH_SIZE),
});
export type CheckRecipientsInput = z.infer<typeof checkRecipientsSchema>;
