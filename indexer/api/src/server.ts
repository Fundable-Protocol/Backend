import { ApolloServer } from "@apollo/server";
import { startStandaloneServer } from "@apollo/server/standalone";
import type { DataSource } from "typeorm";

import { createSchema } from "./schema.js";

export interface ApiContext {
  dataSource: DataSource;
}

export function createApolloServer(dataSource: DataSource) {
  return new ApolloServer<ApiContext>({
    schema: createSchema(dataSource),
    introspection: true,
  });
}

export async function startApiServer(options: {
  dataSource: DataSource;
  port?: number;
}) {
  const server = createApolloServer(options.dataSource);
  const { url } = await startStandaloneServer(server, {
    listen: { port: options.port ?? 4000, host: "127.0.0.1" },
    context: async () => ({ dataSource: options.dataSource }),
  });
  return { server, url };
}
