import type { DataSource, Repository } from "typeorm";
import { LedgerCursorEntity } from "./entity/LedgerCursor.js";

export interface CursorRecord {
  id: bigint;
  source: string;
  domain: string;
  lastLedgerSeq: bigint | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Persists poller progress in the `ledger_cursor` table.
 * Each row is keyed by a (source, domain) pair.
 */
export class CursorRepository {
  private readonly repo: Repository<LedgerCursorEntity>;

  constructor(dataSource: DataSource) {
    this.repo = dataSource.getRepository(LedgerCursorEntity);
  }

  /**
   * Returns the cursor for (source, domain), or null if none exists yet.
   */
  async getCursor(source: string, domain: string): Promise<CursorRecord | null> {
    assertKey(source, domain);

    const row = await this.repo.findOne({ where: { source, domain } });
    return row ? toCursorRecord(row) : null;
  }

  /**
   * Creates the cursor row for (source, domain) if it is missing.
   * An existing row is left unchanged and returned as is.
   */
  async initializeCursor(
    source: string,
    domain: string,
    lastLedgerSeq: bigint | null = null,
  ): Promise<CursorRecord> {
    assertKey(source, domain);
    assertLedgerSeq(lastLedgerSeq);

    await this.repo
      .createQueryBuilder()
      .insert()
      .into(LedgerCursorEntity)
      .values({ source, domain, lastLedgerSeq })
      .orIgnore()
      .execute();

    const cursor = await this.getCursor(source, domain);
    if (!cursor) {
      throw new Error(`Cursor (${source}, ${domain}) was not found after initialize`);
    }
    return cursor;
  }

  /**
   * Advances the cursor for (source, domain) to lastLedgerSeq.
   * A lower value than the stored one never rolls the cursor back.
   * Throws if the cursor has not been initialized.
   */
  async updateCursor(source: string, domain: string, lastLedgerSeq: bigint): Promise<CursorRecord> {
    assertKey(source, domain);
    assertLedgerSeq(lastLedgerSeq);
    if (lastLedgerSeq === null) {
      throw new Error("lastLedgerSeq must not be null");
    }

    await this.repo
      .createQueryBuilder()
      .update(LedgerCursorEntity)
      .set({ lastLedgerSeq, updatedAt: () => "NOW()" })
      .where("source = :source AND domain = :domain", { source, domain })
      .andWhere("(last_ledger_seq IS NULL OR last_ledger_seq < :lastLedgerSeq)", { lastLedgerSeq })
      .execute();

    const cursor = await this.getCursor(source, domain);
    if (!cursor) {
      throw new Error(`Cursor (${source}, ${domain}) does not exist; initialize it first`);
    }
    return cursor;
  }
}

function assertKey(source: string, domain: string): void {
  if (source.trim() === "") {
    throw new Error("source must not be empty");
  }
  if (domain.trim() === "") {
    throw new Error("domain must not be empty");
  }
}

function assertLedgerSeq(value: bigint | null): void {
  if (value !== null && value < 0n) {
    throw new Error("lastLedgerSeq must be >= 0");
  }
}

function toCursorRecord(row: LedgerCursorEntity): CursorRecord {
  return {
    id: BigInt(row.id),
    source: row.source,
    domain: row.domain,
    lastLedgerSeq: row.lastLedgerSeq === null ? null : BigInt(row.lastLedgerSeq),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
