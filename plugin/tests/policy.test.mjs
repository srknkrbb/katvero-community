import { test } from "node:test";
import assert from "node:assert/strict";
import {
  policySignals,
  queryFor,
  grafanaRule,
  initialPolicy,
  recommend,
} from "../src/policy.ts";
test("collector scope and matching", () => {
  assert.throws(() => policySignals("kvc:3:a:192.168.1.10:80", 4));
  assert.throws(() => policySignals('x"}', 0));
  const s = policySignals("kvc:3:a:192.168.1.10:80", 3);
  for (const x of [...Object.values(s.values), s.logs])
    assert.match(x, /katvero_org="3"/);
  assert.match(s.values.cpu, /kvc:3:a:system/);
  assert.equal(recommend("VM", "PostgreSQL"), "database");
  assert.equal(recommend("VM", "Nginx"), "web");
});
test("paused scoped rules and baseline warm-up", () => {
  const v = policySignals("logs:3100", 0).values.up;
  assert.match(queryFor(v, "anomaly"), /offset 2m/);
  assert.match(queryFor(v, "anomaly"), />= 30/);
  const r = grafanaRule("a".repeat(64), "logs:3100", initialPolicy, v, "f");
  assert.equal(r.isPaused, true);
  assert.equal(r.data[1].model.conditions[0].evaluator.type, "lt");
  assert.ok(r.uid.length <= 40);
});
