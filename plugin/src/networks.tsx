// SPDX-License-Identifier: AGPL-3.0-only
import * as React from "react";
import { officeAPI } from "./assistant";
import type { Plan } from "./infrastructure";
import { FleetLinks } from "./fleet-links";

type Found = {
  Instance: string;
  Endpoint: string;
  Subnet: string;
  Collector: string;
  Status: string;
  Linked: boolean;
};
type Run = { Items: Found[] | null; At: number; Problem: string };
export const consoleStyle = `
.kw .customer-picker{display:grid;gap:5px;padding:6px 12px 12px;color:#9aaec2;font-size:12px}
.kw .customer-picker select,.kw .ns select,.kw .ns input{min-width:0;background:#112334;color:#e8f4ff;border:1px solid #345068;border-radius:8px;padding:9px;font-size:14px;width:auto;max-width:100%}
.kw .customer-picker select{width:100%}
.kw .ns{display:grid;gap:16px;align-content:start}.kw .ns .line,.kw .ns form{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
.kw .ns .line{justify-content:space-between;padding:13px 0;border-bottom:1px solid #263950}
.kw .ns .line:last-child{border:0}.kw .ns small{color:#a6bdd0}.kw .ns h3{margin:0 0 12px}
.kw .ns button{background:#162b40;border:1px solid #35516a;border-radius:7px;color:#dcf2ff;padding:8px 12px}
.kw .ns button.accent{background:#66e5ca;color:#082121;font-weight:600}
.kw .ns .kwcard{overflow-wrap:anywhere}
.kw .ns [role=alert]{color:#ffbe82}.kw .ns summary{cursor:pointer;color:#82dfca;padding:8px 0}
`;
export async function request<T>(path: string, body?: object): Promise<T> {
  const r = await fetch(officeAPI + path, {
    cache: "no-store",
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok)
    throw Error(
      r.status === 409
        ? "Configuration changed. Reload before saving."
        : r.status === 400
          ? "Check the private IPv4 network address, prefix and overlapping ranges."
          : "Service unavailable or access denied.",
    );
  return r.json();
}
export function Networks({
  plan,
  customer,
  update,
  go,
  discovery,
}: {
  plan: Plan;
  customer: string;
  update: (p: Plan) => void;
  go: (s: string) => void;
  discovery: boolean;
}) {
  const c = plan.Customers.find((x) => x.Name === customer)!;
  const ranges = c.Networks || [];
  const [busy, wait] = React.useState(false),
    [message, warn] = React.useState(""),
    [run, show] = React.useState<Run>();
  const [options, set] = React.useState<string[]>([]);
  const [edit, change] = React.useState(-1);
  const seq = React.useRef(0);
  async function refresh(manual: boolean) {
    const id = ++seq.current;
    if (manual) {
      wait(true);
      warn("");
    }
    try {
      const value = await request<Run>("discovery", {
        Customer: c.Name,
        Revision: plan.Revision,
        Run: manual,
      });
      if (id === seq.current) {
        show(value);
        warn("");
      }
    } catch (e) {
      if (id === seq.current) {
        show(undefined);
        warn((e as Error).message);
      }
    } finally {
      if (manual) wait(false);
    }
  }
  React.useEffect(() => {
    void request<{ Org: number; Name: string; State: string }[]>("collectors")
      .then((v) =>
        set(
          v
            .filter((x) => x.Org === c.GrafanaOrg && x.State !== "Revoked")
            .map((x) => x.Name),
        ),
      )
      .catch(() => set([]));
    void refresh(false);
    const id = setInterval(() => {
      if (!busy && !document.hidden) void refresh(false);
    }, 30000);
    return () => {
      seq.current++;
      clearInterval(id);
    };
  }, [plan.Revision, customer]);
  async function save(networks: typeof ranges, interval = c.Interval || 0) {
    wait(true);
    warn("");
    try {
      const copy = structuredClone(plan),
        item = copy.Customers.find((x) => x.Name === c.Name)!;
      item.Networks = networks;
      item.Interval = networks.length ? interval : 0;
      update(await request<Plan>("planning", copy));
      change(-1);
    } catch (e) {
      warn((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const current = ranges[edit];
  return (
    <div className="kwbody ns">
      <div className="kwcard">
        <div className="line">
          <div>
            <strong>{c.Name}</strong>
            <br />
            <small>
              {ranges.length} private{" "}
              {ranges.length === 1 ? "network" : "networks"} · {options.length}{" "}
              registered {options.length === 1 ? "collector" : "collectors"}
            </small>
          </div>
          <button onClick={() => go(discovery ? "networks" : "discovery")}>
            {discovery ? "Manage networks" : "Open discovery"}
          </button>
        </div>
        {!discovery || !ranges.length ? (
          <>
            <h3>{current ? "Edit subnet" : "Add subnet"}</h3>
            <form
              key={edit}
              onSubmit={(e) => {
                e.preventDefault();
                const fields = new FormData(e.currentTarget),
                  next = ranges.slice();
                next[edit < 0 ? next.length : edit] = {
                  CIDR: String(fields.get("cidr")).trim(),
                  Collector: String(fields.get("collector")),
                };
                void save(next);
              }}
            >
              <input
                name="cidr"
                aria-label="Private IPv4 subnet"
                placeholder="192.168.1.0/24"
                required
                defaultValue={current?.CIDR}
              />
              <select
                name="collector"
                aria-label="Collector"
                defaultValue={current?.Collector || ""}
              >
                <option value="">All customer sources</option>
                {[
                  ...new Set([
                    ...options,
                    ...(current?.Collector ? [current.Collector] : []),
                  ]),
                ].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
              <button className="accent" disabled={busy}>
                {current ? "Save subnet" : "Add subnet"}
              </button>
              {current && (
                <button type="button" onClick={() => change(-1)}>
                  Cancel
                </button>
              )}
            </form>
            <small>
              Use a private IPv4 network in CIDR notation. Overlapping ranges
              are allowed across different customers or distinct collectors.
              Removing a network keeps existing monitoring links.
            </small>
          </>
        ) : null}
        {ranges.map((n, i) => (
          <div key={n.Collector + n.CIDR} className="line">
            <strong>{n.CIDR}</strong>
            <small>{n.Collector || "All customer sources"}</small>
            {!discovery && (
              <span>
                <button disabled={busy} onClick={() => change(i)}>
                  Edit
                </button>{" "}
                <button
                  disabled={busy}
                  onClick={() =>
                    void save(ranges.filter((_, idx) => idx !== i))
                  }
                >
                  Remove
                </button>
              </span>
            )}
          </div>
        ))}
      </div>
      {message && <div role="alert">{message}</div>}
      {discovery && (
        <>
          <div className="kwcard">
            <h3>Discover observed services</h3>
            <p>
              Match authorized Collector endpoints and linked IPv4 services
              against these networks. Read the latest 90 seconds of
              VictoriaMetrics data. No address scanning or sign-in attempts.
            </p>
            <div className="line">
              <label>
                Schedule{" "}
                <select
                  aria-label="Discovery schedule"
                  disabled={busy || !ranges.length}
                  value={c.Interval || 0}
                  onChange={(e) => void save(ranges, Number(e.target.value))}
                >
                  <option value="0">Manual only</option>
                  <option value="15">Every 15 minutes</option>
                  <option value="60">Hourly</option>
                  <option value="360">Every 6 hours</option>
                </select>
              </label>
              <button
                disabled={busy || !ranges.length}
                className="accent"
                onClick={() => void refresh(true)}
              >
                {busy ? "Working…" : "Run discovery"}
              </button>
            </div>
            <small>
              {run?.At
                ? "Last run · " +
                  new Date(run.At * 1000).toLocaleString("en-GB")
                : "No run for this configuration"}
            </small>
            {!c.GrafanaOrg && (
              <p>
                For remote sites, assign a Grafana organization in
                Infrastructure and register its Collector.
              </p>
            )}
          </div>
          {run?.At ? (
            <div className="kwcard">
              <h3>Discovered assets · {run.Items?.length || 0} endpoints</h3>
              {run.Problem && <p role="alert">{run.Problem}</p>}
              {!run.Items?.length && !run.Problem && (
                <p>
                  No authorized IPv4 endpoints match this network. Check the
                  customer, Collector and allowed targets.
                </p>
              )}
              {run.Items?.map((x) => (
                <div key={x.Instance}>
                  <div className="line">
                    <div>
                      <strong>{x.Endpoint}</strong>
                      <br />
                      <small>
                        {x.Collector || "Linked service"} · {x.Subnet}
                      </small>
                    </div>
                    <span className={x.Status === "Up" ? "kwok" : "kwwarn"}>
                      {x.Status}
                    </span>
                    <strong>{x.Linked ? "Assigned" : "Needs review"}</strong>
                  </div>
                  {x.Collector && c.GrafanaOrg ? (
                    <FleetLinks
                      plan={plan}
                      name={x.Collector}
                      org={c.GrafanaOrg}
                      targets={[x.Endpoint]}
                      refresh={async () =>
                        update(await request<Plan>("planning"))
                      }
                    />
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
