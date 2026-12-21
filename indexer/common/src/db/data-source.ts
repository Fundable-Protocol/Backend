import { DataSource } from 'typeorm';
import { loadConfig } from '../config/env.js';

const config = loadConfig();

export const AppDataSource = new DataSource({
  type: 'postgres',
  url: config.databaseUrl,
  synchronize: false,
  logging: true,
  entities: [__dirname + '/../entities/*.ts'],
  migrations: [__dirname + '/../migrations/*.ts'],
});
