import { makeExecutableSchema } from "@graphql-tools/schema";
import {
  type DefinitionNode,
  type DocumentNode,
  type FieldDefinitionNode,
  Kind,
  parse,
  print,
} from "graphql";
import type { DataSource } from "typeorm";

import { distributionsSchemaSdl } from "@fundable-indexer/distributions";
import { streamsSchemaSdl } from "@fundable-indexer/streams";

import { createResolvers } from "./resolvers.js";

const SHARED_TYPE_NAMES = new Set(["PaginationInput", "PageInfo", "SortDirection"]);

/**
 * Combines domain GraphQL SDL files into one executable schema definition.
 *
 * Shared types (`PageInfo`, `PaginationInput`, `SortDirection`) must be
 * identical across domains, and `Query` definitions are merged field by field.
 */
export function composeTypeDefs(schemas: string[]): DocumentNode {
  const shared = new Map<string, DefinitionNode>();
  const types = new Map<string, DefinitionNode>();
  const queryFields: FieldDefinitionNode[] = [];
  const extras: DefinitionNode[] = [];

  for (const sdl of schemas) {
    const document = parse(sdl);
    for (const definition of document.definitions) {
      if (
        definition.kind === Kind.OPERATION_DEFINITION ||
        definition.kind === Kind.SCHEMA_DEFINITION ||
        definition.kind === Kind.SCHEMA_EXTENSION
      ) {
        continue;
      }

      if (!("name" in definition) || definition.name === undefined) {
        extras.push(definition);
        continue;
      }

      const name = definition.name.value;

      if (definition.kind === Kind.OBJECT_TYPE_DEFINITION && name === "Query") {
        queryFields.push(...(definition.fields ?? []));
        continue;
      }

      if (SHARED_TYPE_NAMES.has(name)) {
        const existing = shared.get(name);
        if (existing) {
          if (print(existing) !== print(definition)) {
            throw new Error(`Conflicting shared GraphQL type: ${name}`);
          }
          continue;
        }
        shared.set(name, definition);
        continue;
      }

      const key = `${definition.kind}:${name}`;
      const existing = types.get(key);
      if (existing) {
        if (print(existing) !== print(definition)) {
          throw new Error(`Duplicate GraphQL definition: ${name}`);
        }
        continue;
      }
      types.set(key, definition);
    }
  }

  const definitions: DefinitionNode[] = [...extras, ...shared.values(), ...types.values()];

  if (queryFields.length > 0) {
    definitions.push({
      kind: Kind.OBJECT_TYPE_DEFINITION,
      name: { kind: Kind.NAME, value: "Query" },
      fields: queryFields,
    });
  }

  return { kind: Kind.DOCUMENT, definitions };
}

export function composeDomainSchemas(): DocumentNode {
  return composeTypeDefs([streamsSchemaSdl, distributionsSchemaSdl]);
}

export function createSchema(dataSource: DataSource) {
  return makeExecutableSchema({
    typeDefs: composeDomainSchemas(),
    resolvers: createResolvers(dataSource) as never,
  });
}
