import { describe, expect, it } from "vite-plus/test";
import {
  distinctInitials,
  repositoryInitials,
} from "#web/features/repository-catalog/repository-badge.tsx";

describe("repository badge", () => {
  it("shows the first letters of the first two name parts", () => {
    expect(repositoryInitials("rebase-git")).toBe("RG");
  });

  it("shows the parent folder of a project whose name is taken twice", () => {
    expect(repositoryInitials("rebase-git (Work)")).toBe("RW");
  });

  it("adds the letter that tells open projects apart only where initials match", () => {
    const initials = (...labels: string[]) => [
      ...labels.map((label) => distinctInitials(labels).get(label)),
    ];

    expect(initials("shop", "docs")).toEqual(["S", "D"]);
    expect(initials("shop", "solo", "docs")).toEqual(["Sh", "So", "D"]);
    expect(initials("payments-web", "payments-worker")).toEqual(["PWe", "PWo"]);
    expect(initials("acme-shop-web", "acme-shop-api")).toEqual(["AW", "AA"]);
    expect(initials("shop", "shops")).toEqual([undefined, "Ss"]);
  });
});
