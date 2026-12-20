import { bitbucketApiTokenScopes } from "#contracts/source-control/source-control.contract.ts";
import type { BitbucketClient } from "#server/features/source-control/hosts/bitbucket-host.ts";

interface BitbucketPullRequestNode {
  readonly id: number;
  readonly state?: "OPEN" | "MERGED" | "DECLINED" | "SUPERSEDED";
  readonly draft?: boolean;
  readonly fork?: boolean;
  readonly checks?: readonly string[];
}

interface BitbucketRepository {
  readonly name: string;
  readonly private?: boolean;
  readonly updatedOn?: string;
}

export function fakeBitbucket(
  bySourceBranch: Readonly<
    Record<string, readonly BitbucketPullRequestNode[]>
  > = {},
  {
    userStatus = 200,
    workspacesStatus = 200,
    repositories = [],
    scopes = bitbucketApiTokenScopes,
  }: {
    readonly userStatus?: number;
    readonly scopes?: readonly string[];
    readonly workspacesStatus?: number;
    readonly repositories?: readonly BitbucketRepository[];
  } = {},
) {
  const requests: { readonly url: string; readonly authorization: string }[] =
    [];
  const nodes = Object.entries(bySourceBranch).flatMap(([branch, found]) =>
    found.map((node) => ({ ...node, branch })),
  );
  const answer = (body: unknown, status = 200) =>
    Promise.resolve({ status, body: JSON.stringify(body) });
  const bitbucket: BitbucketClient = {
    get: (url, authorization) => {
      requests.push({ url, authorization });
      const { pathname, searchParams } = new URL(url);
      if (pathname === "/2.0/user")
        return Promise.resolve({
          status: userStatus,
          body: JSON.stringify({ username: "octo", display_name: "Octo" }),
          scopes,
        });
      if (pathname === "/2.0/user/workspaces")
        return answer(
          {
            values: [
              ...new Set(repositories.map(({ name }) => name.split("/")[0])),
            ].map((slug) => ({ workspace: { slug } })),
          },
          workspacesStatus,
        );
      const workspace = /^\/2\.0\/repositories\/([^/]+)$/.exec(pathname)?.[1];
      if (workspace !== undefined) {
        const pagelen = Number(searchParams.get("pagelen"));
        const page = Number(searchParams.get("page") ?? 1);
        const all = repositories.filter(({ name }) =>
          name.startsWith(`${workspace}/`),
        );
        const next = new URL(url);
        next.searchParams.set("page", String(page + 1));
        return answer({
          ...(all.length > page * pagelen ? { next: next.href } : {}),
          values: all
            .slice((page - 1) * pagelen, page * pagelen)
            .map((repository) => ({
              full_name: repository.name,
              is_private: repository.private ?? false,
              description: "",
              updated_on:
                repository.updatedOn ?? "2026-10-01T10:00:00.123456+00:00",
              links: {
                clone: [
                  {
                    name: "https",
                    href: `https://octo@bitbucket.org/${repository.name}.git`,
                  },
                  {
                    name: "ssh",
                    href: `git@bitbucket.org:${repository.name}.git`,
                  },
                ],
              },
            })),
        });
      }
      const statuses = /\/commit\/head-(\d+)\/statuses$/.exec(pathname);
      if (statuses !== null)
        return answer({
          values: (
            nodes.find(({ id }) => String(id) === statuses[1])?.checks ?? []
          ).map((state) => ({ state })),
        });
      const fullName = pathname.split("/").slice(3, 5).join("/");
      const asNode = (node: BitbucketPullRequestNode & { branch: string }) => ({
        id: node.id,
        title: `Pull request ${node.id}`,
        state: node.state ?? "OPEN",
        draft: node.draft ?? false,
        source: {
          repository: {
            full_name: node.fork === true ? "fork/rebase" : fullName,
          },
          branch: { name: node.branch },
          commit: { hash: `head-${node.id}` },
        },
      });
      const wanted = /\/pullrequests\/(\d+)$/.exec(pathname)?.[1];
      if (wanted !== undefined) {
        const node = nodes.find(({ id }) => String(id) === wanted);
        return node === undefined
          ? answer({ type: "error" }, 404)
          : answer(asNode(node));
      }
      const query = searchParams.get("q") ?? "";
      const branches = new Set(
        [...query.matchAll(/source\.branch\.name = "([^"]*)"/g)].map(
          ([, branch]) => branch,
        ),
      );
      const source = /source\.repository\.full_name = "([^"]*)"/.exec(query);
      return answer({
        values: (source !== null && source[1] !== fullName
          ? []
          : nodes.filter(({ branch }) => branches.has(branch))
        )
          .slice(0, Number(searchParams.get("pagelen") ?? nodes.length))
          .map(asNode),
      });
    },
  };
  return { bitbucket, requests };
}
