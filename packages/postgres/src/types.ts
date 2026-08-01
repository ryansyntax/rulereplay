import type {
  Awaitable,
  LawCaseResult,
  RunContext,
  UnknownRecord,
} from '@rulereplay/core';

export interface QueryResultLike<
  TRow extends Record<string, unknown> = Record<string, unknown>,
> {
  rows: TRow[];
  rowCount?: number | null;
}

export interface PostgresClient {
  query<TRow extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResultLike<TRow>>;
  end(): Awaitable<void>;
}

export type PostgresClientFactory = (
  connectionString: string,
) => Awaitable<PostgresClient>;

export interface DisposableDatabase {
  readonly name: string;
  readonly connectionString: string;
  readonly createdAt: string;
  readonly template?: string;
  readonly metadata?: UnknownRecord;
  dispose(): Promise<void>;
}

export interface PostgresExecution<TDatabase = unknown> {
  database: TDatabase;
  lawId: string;
  tier: string;
  seed: number;
  run: number;
}

export interface AutomaticMigrationProofOptions<
  TDatabase = DisposableDatabase,
> {
  /**
   * Repository migration root, for example `prisma/migrations`.
   */
  directory: string;
  fileName?: string;
  table?: string;
  idColumn?: string;
  completedColumn?: string | false;
  rolledBackColumn?: string | false;
  checksumColumn?: string | false;
  /**
   * Defaults to true. Set false only for a migration system that does not
   * persist source checksums.
   */
  requireChecksums?: boolean;
  connectionString?:
    | string
    | ((
        database: TDatabase,
        context: RunContext,
      ) => Awaitable<string>);
  clientFactory?: PostgresClientFactory;
}

export interface PostgresFailureInspectionOptions {
  /**
   * Owner-private manifest directory.
   * Defaults to `.rulereplay/postgres-inspections`.
   */
  directory?: string;
  /**
   * Bounded retention window. Defaults to 24 hours and may not exceed 30 days.
   */
  retainForMs?: number;
  /**
   * Injectable clock for deterministic infrastructure tests.
   */
  now?: () => Date;
}

export interface PostgresTierOptions<
  TWorld = unknown,
  TDatabase = DisposableDatabase,
> {
  name?: string;
  runs?: number;
  createDatabase: (input: {
    world: TWorld;
    context: RunContext;
  }) => Awaitable<TDatabase>;
  migrate?: (
    database: TDatabase,
    context: RunContext,
  ) => Awaitable<void>;
  verifyMigrations?: (
    database: TDatabase,
    context: RunContext,
  ) => Awaitable<void>;
  /**
   * Built-in authoritative proof, executed after migrate and before any seed
   * or law code. It requires no application verification callback.
   */
  migrationProof?: AutomaticMigrationProofOptions<TDatabase>;
  seed?: (
    database: TDatabase,
    world: TWorld,
    context: RunContext,
  ) => Awaitable<void>;
  bindWorld?: (
    world: TWorld,
    database: TDatabase,
    context: RunContext,
  ) => Awaitable<unknown>;
  observe?: (
    database: TDatabase,
    world: TWorld,
    result: LawCaseResult,
    context: RunContext,
  ) => Awaitable<unknown>;
  dispose?: (
    database: TDatabase,
    context: RunContext,
  ) => Awaitable<void>;
  failureInspection?: PostgresFailureInspectionOptions;
  /**
   * @deprecated Use failureInspection for a bounded, manifested retention.
   */
  keepFailed?: boolean;
  setup?: () => Awaitable<void>;
  teardown?: () => Awaitable<void>;
  metadata?: (
    database?: TDatabase,
  ) => Awaitable<UnknownRecord>;
}
