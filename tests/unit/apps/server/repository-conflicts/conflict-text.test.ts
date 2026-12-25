import { expect, it } from "vite-plus/test";
import {
  conflictExcerpts,
  conflictRegions,
  conflictText,
} from "#server/features/repository-conflicts/git/conflict-text.ts";

const block = (name: string) => [
  `<<<<<<< ${name} current`,
  "mine",
  `||||||| ${name} base`,
  "base",
  "=======",
  "theirs",
  `>>>>>>> ${name} incoming`,
];

const numbered = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => `line ${from + index}`);

it("finds only complete marker blocks of the configured size", () => {
  const text = [
    "<<<<<<< not a marker at size nine",
    "<<<<<<<<< current",
    "mine\r",
    "||||||||| base",
    "base",
    "=========",
    "theirs",
    ">>>>>>>>> incoming",
    "<<<<<<<<< unfinished",
    "",
  ].join("\n");

  expect(conflictText(Buffer.from(text), 9).blocks).toEqual([
    { start: 1, end: 7 },
  ]);
  expect(conflictText(Buffer.from(text), 7).blocks).toEqual([]);
});

it("sends each block with three lines around it, joins blocks whose context touches and goes on to a near end of the file", () => {
  const lines = [
    ...numbered(1, 5),
    ...block("a"),
    ...numbered(13, 6),
    ...block("b"),
    ...numbered(26, 7),
    ...block("c"),
    "last",
  ];

  const excerpts = conflictExcerpts(
    conflictText(Buffer.from(`${lines.join("\n")}\n`), 7),
  );

  expect(excerpts).toEqual([
    {
      line: 1,
      text: `${[...numbered(1, 5), ...block("a"), ...numbered(13, 6), ...block("b"), ...numbered(26, 3)].join("\n")}\n`,
    },
    {
      line: 30,
      text: `${[...numbered(30, 3), ...block("c"), "last"].join("\n")}\n`,
    },
  ]);
});

it("counts the same blocks when the file arrives in chunks that split lines and markers", async () => {
  const content = Buffer.from(
    `${["ä", ...block("a"), "<<<<<<<", "x", "=======", "y", ">>>>>>>"].join("\r\n")}`,
  );
  async function* chunks(size: number, bytes = content) {
    for (let at = 0; at < bytes.length; at += size)
      yield bytes.subarray(at, at + size);
  }

  const counts = await Promise.all(
    [1, 3, 7, 64].map((size) => conflictRegions(chunks(size), 7)),
  );

  expect(conflictText(content, 7).blocks).toHaveLength(2);
  expect(counts).toEqual([2, 2, 2, 2]);
  await expect(
    conflictRegions(chunks(1, Buffer.from([0x61, 0x00])), 7),
  ).resolves.toBeNull();
  await expect(
    conflictRegions(chunks(1, Buffer.from([0x61, 0xc3])), 7),
  ).resolves.toBeNull();
});
