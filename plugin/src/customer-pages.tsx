// SPDX-License-Identifier: AGPL-3.0-only
import * as React from "react";
import { Plan, Focus, tree } from "./infrastructure";
import { Snapshot } from "./evidence";
import { request } from "./networks";

export function Customers({
  plan,
  change,
}: {
  plan: Plan;
  change: (plan: Plan, name: string) => void;
}) {
  const [error, warn] = React.useState(""),
    [busy, wait] = React.useState(false);
  return (
    <div className="kwbody ns">
      <div className="kwcard">
        <h3>Customers</h3>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const name = String(
              new FormData(e.currentTarget).get("name"),
            ).trim();
            wait(true);
            warn("");
            try {
              const p = structuredClone(plan);
              p.Customers.push({ Name: name, Datacenters: [] });
              change(await request<Plan>("planning", p), name);
            } catch {
              warn("Use a unique customer name or reload if the plan changed.");
            } finally {
              wait(false);
            }
          }}
        >
          <input
            required
            maxLength={100}
            name="name"
            placeholder="Customer name"
            aria-label="Customer name"
          />
          <button className="accent" disabled={busy}>
            Add customer
          </button>
        </form>
        {error && <p role="alert">{error}</p>}
        {tree(plan).map((n, i) => (
          <div className="line" key={n.label}>
            <div>
              <strong>{n.label}</strong>
              <br />
              <small>
                {n.children.length} datacenters · {n.focus.targets.length}{" "}
                targets · {plan.Customers[i].Networks?.length || 0} networks
              </small>
            </div>
            <button onClick={() => change(plan, n.label)}>Open customer</button>
          </div>
        ))}
      </div>
    </div>
  );
}
export function CustomerPage({
  focus,
  plan,
  tab,
  data,
  go,
  select,
}: {
  plan: Plan;
  tab: string;
  data?: Snapshot;
  focus?: Focus;
  go: (v: string) => void;
  select: (v: Focus) => void;
}) {
  const c = plan.Customers[0],
    root = tree(plan)[0];
  const view = (t: string) => go(t);
  const state = (id: string) => {
    if (focus && !focus.targets.includes(id)) return "Outside selected scope";
    const sample = data?.up?.find((r) => r.name === id);
    return sample ? (sample.value === 1 ? "Up" : "Down") : "No current sample";
  };
  if (tab === "office" || tab === "topology") {
    return (
      <section className="kwbody ns">
        <div className="kwcard">
          <div className="line">
            <h3>{c.Name} · Service map</h3>
            <button onClick={() => select(root.focus)}>Show all targets</button>
          </div>
          <small>
            Configured links from rack to service. Select a target to inspect
            its logs. These paths do not imply observed network traffic.
          </small>
          {!root.children.length && (
            <p>
              No datacenters yet.{" "}
              <button onClick={() => view("planning")}>
                Open Infrastructure
              </button>
            </p>
          )}
        </div>
        {c.Datacenters.map((dc) => (
          <section key={dc.Name} className="kwcard">
            <h3>{dc.Name}</h3>
            {!dc.Racks.length && <p>No racks assigned</p>}
            {dc.Racks.map((r) => (
              <div key={r.Name}>
                <h4>
                  {r.Name} · {r.Height}U
                </h4>
                {!r.Devices.length && <p>No devices assigned</p>}
                {r.Devices.map((d) => (
                  <div key={d.Name} className="line">
                    <strong>{d.Name}</strong>
                    <div>
                      {!d.Bindings?.length
                        ? "No linked targets"
                        : d.Bindings.map((b) => {
                            const health = state(b.Instance);
                            const path = [
                              c.Name,
                              dc.Name,
                              r.Name,
                              d.Name,
                              b.Service,
                              b.Instance,
                            ]
                              .filter(Boolean)
                              .join(" / ");
                            return (
                              <button
                                style={{
                                  height: "auto",
                                  whiteSpace: "normal",
                                  overflowWrap: "anywhere",
                                  textAlign: "left",
                                  padding: 10,
                                  margin: 4,
                                  borderLeft:
                                    "3px solid " +
                                    (health === "Up"
                                      ? "#50dac2"
                                      : health === "Down"
                                        ? "#fc7777"
                                        : "#8295ad"),
                                }}
                                key={b.Instance}
                                onClick={() => {
                                  select({
                                    ...root.focus,
                                    path,
                                    level: "Target",
                                    targets: [b.Instance],
                                  });
                                  view("monitor-logs");
                                }}
                              >
                                {b.Service || "Device"} → {b.Instance} ·{" "}
                                {health} ↗
                              </button>
                            );
                          })}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </section>
        ))}
      </section>
    );
  }
  if (tab === "msp") {
    const inventory = c.Datacenters.flatMap((dc) =>
      dc.Racks.flatMap((r) =>
        r.Devices.map((d) => ({ path: dc.Name + " / " + r.Name, device: d })),
      ),
    );
    return (
      <div className="kwbody ns">
        <div className="kwcard">
          <h3>Inventory · {c.Name}</h3>
          <small>Infrastructure assignments · {inventory.length} devices</small>
          {!inventory.length && (
            <p>
              No devices assigned. Add a datacenter and rack in Infrastructure.
            </p>
          )}
          {inventory.map(({ path, device: d }) => (
            <div key={path + d.Name} className="line">
              <div>
                <small>{path}</small>
                <br />
                <strong>{d.Name}</strong> · {d.Kind} · {d.Model}
                <br />
                {d.Services}
              </div>
              <div>
                {d.Bindings?.length
                  ? d.Bindings.map((x) => (
                      <p key={x.Instance}>
                        {x.Service || "Device"} → {x.Instance} ·{" "}
                        {state(x.Instance)}
                      </p>
                    ))
                  : "Unlinked"}
              </div>
            </div>
          ))}
          <button onClick={() => view("planning")}>Open Infrastructure</button>
        </div>
      </div>
    );
  }
  const alerts = tab === "ai-live" || tab === "monitor-alerts";
  const metrics = tab === "monitor-metrics";
  const sources = alerts
    ? (["alerts"] as const)
    : metrics
      ? (["up", "cpu", "memory"] as const)
      : (["logs", "errors", "events", "appErrors"] as const);
  const labels = {
    up: "Service availability",
    cpu: "Collector CPU busy (%)",
    memory: "Available memory (MiB)",
    logs: "Check log entries",
    errors: "Matching errors",
    events: "Application events",
    appErrors: "Application errors",
    alerts: "Firing metric series",
  };
  return (
    <div className="kwbody ns">
      {alerts && (
        <div className="kwcard">
          <h3>Alarm coverage</h3>
          <p>
            Only firing ALERTS series for linked instances are shown.
            Grafana-managed rules may be absent. Operators can manage thresholds
            and anomaly detection under Alert rules.
          </p>
        </div>
      )}
      {!root.focus.targets.length && <p>No linked targets for {c.Name}.</p>}
      {sources.map((k) => (
        <div key={k} className="kwcard">
          <h3>{labels[k]}</h3>
          {!data?.[k]?.length && (
            <small>
              {!data
                ? "Awaiting evidence"
                : data?.[k] === null
                  ? "Source unavailable"
                  : "No matching samples"}
            </small>
          )}
          {data?.[k]?.map((r, i) => (
            <div key={i} className="line">
              <span>{r.name}</span>
              <strong>
                {k === "up" ? state(r.name) : Number(r.value.toFixed(2))}
              </strong>
            </div>
          ))}
        </div>
      ))}
      <button
        onClick={() => {
          view("chat");
        }}
      >
        Ask about {focus?.path || c.Name}
      </button>
    </div>
  );
}
