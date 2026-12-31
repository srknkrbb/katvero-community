import * as React from "react";
import { tree, Plan, Focus } from "./infrastructure";
import { Tree } from "./tree";
import { Scope, Snapshot } from "./evidence";
import { officeAPI } from "./assistant";
export async function customerEvidence(
  focus: Focus | undefined,
  minutes: Scope,
  compare = false,
): Promise<Snapshot> {
  if (!focus?.targets.length) throw Error("Missing customer scope");
  const r = await fetch(officeAPI + "evidence", {
    method: "POST",
    mode: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      Revision: focus.revision,
      Instances: focus.targets,
      Minutes: minutes,
      Compare: compare,
    }),
    signal: AbortSignal.timeout(compare ? 19000 : 12000),
  });
  if (!r.ok) throw Error("Evidence unavailable");
  return r.json();
}
export function CustomerView({
  plan,
  focus,
  select,
  ask,
}: {
  plan: Plan;
  focus?: Focus;
  select: (v: Focus) => void;
  ask: () => void;
}) {
  const nodes = tree(plan);
  const current = focus || nodes[0].focus;
  const dc = plan.Customers[0].Datacenters[current.si],
    rack = dc?.Racks[current.ri],
    d = rack?.Devices[current.di];
  return (
    <div className="kwbody kplan">
      <div className="infLayout">
        <aside className="infTree">
          <h3>Explorer</h3>
          <small>Read-only · linked targets</small>
          <Tree nodes={nodes} current={current} select={select} />
        </aside>
        <section>
          <div className="infScope">
            <b>{current.path}</b>
            <button onClick={ask}>Ask about scope</button>
          </div>
          <h3>{current.level}</h3>
          {rack && (
            <p>
              {rack.Name} · {rack.Height}U
            </p>
          )}
          {d && (
            <p>
              {d.Kind} · {d.Model} · {current.service || d.Services}
            </p>
          )}
          <p>{current.targets.length} linked targets</p>
          {current.targets.map((v) => (
            <div className="infScope" key={v}>
              {v.startsWith("kvc:") ? (
                <>
                  <b>{v.split(":").slice(3).join(":")}</b>
                  <span>Collector · {v.split(":")[2]}</span>
                </>
              ) : (
                v
              )}
            </div>
          ))}
          {!current.targets.length && (
            <p>No linked targets for this selection.</p>
          )}
        </section>
      </div>
    </div>
  );
}
