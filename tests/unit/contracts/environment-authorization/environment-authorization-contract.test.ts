import { describe, expect, it } from "vite-plus/test";
import { ExchangeEnvironmentPairing } from "#contracts/environment-authorization/environment-authorization.contract.ts";

describe("Environment authorization HTTP contract", () => {
  it.each(["123-456", "A".repeat(42), "A".repeat(44), `${"A".repeat(42)}+`])(
    "rejects %s as pairing material",
    (pairingMaterial) => {
      expect(() =>
        ExchangeEnvironmentPairing.parse({
          label: "Alex's workstation",
          pairingMaterial,
        }),
      ).toThrow();
    },
  );
});
