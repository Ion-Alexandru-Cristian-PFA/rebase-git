import { describe, expect, it } from "vite-plus/test";
import { readPairingMaterial } from "#web/app/environment/browser-local-environment-session.ts";

describe("browser local Environment bootstrap", () => {
  it("reads browser pairing material from the URL", () => {
    expect(readPairingMaterial({ hash: "#654-321", pathname: "/pair" })).toBe(
      "654-321",
    );
  });
});
