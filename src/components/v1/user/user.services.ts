import AppDataSource from '../../../config/persistence/data-source';
import UserEntity from './user.entity';
import WalletEntity from '../wallet/wallet.entity';
import { UserService } from './user.service';

const userService = new UserService(
    AppDataSource.getRepository(UserEntity),
    AppDataSource.getRepository(WalletEntity)
);

export default userService;
