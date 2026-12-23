import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DataSource } from "typeorm";
import { loadConfig } from "../config/env.js";
import { IndexedEvent } from "./entity/IndexedEvent.js";

const here = dirname(fileURLToPath(import.meta.url));

export const AppDataSource = new DataSource({
  type: "postgres",
  url: loadConfig().databaseUrl,
  synchronize: false,
  logging: true,
  entities: [IndexedEvent],
  migrations: [join(here, "migrations", "*.{ts,js}")],
});
