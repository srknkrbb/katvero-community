import { test } from "node:test";
import assert from "node:assert/strict";
import { matchPanel } from "../src/panelMatch.ts";
test("only a single approved exact panel matches", () => {
  const p = {
    Vendor: "Example",
    Model: "S1",
    Units: 2,
    Kind: "Server",
    Revision: "B",
    Side: "Front",
    Approved: true,
  };
  const d = {
    Model: "example   s1",
    Kind: "Server",
    Size: 2,
    HardwareRevision: "b",
  };
  assert.equal(matchPanel([p], d, false), p);
  assert.equal(matchPanel([p], d, true), undefined);
  assert.equal(matchPanel([p, p], d, false), undefined);
  for (const change of [
    { Approved: false },
    { Units: 1 },
    { Revision: "A" },
    { Kind: "Storage" },
    { Model: "S10" },
  ])
    assert.equal(matchPanel([{ ...p, ...change }], d, false), undefined);
  assert.equal(
    matchPanel([p], { ...d, HardwareRevision: "" }, false),
    undefined,
  );
});
