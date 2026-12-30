import { readFileSync } from "node:fs";
import { join } from "node:path";

import { getMetadataArgsStorage } from "typeorm";
import { describe, expect, test } from "vitest";

import { CancelAction } from "./entity/CancelAction.js";
import { Stream } from "./entity/Stream.js";
import { STREAM_STATUS_VALUES } from "./entity/StreamStatus.js";
import { WithdrawalAction } from "./entity/WithdrawalAction.js";

const schema = readFileSync(join(import.meta.dirname, "../../schema.graphql"), "utf8");

/** Field names of a `type X { ... }` block in schema.graphql. */
function schemaFields(typeName: string): string[] {
  const match = schema.match(new RegExp(`type ${typeName} \\{([\\s\\S]*?)\\n\\}`));
  if (!match?.[1]) throw new Error(`type ${typeName} not found in schema.graphql`);

  return match[1]
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => line.split(":")[0]?.trim() ?? "");
}

/**
 * Internal columns the balance projection reads that are deliberately not part
 * of the GraphQL `Stream` type.
 */
const INTERNAL_COLUMNS = new Set(["cliffTime", "pausedAt", "canceledAt"]);

// biome-ignore lint/complexity/noBannedTypes: TypeORM metadata targets are class constructors
function entityFields(target: Function, allowed: string[]): string[] {
  const storage = getMetadataArgsStorage();
  const columns = storage.columns.filter(
    (column) => column.target === target && !INTERNAL_COLUMNS.has(String(column.propertyName)),
  );
  // only the inverse relations the schema actually exposes (`withdrawals`, `cancelAction`);
  // the owning `stream` side backs the `streamId` column and is not a schema field
  const relations = storage.relations.filter(
    (relation) => relation.target === target && allowed.includes(relation.propertyName),
  );

  return [...columns, ...relations].map((entry) => entry.propertyName).sort();
}

describe("stream indexer schema parity", () => {
  test.each([
    ["Stream", Stream],
    ["WithdrawalAction", WithdrawalAction],
    ["CancelAction", CancelAction],
  ])("type %s matches the TypeORM entity", (typeName, target) => {
    const fromSchema = schemaFields(typeName).sort();
    const fromEntity = entityFields(target, fromSchema);

    expect(fromEntity).toEqual(fromSchema);
  });

  test("StreamStatus enum values match schema.graphql", () => {
    expect([...STREAM_STATUS_VALUES].sort()).toEqual(["ACTIVE", "CANCELLED", "COMPLETED"]);
    expect(schema).toContain("enum StreamStatus");
  });
});
