export type EnvironmentChangeScope =
  | "refs"
  | "index"
  | "worktree"
  | "terminals"
  | "git-installation"
  | "focus"
  | "none";

export type EnvironmentQueryPersistence = "snapshot" | "query";

export type EnvironmentQueryMeta = {
  readonly changes: EnvironmentChangeScope;
  readonly repositoryId: string | null;
  readonly persist?: EnvironmentQueryPersistence | undefined;
};

declare module "@tanstack/react-query" {
  interface Register {
    queryMeta: EnvironmentQueryMeta;
  }
}
