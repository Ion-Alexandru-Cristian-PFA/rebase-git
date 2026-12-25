import { describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import {
  commitInspection,
  unknownKeySignature,
  unsignedSignature,
  verifiedSignature,
} from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { CommitMetadata } from "#web/features/commit-inspection/commit-metadata.tsx";

const key = "SHA256:aFbW+AMOCtKlhfHTnE0UV4Ra0aQIWfa6u3japROpK2c";

describe("signature status", () => {
  it("shows the result as one glyph and explains it when pressed", async () => {
    const screen = await render(
      <CommitMetadata
        onOpenCommit={() => {}}
        details={commitInspection({ message: "Sign releases" })}
        signature={unknownKeySignature("NotAllowedSigner", key)}
      />,
    );
    const glyph = screen.getByRole("button", {
      name: "Signature: Unknown key",
    });
    const explanation = screen.getByText(
      "This key isn't in your allowed signers.",
    );

    await expect.element(glyph).toBeVisible();
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    await expect.element(glyph).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(explanation).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(explanation).not.toBeInTheDocument();
    await glyph.click();
    await expect.element(explanation).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: `Copy ${key}` }))
      .toHaveTextContent("SHA256:aFbW+AM…ROpK2c");
  });

  it("shows nothing for unsigned commits or a check still running", async () => {
    const screen = await render(
      <>
        {[unsignedSignature(), undefined, verifiedSignature()].map(
          (signature, index) => (
            <CommitMetadata
              onOpenCommit={() => {}}
              key={String(index)}
              details={commitInspection({
                oid: String(index).repeat(40),
                message: `Commit ${index}`,
              })}
              signature={signature}
            />
          ),
        )}
      </>,
    );

    await expect.element(screen.getByText("Commit 2")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Signature: Verified" }))
      .toBeVisible();
    expect(
      screen.getByRole("button", { name: /^Signature: / }).elements(),
    ).toHaveLength(1);
  });
});
