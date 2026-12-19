import { DataSource } from "typeorm";
import { loadConfig as loadIndexerConfig } from "../config/env.js";

const { databaseUrl } = loadIndexerConfig();

export const AppDataSource = new DataSource({
  type: "postgres",
  url: databaseUrl,
  synchronize: false,
  logging: true,
  entities: [`${__dirname}/../entities/*.ts`],
  migrations: [`${__dirname}/../migrations/*.ts`],
});
