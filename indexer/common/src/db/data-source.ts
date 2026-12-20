import { DataSource } from 'typeorm';
import { loadConfig } from '../config/env.js';
import { IndexedEvent } from '../entities/indexed-event.entity.js';
import { Stream } from '../../../streams/src/entities/stream.entity.js';
import { WithdrawalAction } from '../../../streams/src/entities/withdrawal-action.entity.js';
import { CancelAction } from '../../../streams/src/entities/cancel-action.entity.js';
import { DistributionBatch } from '../../../distributions/src/entities/distribution-batch.entity.js';
import { ClaimAction } from '../../../distributions/src/entities/claim-action.entity.js';

const { databaseUrl } = loadConfig();

export const AppDataSource = new DataSource({
  type: 'postgres',
  url: databaseUrl,
  synchronize: false,
  logging: true,
  entities: [
    IndexedEvent,
    Stream,
    WithdrawalAction,
    CancelAction,
    DistributionBatch,
    ClaimAction,
  ],
  migrations: [
    __dirname + '/../migrations/*.ts',
    __dirname + '/../../../streams/src/migrations/*.ts',
    __dirname + '/../../../distributions/src/migrations/*.ts',
  ],
});