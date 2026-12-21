import { once } from "node:events";
import { connect } from "node:net";
import { describe, expect, it } from "vite-plus/test";
import WebSocket from "ws";
import {
  environmentLivePath,
  environmentMaxMessageBytes,
  environmentProtocol,
  environmentSubprotocol,
  unauthorizedCloseCode,
} from "#contracts/environment-connection/environment-rpc.contract.ts";
import { helloOverSocket, openTestServer } from "#tests-support/server.ts";

describe("Environment socket", () => {
  it("closes a socket that arrives with an unpaired credential before serving it", async () => {
    const { origin } = await openTestServer();

    await expect(
      helloOverSocket(origin, { credential: "rebase.v1.unpaired" }),
    ).resolves.toEqual({
      _tag: "Closed",
      code: unauthorizedCloseCode,
      reason: "InvalidGrant",
    });
  });

  it("keeps serving when a rejected socket sends an oversized frame", async () => {
    const { origin, owner } = await openTestServer();
    const { host, hostname, port } = new URL(origin);
    const oversizedFrame = Buffer.alloc(14);
    oversizedFrame.set([0x82, 0xff]);
    oversizedFrame.writeBigUInt64BE(BigInt(environmentMaxMessageBytes + 1), 2);
    const socket = connect(Number(port), hostname);
    const closed = once(socket, "close");
    socket.resume();
    socket.write(
      Buffer.concat([
        Buffer.from(
          [
            `GET ${environmentLivePath} HTTP/1.1`,
            `Host: ${host}`,
            "Connection: Upgrade",
            "Upgrade: websocket",
            "Sec-WebSocket-Version: 13",
            `Sec-WebSocket-Key: ${Buffer.alloc(16).toString("base64")}`,
            `Sec-WebSocket-Protocol: ${environmentSubprotocol}`,
            "\r\n",
          ].join("\r\n"),
        ),
        oversizedFrame,
      ]),
    );
    await closed;

    await expect(
      helloOverSocket(origin, { credential: owner.value }),
    ).resolves.toMatchObject({ _tag: "Answered" });
  });

  it("answers a client that speaks another protocol with the server protocol", async () => {
    const { origin, owner } = await openTestServer();

    await expect(
      helloOverSocket(origin, {
        credential: owner.value,
        protocol: environmentProtocol + 1,
      }),
    ).resolves.toEqual({
      _tag: "Rejected",
      failure: {
        _tag: "ProtocolMismatch",
        serverProtocol: environmentProtocol,
      },
    });
  });

  it("drops a socket that breaks the WebSocket protocol and keeps serving others", async () => {
    const { origin, owner } = await openTestServer();
    const socket = new WebSocket(
      `${origin.replace("http://", "ws://")}${environmentLivePath}`,
      [environmentSubprotocol, owner.value],
    );
    await once(socket, "open");
    const closed = once(socket, "close");
    (
      socket as unknown as { _socket: { write: (bytes: Buffer) => void } }
    )._socket.write(Buffer.from([0x81, 0x01, 0x61]));
    await closed;

    await expect(
      helloOverSocket(origin, { credential: owner.value }),
    ).resolves.toMatchObject({ _tag: "Answered" });
  });
});
