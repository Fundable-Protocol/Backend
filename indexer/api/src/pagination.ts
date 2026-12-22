import { GraphQLError } from "graphql";
import type { ObjectLiteral, SelectQueryBuilder } from "typeorm";

export interface PaginationArgs {
  first?: number | null;
  after?: string | null;
}

export interface SortArgs {
  field?: string | null;
  direction?: string | null;
}

export interface PageInfo {
  hasNextPage: boolean;
  endCursor: string | null;
}

export interface Connection<TNode> {
  nodes: TNode[];
  pageInfo: PageInfo;
  totalCount: number;
}

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

export function encodeCursor(offset: number): string {
  return Buffer.from(String(offset), "utf8").toString("base64");
}

export function decodeCursor(cursor: string): number {
  const raw = Buffer.from(cursor, "base64").toString("utf8");
  if (!/^\d+$/.test(raw)) {
    throw new GraphQLError("Invalid pagination cursor");
  }
  const offset = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(offset)) {
    throw new GraphQLError("Invalid pagination cursor");
  }
  return offset;
}

export function resolvePagination(pagination?: PaginationArgs | null): {
  skip: number;
  take: number;
} {
  const skip = pagination?.after ? decodeCursor(pagination.after) : 0;
  const requested = pagination?.first ?? DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(requested) || requested < 1) {
    throw new GraphQLError("Pagination first must be a positive integer");
  }
  const take = Math.min(requested, MAX_PAGE_SIZE);
  return { skip, take };
}

export function applySorting<T extends ObjectLiteral>(
  qb: SelectQueryBuilder<T>,
  columns: Record<string, string>,
  sort: SortArgs | undefined | null,
  defaultColumn: string,
  defaultDirection: "ASC" | "DESC",
): SelectQueryBuilder<T> {
  const column = sort?.field ? (columns[sort.field] ?? defaultColumn) : defaultColumn;
  const direction =
    sort?.direction === "ASC" || sort?.direction === "DESC" ? sort.direction : defaultDirection;
  return qb.orderBy(column, direction);
}

export async function loadConnection<TRow extends ObjectLiteral, TNode>(
  qb: SelectQueryBuilder<TRow>,
  pagination: PaginationArgs | undefined | null,
  map: (row: TRow) => TNode,
): Promise<Connection<TNode>> {
  const { skip, take } = resolvePagination(pagination);
  const [rows, totalCount] = await qb
    .skip(skip)
    .take(take + 1)
    .getManyAndCount();
  const hasNextPage = rows.length > take;
  const pageRows = rows.slice(0, take);
  const endCursor = pageRows.length > 0 ? encodeCursor(skip + pageRows.length) : null;
  return {
    nodes: pageRows.map(map),
    pageInfo: { hasNextPage, endCursor },
    totalCount,
  };
}
