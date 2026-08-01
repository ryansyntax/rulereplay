import type {
  Awaitable,
  LawCaseResult,
  RunContext,
  UnknownRecord,
} from '@rulereplay/core';

export interface MySqlQueryResult<
  TRow extends Record<string, unknown> = Record<string, unknown>,
> {
  rows: TRow[];
  affectedRows: number;
  insertId: number;
  warningStatus: number;
}

export type MySqlValue =
  | string
  | number
  | bigint
  | boolean
  | Date
  | null
  | Blob
  | Buffer
  | Uint8Array
  | MySqlValue[]
  | { [key: string]: MySqlValue };

export interface MySqlClient {
  query<
    TRow extends Record<string, unknown> = Record<string, unknown>,
  >(
    text: string,
    values?: readonly MySqlValue[],
  ): Promise<MySqlQueryResult<TRow>>;
  end(): Awaitable<void>;
}

export type MySqlClientFactory = (
  connectionString: string,
) => Awaitable<MySqlClient>;

export interface DisposableMySqlDatabase {
  readonly name: string;
  readonly connectionString: string;
  readonly createdAt: string;
  readonly metadata?: UnknownRecord;
  dispose(): Promise<void>;
}

export interface MySqlExecution<TDatabase = unknown> {
  database: TDatabase;
  lawId: string;
  tier: string;
  seed: number;
  run: number;
  boundaryAccesses: number;
}

export interface AutomaticMySqlMigrationProofOptions<
  TDatabase = DisposableMySqlDatabase,
> {
  directory: string;
  fileName?: string;
  table?: string;
  idColumn?: string;
  completedColumn?: string | false;
  rolledBackColumn?: string | false;
  checksumColumn?: string | false;
  requireChecksums?: boolean;
  connectionString?:
    | string
    | ((
        database: TDatabase,
        context: RunContext,
      ) => Awaitable<string>);
  clientFactory?: MySqlClientFactory;
}

export interface MySqlStorageEngineProofOptions<
  TDatabase = DisposableMySqlDatabase,
> {
  tables?: readonly string[];
  databaseName?:
    | string
    | ((
        database: TDatabase,
        context: RunContext,
      ) => Awaitable<string>);
  connectionString?:
    | string
    | ((
        database: TDatabase,
        context: RunContext,
      ) => Awaitable<string>);
  clientFactory?: MySqlClientFactory;
}

export interface MySqlServerProofOptions<
  TDatabase = DisposableMySqlDatabase,
> {
  allowedSeries?: readonly string[];
  connectionString?:
    | string
    | ((
        database: TDatabase,
        context: RunContext,
      ) => Awaitable<string>);
  clientFactory?: MySqlClientFactory;
}

export interface MySqlFailureInspectionOptions {
  directory?: string;
  retainForMs?: number;
  now?: () => Date;
}

export interface MySqlTierOptions<
  TWorld = unknown,
  TDatabase = DisposableMySqlDatabase,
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
  migrationProof?: AutomaticMySqlMigrationProofOptions<TDatabase>;
  serverProof?:
    | false
    | MySqlServerProofOptions<TDatabase>;
  storageEngineProof?:
    | false
    | MySqlStorageEngineProofOptions<TDatabase>;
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
  failureInspection?: MySqlFailureInspectionOptions;
  setup?: () => Awaitable<void>;
  teardown?: () => Awaitable<void>;
  metadata?: (
    database?: TDatabase,
  ) => Awaitable<UnknownRecord>;
}
