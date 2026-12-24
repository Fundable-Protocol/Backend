import { RpcProvider, num, hash } from 'starknet';
import type {
    DonationTxVerifier,
    DonationTxVerification,
} from './donation.verifier';

type StarknetReceiptLike = {
    execution_status?: string;
    finality_status?: string;
    status?: string;
    block_number?: number | string;
    block_hash?: string;
    block_timestamp?: number;
    events?: Array<{
        from_address?: string;
        keys?: string[];
        data?: string[];
    }>;
};

const TRANSFER_SELECTOR = hash.getSelectorFromName('Transfer');

const toHex = (value: string | number | bigint): string => {
    try {
        return num.toHex(value);
    } catch {
        return String(value).toLowerCase();
    }
};

const parseU256 = (low?: string, high?: string): string | null => {
    if (low == null) return null;
    try {
        const l = BigInt(low);
        const h = BigInt(high ?? '0x0');
        return (l + (h << 128n)).toString();
    } catch {
        return null;
    }
};

const normalizeStatus = (
    receipt: StarknetReceiptLike
): 'pending' | 'confirmed' | 'failed' => {
    const exec = (receipt.execution_status ?? '').toUpperCase();
    const finality = (receipt.finality_status ?? '').toUpperCase();
    const status = (receipt.status ?? '').toUpperCase();

    if (exec === 'REVERTED' || status === 'REVERTED' || status === 'REJECTED') {
        return 'failed';
    }
    if (
        exec === 'SUCCEEDED' ||
        status === 'ACCEPTED_ON_L2' ||
        status === 'ACCEPTED_ON_L1' ||
        finality === 'ACCEPTED_ON_L2' ||
        finality === 'ACCEPTED_ON_L1'
    ) {
        // Only treat as confirmed when execution succeeded (or status explicitly accepted).
        if (exec === 'SUCCEEDED' || status.startsWith('ACCEPTED') || finality.startsWith('ACCEPTED')) {
            return 'confirmed';
        }
    }
    // Some providers return only finality_status without execution_status.
    if (finality.startsWith('ACCEPTED') && exec !== 'REVERTED') {
        return 'confirmed';
    }
    if (exec === '' && finality === '' && status === '') {
        return 'pending';
    }
    return 'pending';
};

const extractTransfer = (
    receipt: StarknetReceiptLike
): { tokenAddress: string; recipientAddress: string; amount: string } | null => {
    const events = receipt.events ?? [];
    for (const ev of events) {
        const keys = ev.keys ?? [];
        const data = ev.data ?? [];
        const selector = keys[0];
        const isTransfer =
            keys.length >= 3 &&
            selector !== undefined &&
            (toHex(selector) === toHex(TRANSFER_SELECTOR) || keys.length === 3) &&
        const firstKey = keys[0];
        const isTransfer =
            keys.length >= 3 &&
            firstKey !== undefined &&
            (toHex(firstKey) === toHex(TRANSFER_SELECTOR) || keys.length === 3) &&
            data.length >= 2;
        if (!isTransfer) continue;
        const tokenAddress = ev.from_address ? toHex(ev.from_address) : null;
        const recipientAddress = keys[2] ? toHex(keys[2]) : null;
        const amount = parseU256(data[0], data[1]);
        if (tokenAddress && recipientAddress && amount != null) {
            return { tokenAddress, recipientAddress, amount };
        }
    }
    return null;
};

export class StarknetRpcDonationVerifier implements DonationTxVerifier {
    private readonly provider: RpcProvider;

    constructor(options: { rpcUrl: string; provider?: RpcProvider }) {
        this.provider = options.provider ?? new RpcProvider({ nodeUrl: options.rpcUrl });
    }

    async verifyTransaction(args: {
        transactionHash: string;
        network: string;
    }): Promise<DonationTxVerification> {
        // network is informational; RPC URL determines the chain.
        void args.network;
        let receipt: StarknetReceiptLike | undefined;
        try {
            receipt = (await this.provider.getTransactionReceipt(
                args.transactionHash
            )) as unknown as StarknetReceiptLike;
        } catch (error: any) {
            const msg = String(error?.message ?? error ?? '');
            // Not found / pending propagation -> treat as pending.
            if (/not found|pending|receipt/i.test(msg)) {
                return { status: 'pending' };
            }
            throw error;
        }

        if (!receipt) return { status: 'pending' };

        const status = normalizeStatus(receipt);
        const blockNumber =
            receipt.block_number != null ? String(receipt.block_number) : null;
        const blockTimestamp =
            receipt.block_timestamp != null
                ? new Date(Number(receipt.block_timestamp) * 1000)
                : null;

        if (status === 'pending') {
            return { status: 'pending', blockNumber, blockTimestamp };
        }

        if (status === 'failed') {
            return {
                status: 'failed',
                blockNumber,
                blockTimestamp,
                failureReason: `On-chain execution status: ${receipt.execution_status ?? receipt.status ?? 'REVERTED'}`,
            };
        }

        const transfer = extractTransfer(receipt);
        if (!transfer) {
            return {
                status: 'failed',
                blockNumber,
                blockTimestamp,
                failureReason:
                    'Confirmed transaction did not contain a recognizable ERC20 Transfer event',
            };
        }

        return {
            status: 'confirmed',
            blockNumber,
            blockTimestamp,
            recipientAddress: transfer.recipientAddress,
            tokenAddress: transfer.tokenAddress,
            amount: transfer.amount,
        };
    }
}

export const createDonationVerifierFromEnv = (): DonationTxVerifier | null => {
    const rpcUrl = process.env.STARKNET_RPC_URL || process.env.CAIRO_RPC_URL;
    if (!rpcUrl) return null;
    return new StarknetRpcDonationVerifier({ rpcUrl });
};
