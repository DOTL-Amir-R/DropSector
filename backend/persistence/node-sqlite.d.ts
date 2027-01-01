declare module 'node:sqlite' {
  export type SqlParam = string | number | bigint | Uint8Array | null;

  export interface StatementResult {
    changes: number | bigint;
    lastInsertRowid: number | bigint;
  }

  export interface StatementSync {
    run(...params: SqlParam[]): StatementResult;
    get(...params: SqlParam[]): Record<string, unknown> | undefined;
    all(...params: SqlParam[]): Array<Record<string, unknown>>;
  }

  export class DatabaseSync {
    constructor(path: string, options?: { open?: boolean; readOnly?: boolean });
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
  }
}
