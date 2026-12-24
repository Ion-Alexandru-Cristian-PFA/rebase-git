import { describe, expect, it } from "vite-plus/test";
import { catalogEntry, hostRepositories } from "#tests-support/fixtures.ts";
import {
  cloneGroups,
  folderPath,
  formatLastOpened,
  projectItems,
  urlSource,
} from "#web/features/open-project/open-project-state.ts";

describe("open project state", () => {
  it("matches repository names and paths", () => {
    const repositories = repositoryFixtures();

    expect(projectNames(projectItems(repositories, "WORK"))).toEqual([
      "workbench",
    ]);
    expect(projectNames(projectItems(repositories, "/srv"))).toEqual([
      "ci-images",
      "infrastructure",
    ]);
  });

  it.each([
    ["https://github.com/acme/api.git", "https://github.com/acme/api.git"],
    ["github.com/acme/api", "https://github.com/acme/api"],
    ["git@github.com:acme/api.git", "git@github.com:acme/api.git"],
    ["file:///srv/git/api.git", "file:///srv/git/api.git"],
    [
      "git clone --depth 1 'https://github.com/acme/api.git' work",
      "https://github.com/acme/api.git",
    ],
  ])("reads the repository to clone from %s", (query, url) => {
    expect(urlSource(query)).toMatchObject({ name: "api", url });
  });

  it("leaves names and paths to the project search", () => {
    for (const query of ["api", "acme/api", "~/code/api", "fix api.example"])
      expect(urlSource(query)).toBeUndefined();
  });

  it("reads a pasted path on any platform", () => {
    for (const path of ["~", "~/code/api", "/srv/api", "C:\\code\\api"])
      expect(folderPath(` ${path} `)).toBe(path);
    expect(folderPath('"/srv/my api"')).toBe("/srv/my api");
    expect(folderPath("acme/api")).toBeUndefined();
  });

  it("lists every project once, most recently opened first", () => {
    const projects = projectItems(repositoryFixtures(), "");

    expect(projectNames(projects)).toEqual([
      "rebase-git",
      "workbench",
      "api-experiments",
      "ci-images",
      "infrastructure",
    ]);
  });

  it("drops the signed-in owner and tags only the minority visibility", () => {
    const [group] = cloneGroups(
      [
        hostRepositories({
          account: "Alex",
          repositories: [
            { name: "alex/rebase-git" },
            { name: "alex/notes", private: true },
            { name: "alex/dotfiles", private: true },
            { name: "acme/api", private: true },
          ],
        }),
      ],
      "",
    );

    expect(
      group?.sources.map(({ label, visibility }) => [label, visibility]),
    ).toEqual([
      ["rebase-git", "Public"],
      ["notes", undefined],
      ["dotfiles", undefined],
      ["acme/api", undefined],
    ]);
  });

  it("tags no visibility when there is no minority", () => {
    const groups = cloneGroups(
      [
        hostRepositories({
          repositories: [
            { name: "acme/api", private: true },
            { name: "acme/web", private: true },
          ],
        }),
        hostRepositories({
          host: "github.example.com",
          repositories: [
            { name: "acme/api", private: true },
            { name: "acme/web" },
          ],
        }),
      ],
      "",
    );

    expect(
      groups.flatMap(({ sources }) =>
        sources.map(({ visibility }) => visibility),
      ),
    ).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("formats compact recent times", () => {
    const now = new Date("2026-08-24T15:00:00").getTime();

    expect(formatLastOpened("2026-08-24T13:00:00", now)).toBe("2h");
    expect(formatLastOpened("2026-08-23T20:00:00", now)).toBe("Yesterday");
  });
});

function repositoryFixtures() {
  return [
    catalogEntry({
      id: "workbench",
      lastOpenedAt: "2026-08-22T10:00:00Z",
      name: "workbench",
      path: "~/Personal/workbench",
    }),
    catalogEntry({
      id: "rebase",
      lastOpenedAt: "2026-08-24T12:00:00Z",
      name: "rebase-git",
      path: "~/Code/rebase-git",
    }),
    catalogEntry({
      id: "api",
      lastOpenedAt: "2026-08-21T10:00:00Z",
      name: "api-experiments",
      path: "~/Code/api-experiments",
    }),
    catalogEntry({
      id: "infrastructure",
      lastOpenedAt: "2026-08-19T10:00:00Z",
      name: "infrastructure",
      path: "/srv/git/infrastructure",
    }),
    catalogEntry({
      id: "ci",
      lastOpenedAt: "2026-08-20T10:00:00Z",
      name: "ci-images",
      path: "/srv/git/ci-images",
    }),
  ];
}

function projectNames(
  items: ReturnType<typeof projectItems>,
): readonly string[] {
  return items.map((item) => item.repository.name);
}
