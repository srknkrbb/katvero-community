import { test } from "node:test";
import assert from "node:assert/strict";
import { tree, flatten } from "../src/infrastructure.ts";
import { queries, collect } from "../src/evidence.ts";
test("scope follows the hierarchy without siblings", () => {
  const dc = (name) => ({
    Name: name,
    Racks: [
      {
        Name: "R",
        Devices: [
          {
            Name: "H",
            Kind: "Server",
            Services: "",
            Bindings: [{ Instance: name + ":1", Service: "" }],
          },
          {
            Name: "V",
            Kind: "VM",
            Parent: "H",
            Services: "DB, Web",
            Bindings: [{ Service: "DB", Instance: name + ":2" }],
          },
        ],
      },
    ],
  });
  const scopes = flatten(
    tree({
      Revision: 7,
      Customers: [
        { Name: "A", Datacenters: [dc("east"), dc("west")] },
        { Name: "B", Datacenters: [dc("b")] },
      ],
    }),
  );
  assert.deepEqual(scopes[0].targets, ["east:1", "east:2", "west:1", "west:2"]);
  for (const i of [1, 2, 3])
    assert.deepEqual(scopes[i].targets, ["east:1", "east:2"]);
  assert.deepEqual(scopes[4].targets, ["east:2"]);
  assert.equal(scopes[5].path, "A / east / R / H / V / DB");
  assert.deepEqual(scopes[5].targets, ["east:2"]);
  assert.deepEqual(scopes[6].targets, []);
});
test("all queries constrain instance, reject empty scopes and escape regex", () => {
  for (const q of Object.values(queries(15, ["logs:3100"])))
    assert.ok(q.includes('instance="logs:3100"'));
  assert.throws(() => queries(15, []));
  assert.throws(() => queries(15, ['a".*']));
  assert.ok(queries(15, ["a.b", "x"]).up.includes(JSON.stringify("a\\.b|x")));
});
test("discard out of scope results even if proxy ignores selector", async (t) => {
  t.mock.method(globalThis, "fetch", async () => ({
    ok: true,
    json: async () => ({
      status: "success",
      data: {
        resultType: "vector",
        result: ["inside", "outside"].map((instance) => ({
          metric: { instance },
          value: [1, "1"],
        })),
      },
    }),
  }));
  const s = await collect(15, ["inside"]);
  for (const k of Object.keys(queries(15))) {
    assert.equal(s[k].length, 1);
    assert.ok(s[k][0].name.endsWith("inside"));
  }
});
