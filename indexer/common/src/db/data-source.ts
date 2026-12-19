import { join } from "node:path";
import { env } from "node:process";
import { DataSource } from "typeorm";

export const AppDataSource = new DataSource({
  type: "postgres",
  url: env.INDEXER_DATABASE_URL ?? "",
  synchronize: false,
  logging: true,
  entities: [join(__dirname, "../entities/*.ts")],
  migrations: [join(__dirname, "../migrations/*.ts")],
});
