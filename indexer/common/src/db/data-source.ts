import { DataSource } from "typeorm";

export const AppDataSource = new DataSource({
  type: "postgres",
  url: process.env.INDEXER_DATABASE_URL ?? "",
  synchronize: false,
  logging: true,
  entities: [`${__dirname}/../entities/*.ts`],
  migrations: [`${__dirname}/../migrations/*.ts`],
});
