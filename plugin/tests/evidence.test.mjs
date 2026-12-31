import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, initial, explain } from "../src/evidence.ts";
const targets = ["logs:3100", "metrics:8428"];
test("target follow-up keeps time range and intent", () => {
  const first = parse("Any errors in the last hour?", initial, targets);
  const next = parse("What about logs:3100?", first, targets);
  assert.deepEqual(next, {
    intent: "errors",
    minutes: 60,
    target: "logs:3100",
  });
  assert.equal(parse("all targets", next, targets).target, "");
  assert.equal(
    parse("Which targets went down?", initial, targets).intent,
    "metrics",
  );
});
test("unsupported requests and missing sources", () => {
  for (const q of [
    "Restart the server",
    "errors for 7 days",
    "logs for 2 hours",
    "logs on unknown:123",
  ])
    assert.equal(parse(q, initial, targets).intent, "help");
  const empty = {
    up: null,
    alerts: null,
    errors: null,
    logs: null,
    failures: null,
  };
  assert.match(explain(empty, initial)[0], /unavailable/);
  assert.doesNotMatch(
    explain(empty, initial)[0],
    /No matching error|No firing alert/,
  );
});
test("matching errors and failed scrapes are limited to the selected instance", () => {
  const a = { name: "logs:3100", value: 0, at: 1 },
    b = { name: "metrics:8428", value: 1, at: 1 };
  const signals = {
    up: [a, b],
    failures: [a, b],
    alerts: [],
    logs: [{ ...a, value: 12 }, b],
    errors: [{ ...a, value: 3 }],
  };
  assert.match(explain(signals, initial)[0], /Both signals/);
  assert.doesNotMatch(
    explain(signals, { ...initial, target: b.name })[0],
    /Both signals|logs:3100/,
  );
  assert.equal(parse("errors on logs:31001", initial, targets).intent, "help");
});
test("same endpoint resolves only within a unique collector scope", () => {
  const a = "kvc:3:local:192.168.1.10:8080",
    b = "kvc:5:local:192.168.1.10:8080";
  const q = "Check logs for 192.168.1.10:8080";
  assert.equal(parse(q, initial, [a]).target, a);
  assert.equal(parse(q, initial, [b]).target, b);
  assert.equal(parse(q, initial, [a, b]).intent, "help");
});
test("collector resource questions require an edge context", () => {
  const id = "kvc:3:branch:192.168.1.10:8080";
  assert.equal(
    parse("Collector CPU and memory?", initial, [id]).intent,
    "metrics",
  );
  assert.equal(parse("CPU?", initial, targets).intent, "help");
  assert.equal(
    parse("Restart the CPU collector", initial, [id]).intent,
    "help",
  );
});

import { compareWindows } from "../src/evidence.ts";
test("comparisons use adjacent windows, isolate target and preserve gaps", () => {
  const row = (name, value) => ({ name, value });
  const previous = {
    time: 900000,
    minutes: 15,
    logs: [row("a", 4), row("b", 300)],
    errors: [],
    failures: null,
  };
  const sample = {
    ...previous,
    time: 1800000,
    previous,
    errors: [row("a", 2)],
    failures: [row("a", 0)],
  };
  assert.equal(compareWindows(sample, "a")[1].delta, 2);
  assert.equal(compareWindows(sample, "a")[2].delta, null);
  assert.equal(compareWindows(sample, "a")[0].before, 4);
  assert.equal(compareWindows(sample, "missing")[1].delta, null);
  assert.deepEqual(compareWindows({ ...sample, time: 1800001 }, "a"), []);
});
