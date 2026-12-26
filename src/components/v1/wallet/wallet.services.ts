import { Repository } from 'typeorm';
import WalletEntity from './wallet.entity';
import AppDataSource from '../../../config/persistence/data-source';
import { normalizeStellarAddress } from '../../../utils/stellar';

class _WalletService {
    private walletRepository: Repository<WalletEntity>;
    constructor(walletRepository: Repository<WalletEntity>) { this.walletRepository = walletRepository; }

    /** Resolve either a G... account or its M... muxed address to the same wallet. */
    async findByAddress(address: string): Promise<WalletEntity | null> {
        let lookupAddress = address;
        try {
            lookupAddress = normalizeStellarAddress(address).accountId;
        } catch {
            // Non-Stellar addresses are looked up as-is.
        }
        return this.walletRepository.findOne({
            where: { address: lookupAddress },
        });
    }
}

const walletRepository = AppDataSource.getRepository(WalletEntity);
export const WalletService = new _WalletService(walletRepository);
export default walletRepository;
