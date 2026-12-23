export type DonationTxStatus = 'pending' | 'confirmed' | 'failed';

export interface DonationTxVerification {
    status: DonationTxStatus;
    blockNumber?: string | null;
    blockTimestamp?: Date | null;
    /** Recipient/campaign contract address observed on-chain (lowercased). */
    recipientAddress?: string | null;
    /** Token contract address observed on-chain (lowercased). */
    tokenAddress?: string | null;
    /** Token amount in the same base units as the donation record (decimal string). */
    amount?: string | null;
    failureReason?: string | null;
}

export interface DonationTxVerifier {
    verifyTransaction(args: {
        transactionHash: string;
        network: string;
    }): Promise<DonationTxVerification>;
}
