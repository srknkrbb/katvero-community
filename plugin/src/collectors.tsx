// SPDX-License-Identifier: AGPL-3.0-only
import * as React from "react";
import { officeAPI } from "./assistant";

import { FleetLinks } from "./fleet-links";
import type { Plan } from "./infrastructure";
type Customer = { Name: string; GrafanaOrg?: number };
type Entry = {
  Org: number;
  Name: string;
  State: string;
  Expires: number;
  Managed: boolean;
  Targets: string[];
  Health?: {
    CPU?: number | null;
    Seen: number;
    Sampled: number;
    Pending: number;
    Dropped: number;
    Skipped: number;
    Events: number;
    Source: string;
    Legacy: boolean;
    System?: Record<string, number>;
  };
};
const stamp = (v?: number) =>
  v ? new Date(v * 1000).toLocaleString("en-GB") : "—";
const css = `
.kvcollect{display:grid;gap:18px}.kvcollect .kvrow{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.kvcollect .kvgrid{display:grid;gap:15px;grid-template-columns:repeat(auto-fit,minmax(min(100%,215px),1fr))}
.kvcollect .kvgrid label,.kvcollect .kvgrid div{display:grid;gap:6px;align-content:start}
.kvcollect small{color:#a7bac9;font-size:12px}.kvcollect .kvgrid input,.kvcollect select{background:#101d2b;color:#ebf5ff;padding:10px;border:1px solid #39536a;border-radius:7px;width:100%;min-width:0}
.kvcollect button{padding:8px 13px;border:1px solid #456078;border-radius:8px;background:#142636;color:#daedfb}
.kvcollect button.accent{background:#59dec0;color:#08221f;border-color:transparent;font-weight:600}.kvcollect button:disabled{opacity:.5}
.kvcollect .kwcard{display:grid;gap:16px;overflow-wrap:anywhere}.kvcollect [role=alert]{color:#ffc082}
`;
export function Collectors({ customer }: { customer?: string }) {
  const [list, set] = React.useState<Entry[]>([]),
    [customers, load] = React.useState<Customer[]>([]);
  const [issue, warn] = React.useState(""),
    [busy, wait] = React.useState(false),
    [form, show] = React.useState(false),
    [confirm, ask] = React.useState("");
  const [plan, remember] = React.useState<Plan>();
  const [automatic, mode] = React.useState(true);
  const [notice, report] = React.useState("");
  const [online, connect] = React.useState(false);
  const seq = React.useRef(0);
  const refresh = React.useCallback(async () => {
    const version = ++seq.current;
    try {
      const [res, plan] = await Promise.all(
        ["collectors", "planning"].map((path) =>
          fetch(officeAPI + path, { cache: "no-store" }),
        ),
      );
      if (!res.ok || !plan.ok) throw Error();
      const items = await res.json(),
        accounts = await plan.json();
      if (seq.current === version) {
        set(
          items.filter(
            (v: Entry) =>
              !customer ||
              accounts.Customers.some(
                (c: Customer) => c.Name === customer && c.GrafanaOrg === v.Org,
              ),
          ),
        );
        remember(accounts);
        load(
          accounts.Customers.filter(
            (c: Customer) => c.GrafanaOrg && (!customer || c.Name === customer),
          ),
        );
        connect(true);
      }
    } catch {
      if (seq.current === version) {
        connect(false);
        set([]);
      }
    }
  }, []);
  React.useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 10000);
    return () => {
      clearInterval(timer);
      seq.current++;
    };
  }, [refresh]);
  async function save(body: object) {
    warn("");
    wait(true);
    try {
      const r = await fetch(officeAPI + "collectors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        warn(
          r.status === 409
            ? "Check the customer mapping, reserved name or duplicate certificate."
            : "Check the issuer service, private IPv4 endpoints or certificate fingerprint.",
        );
        return;
      }
      const issued = await r.json();
      if (issued.code) {
        const url = URL.createObjectURL(
          new Blob([issued.code], { type: "application/octet-stream" }),
        );
        const a = document.createElement("a");
        a.href = url;
        a.download = "enrollment.code";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        report(
          "Single-use enrollment.code requested. Transfer privately within 10 minutes and remove both copies after enrollment. Issue again to invalidate a pending code.",
        );
      }
      show(false);
      ask("");
      await refresh();
    } catch {
      warn("Could not confirm the change. Refresh before retrying.");
    } finally {
      wait(false);
    }
  }
  return (
    <div className="kvcollect">
      <style>{css}</style>
      <div className="kvrow">
        <div>
          <strong>Collector fleet</strong>
          <br />
          <small>
            Outbound mTLS · Refreshes every 10 seconds · Offline after 90
            seconds
          </small>
        </div>
        <button
          className="accent"
          disabled={!online || !customers.length || busy}
          onClick={() => {
            show(!form);
            warn("");
            ask("");
          }}
        >
          {form ? "Cancel" : "Register collector"}
        </button>
      </div>
      {!online ? (
        <p role="status">
          Registry unavailable. Check the intake deployment and administrator
          access.
        </p>
      ) : !customers.length ? (
        <p>
          Assign a customer to a Grafana organization in Infrastructure first.
        </p>
      ) : null}
      {form && (
        <form
          className="kwcard"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void save({
              org: Number(f.get("org")),
              collector: f.get("name"),
              sha256: automatic ? "" : f.get("pin"),
              invite: automatic,
              targets: String(f.get("targets"))
                .trim()
                .split(/[,\s]+/),
            });
          }}
        >
          <div className="kvgrid">
            <label>
              Customer
              <select
                required
                name="org"
                defaultValue={customer ? customers[0]?.GrafanaOrg : ""}
              >
                <option value="" disabled>
                  Select customer
                </option>
                {customers.map((c) => (
                  <option key={c.GrafanaOrg} value={c.GrafanaOrg}>
                    {c.Name} · Org {c.GrafanaOrg}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Collector ID
              <input
                required
                name="name"
                maxLength={32}
                pattern="[a-z][a-z0-9\-]{0,31}"
                placeholder="branch"
              />
            </label>
            <label>
              Allowed targets
              <input required name="targets" placeholder="192.168.1.10:8080" />
            </label>
          </div>
          <label>
            Authentication
            <select
              aria-label="Authentication"
              value={automatic ? "managed" : "pin"}
              onChange={(e) => mode(e.target.value === "managed")}
            >
              <option value="managed">One-time code · auto-renew</option>
              <option value="pin">Existing client certificate</option>
            </select>
          </label>
          {!automatic && (
            <label className="kvgrid">
              Client certificate SHA-256
              <input
                required
                autoComplete="off"
                name="pin"
                pattern="[0-9a-f]{64}"
                maxLength={64}
                placeholder="Verified lowercase fingerprint"
              />
            </label>
          )}
          <small>
            Verify the public certificate fingerprint independently. Never enter
            a private key. Separate private IPv4 endpoints with commas. Names
            and fingerprints remain reserved after revocation.
          </small>
          <div>
            <button className="accent" disabled={!online || busy}>
              {automatic ? "Issue single-use code" : "Confirm registration"}
            </button>
          </div>
        </form>
      )}
      {notice && <p role="status">{notice}</p>}
      {issue && <p role="alert">{issue}</p>}
      {online && (
        <div className="kvgrid">
          {["Registered", "Online", "Catching up", "Offline"].map((s, i) => (
            <div className="kwcard" key={s}>
              <small>{s}</small>
              <strong style={{ fontSize: 24 }}>
                {
                  list.filter((x) =>
                    i ? x.State === s : x.State !== "Revoked",
                  ).length
                }
              </strong>
            </div>
          ))}
        </div>
      )}
      {list.map((x) => {
        const id = x.Org + "/" + x.Name,
          h = x.Health,
          m = h?.System,
          extended = h && !h.Legacy;
        return (
          <div key={id} className="kwcard">
            <div className="kvrow">
              <div>
                <strong>
                  {customers.find((c) => c.GrafanaOrg === x.Org)?.Name ||
                    "Unmapped"}{" "}
                  / {x.Name}
                </strong>
                <br />
                <small>
                  Org {x.Org} · {x.Targets.join(" · ")}
                </small>
              </div>
              <b
                style={{ color: x.State === "Online" ? "#59dec0" : "#ffc082" }}
              >
                {x.State}
              </b>
            </div>
            <div className="kvgrid">
              {Object.entries({
                Certificate: x.Managed
                  ? "Auto-renew · " + stamp(x.Expires)
                  : x.State.includes("enrollment") ||
                      x.State.includes("expired")
                    ? x.State
                    : "Manual",
                "Last accepted": stamp(h?.Seen),
                Measured: stamp(h?.Sampled),
                "Queue at last report": extended ? h.Pending : "—",
                "Dropped batches": extended ? h.Dropped : "—",
                "Application source": extended ? h.Source : "—",
                "Events accepted": extended ? h.Events : "—",
                "Skipped lines": extended ? h.Skipped : "—",
                "Linux CPU busy": h?.CPU == null ? "—" : h.CPU + "%",
                "Linux memory available": m
                  ? Math.round(m.memory_available_bytes / 1048576) + " MiB"
                  : "—",
              }).map(([label, value]) => (
                <div key={label}>
                  <small>{label}</small>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
            {x.State !== "Revoked" && <ClientSetup entry={x} />}
            {plan && (
              <FleetLinks
                org={x.Org}
                name={x.Name}
                targets={x.Targets}
                plan={plan}
                refresh={refresh}
              />
            )}
            {x.State !== "Revoked" && (
              <div className="kvrow">
                {confirm === id ? (
                  <>
                    <span>Block new submissions from {id} permanently?</span>
                    <button onClick={() => ask("")}>Cancel</button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void save({
                          org: x.Org,
                          collector: x.Name,
                          revoked: true,
                        })
                      }
                    >
                      Confirm revocation
                    </button>
                  </>
                ) : (
                  <button disabled={busy} onClick={() => ask(id)}>
                    Revoke access
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ClientSetup({ entry }: { entry: Entry }) {
  const [central, set] = React.useState("https://intake:9443"),
    [issuer, issue] = React.useState("https://issuer:9444");
  function valid(s: string) {
    try {
      const u = new URL(s);
      return u.protocol === "https:" && u.origin === s && !!u.hostname;
    } catch {
      return false;
    }
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            {
              central,
              ...(entry.Managed ? { issuer } : {}),
              targets: entry.Targets,
              applicationLog: false,
            },
            null,
            2,
          ),
        ],
        { type: "application/json" },
      ),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "config.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <details>
      <summary>Set up collector · {entry.Name}</summary>
      <p>
        1. Use private HTTPS origins matching the certificate names. The
        defaults are lab DNS names.
      </p>
      <div className="kvgrid">
        <label>
          Intake
          <input value={central} onChange={(e) => set(e.target.value)} />
        </label>
        {entry.Managed && (
          <label>
            Issuer
            <input value={issuer} onChange={(e) => issue(e.target.value)} />
          </label>
        )}
      </div>
      <p>
        2. Save this configuration beside ca.pem and{" "}
        {entry.Managed
          ? "the one-time enrollment.code"
          : "cert.pem and key.pem"}{" "}
        in the private client identity folder. No credentials are included in
        the configuration.
      </p>
      <button
        disabled={!valid(central) || (entry.Managed && !valid(issuer))}
        onClick={download}
      >
        Download config.json
      </button>
      <p>
        3. Set KATVERO_COLLECTOR_IDENTITY on the client. Start a dedicated
        project for this identity using the matching offline images.
      </p>
      <code>
        docker compose -p edge-{entry.Org}-{entry.Name.toLowerCase()} -f
        compose.collector.yaml up -d --no-build
      </code>
      <p>
        4. Confirm Online and a fresh sample before linking inventory. Remove
        the spent enrollment code.
      </p>
    </details>
  );
}
