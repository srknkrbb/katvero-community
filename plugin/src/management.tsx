import { Repairs } from "./repairs";
import { secondOpinion } from "./cloud";
// SPDX-License-Identifier: AGPL-3.0-only
import * as React from "react";
import { Plan } from "./infrastructure";
import { request } from "./networks";
import {
  Settings,
  profiles,
  recommend,
  initialPolicy,
  policySignals,
  queryFor,
  grafanaRule,
  vm,
} from "./policy";
type Worker = {
  Rehearsal?: boolean;
  Inbox?: {
    ID: string;
    Tip: string;
    At: number;
    State: string;
    Source: string;
  }[];
  Scope: string;
  Core: string;
  Version: string;
  Status: string;
  Collections: string[];
  History?: {
    Action: string;
    Actor: string;
    At: number;
    Version: string;
    Profile: string;
    Status: string;
  }[];
};
type Rule = ReturnType<typeof grafanaRule>;
const rules = "/api/v1/provisioning/alert-rules";
async function graf<T>(
  url: string,
  method = "GET",
  body?: unknown,
  optional = false,
): Promise<T> {
  const r = await fetch(url, {
    method,
    cache: "no-store",
    mode: "same-origin",
    headers: body
      ? { "Content-Type": "application/json", "X-Disable-Provenance": "true" }
      : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (optional && r.status === 404) return null as T;
  if (!r.ok)
    throw Error(
      "Grafana returned " +
        r.status +
        ". Check access, folder, data source and notification settings.",
    );
  return r.json();
}
const nameMap: Record<string, string> = {
  up: "Availability · 0 or 1",
  duration: "Scrape duration · seconds",
  cpu: "Collector CPU · %",
  memory: "Collector available memory · MiB",
};
type Props = { plan: Plan; tab: string; go: (id: string) => void };
export function Management(props: Props) {
  const c = props.plan.Customers[0];
  const links = c.Datacenters.flatMap((dc) =>
    dc.Racks.flatMap((r) =>
      r.Devices.flatMap((d) =>
        (d.Bindings || []).map((b) => ({
          target: b.Instance,
          label: d.Name + " / " + (b.Service || "Device"),
          profile: recommend(d.Kind + " " + d.Model, b.Service),
        })),
      ),
    ),
  );
  const [review] = React.useState(() => {
    const q = JSON.parse(sessionStorage.getItem("katvero.review") || "null");
    return q?.Customer === c.Name ? q : null;
  });
  const [id, select] = React.useState<string>(review?.Target || "");
  React.useEffect(() => {
    sessionStorage.removeItem("katvero.review");
  }, []);
  const current = links.find((l) => l.target === id) || links[0];
  return (
    <div className="kwbody ns">
      <div className="kwcard">
        <div className="line">
          <div>
            <small>Customer</small>
            <h3>{c.Name}</h3>
          </div>
          {current ? (
            <select
              aria-label="Monitoring target"
              value={current.target}
              onChange={(e) => select(e.target.value)}
            >
              {links.map((x) => (
                <option key={x.target} value={x.target}>
                  {x.label} · {x.target}
                </option>
              ))}
            </select>
          ) : (
            <button onClick={() => props.go("planning")}>
              Link a target in Infrastructure
            </button>
          )}
        </div>
        <div className="line">
          {[
            ["profiles", "Monitoring profiles"],
            ["rules", "Alert rules"],
            ["ansible", "Ansible"],
          ].map(([k, n]) => (
            <button
              key={k}
              className={props.tab === k ? "accent" : ""}
              onClick={() => props.go(k)}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
      {current && (
        <Target
          selectedCase={
            current.target === review?.Target ? review?.Case : undefined
          }
          key={current.target}
          {...props}
          {...current}
        />
      )}
    </div>
  );
}
function Target({
  selectedCase,
  tab,
  plan,
  target,
  profile,
  go,
}: Props & {
  selectedCase?: string;
  target: string;
  profile: keyof typeof profiles;
}) {
  const customer = plan.Customers[0],
    signals = policySignals(target, customer.GrafanaOrg || 0);
  const [worker, set] = React.useState<Worker>(),
    [busy, wait] = React.useState(false),
    [message, note] = React.useState(""),
    [choice, pick] = React.useState(profile);
  const [settings, form] = React.useState<Settings>(initialPolicy),
    [saved, list] = React.useState<Rule[]>([]),
    [checked, preview] = React.useState(""),
    [editing, edit] = React.useState(""),
    [dash, link] = React.useState("");
  const scope = worker?.Scope || "",
    expr = queryFor(signals.values[settings.metric], settings.mode);
  const identity = {
    Customer: customer.Name,
    Revision: plan.Revision,
    Target: target,
  };
  const job = (Action: string) =>
    request<Worker>("operations", {
      ...identity,
      Profile: choice,
      Action,
      Version: worker?.Version || "",
    });
  const loadRules = async (key: string) =>
    (await graf<Rule[]>(rules)).filter(
      (r) =>
        r.labels?.katvero_scope === key &&
        r.labels.instance === target &&
        r.annotations?.katvero_config,
    );
  React.useEffect(() => {
    let live = true;
    job("list")
      .then(async (r) => {
        if (!live) return;
        set(r);
        const l = await loadRules(r.Scope);
        if (live) list(l);
      })
      .catch(() => {
        if (live)
          note(
            "Cannot load the worker or Grafana rules. Check permissions and refresh.",
          );
      });
    return () => {
      live = false;
    };
  }, []);
  async function run(fn: () => Promise<void>) {
    wait(true);
    note("");
    try {
      await fn();
    } catch (e) {
      note((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function change(diff: Partial<Settings>) {
    form({ ...settings, ...diff });
    preview("");
    note("");
  }
  const folder = "kv-" + scope.slice(0, 24);
  async function ensureFolder() {
    const confirmation = await job("list");
    if (confirmation.Scope !== scope)
      throw Error("Target changed. Reload first.");
    const title = "Katvero " + scope.slice(0, 12);
    const current = await graf<{ title: string }>(
      "/api/folders/" + folder,
      "GET",
      undefined,
      true,
    );
    if (!current) await graf("/api/folders", "POST", { uid: folder, title });
    else if (current.title !== title)
      throw Error("Folder conflict. No update performed.");
  }
  const panels = Object.entries({ ...signals.values, logs: signals.logs }).map(
    ([k, v], i) => {
      const datasource = k === "logs" ? { type: "loki", uid: "loki" } : vm;
      return {
        id: i + 1,
        title: nameMap[k] || "Service logs",
        type: k === "logs" ? "logs" : "timeseries",
        gridPos: { x: 0, y: i * 8, w: 24, h: 8 },
        datasource,
        targets: [{ refId: "A", datasource, expr: v, range: true }],
      };
    },
  );
  async function dashboard() {
    await ensureFolder();
    const uid = "kp-" + scope.slice(0, 24);
    const old = await graf<{
      dashboard: { id: number; tags: string[]; version: number };
      meta: { url: string; folderUid: string };
    }>("/api/dashboards/uid/" + uid, "GET", undefined, true);
    if (
      old &&
      (!old.dashboard.tags.includes(scope.slice(0, 32)) ||
        old.meta.folderUid !== folder)
    )
      throw Error("Dashboard ownership conflict.");
    const data = await graf<{ url: string }>("/api/dashboards/db", "POST", {
      folderUid: folder,
      overwrite: false,
      dashboard: {
        title: "Katvero · " + target,
        uid,
        id: old?.dashboard.id || null,
        version: old?.dashboard.version || 0,
        schemaVersion: 39,
        tags: ["katvero", scope.slice(0, 32), choice],
        panels,
        time: { from: "now-6h", to: "now" },
      },
    });
    const persisted = await graf<{
      dashboard: { panels: unknown[] };
      meta: { folderUid: string };
    }>("/api/dashboards/uid/" + uid);
    if (
      persisted.dashboard.panels.length !== panels.length ||
      persisted.meta.folderUid !== folder
    )
      throw Error("Verify the saved dashboard in Grafana.");
    link(data.url);
    note("Dashboard saved in the operator organization.");
  }
  async function check() {
    const r = await graf<{ data: { result: { value: [number, string] }[] } }>(
      "/api/datasources/proxy/uid/victoria_metrics/api/v1/query?query=" +
        encodeURIComponent(expr),
    );
    const val = Number(r.data.result[0]?.value[1]);
    if (!Number.isFinite(val))
      throw Error(
        "No current value. Check signal coverage or wait for the anomaly baseline.",
      );
    preview(expr);
    note(
      "Current value " +
        val.toFixed(4) +
        " · " +
        ((
          settings.direction === "lt"
            ? val < settings.limit
            : val > settings.limit
        )
          ? "Condition met"
          : "Condition not met"),
    );
  }
  async function save() {
    if (
      !Number.isFinite(settings.limit) ||
      settings.hold < 0 ||
      settings.hold > 1440 ||
      !Number.isInteger(settings.hold) ||
      (settings.mode === "anomaly" && settings.limit <= 0)
    )
      throw Error("Check threshold and pending minutes.");
    const rule = grafanaRule(scope, target, settings, expr, folder);
    if (!settings.paused && checked !== expr)
      throw Error("Preview a current value before enabling.");
    const before = await graf<Rule | null>(
      rules + "/" + rule.uid,
      "GET",
      undefined,
      true,
    );
    if (
      (before &&
        (!editing ||
          before.uid !== editing ||
          before.labels.katvero_scope !== scope ||
          before.folderUID !== folder ||
          before.labels.instance !== target ||
          before.annotations.katvero_config !==
            saved.find((x) => x.uid === editing)?.annotations
              .katvero_config)) ||
      (!before && editing)
    )
      throw Error("Rule already exists or changed. Refresh and select Edit.");
    await ensureFolder();
    await graf(
      before ? rules + "/" + rule.uid : rules,
      before ? "PUT" : "POST",
      rule,
    );
    const fresh = await loadRules(scope);
    list(fresh);
    if (
      !fresh.some((x) => x.uid === rule.uid && !!x.isPaused === settings.paused)
    )
      throw Error("Save could not be verified. Refresh before retrying.");
    edit("");
    form(initialPolicy);
    preview("");
    note("Verified in Grafana · " + (settings.paused ? "Paused" : "Enabled"));
  }
  const last = worker?.History?.[0];
  const liveRef = React.useRef(true);
  React.useEffect(() => {
    liveRef.current = true;
    return () => {
      liveRef.current = false;
    };
  }, []);
  return (
    <>
      {tab === "ansible" && worker?.Rehearsal && (
        <Repairs
          initialId={selectedCase}
          identity={identity}
          cases={worker.Inbox || []}
        />
      )}
      {message && (
        <div className="kwcard" role="status">
          {message}
        </div>
      )}
      {tab !== "profiles" && (
        <div className="kwcard">
          <div className="line">
            <strong>AI notifications · {worker?.Inbox?.length || 0}</strong>
            <button
              disabled={busy}
              onClick={() => run(async () => set(await job("list")))}
            >
              Refresh cases
            </button>
          </div>
          <p>
            Local AI first · SMTP requires an enabled operator mailbox. Cloud is
            a manual second opinion only.
          </p>
          {worker?.Inbox?.map((a) => (
            <div className="line" key={a.ID}>
              <div>
                <small>
                  {new Date(a.At * 1000).toLocaleString()} · {a.Source} ·{" "}
                  {a.State}
                </small>
                <p>{a.Tip || "Analyzing…"}</p>
              </div>
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const v = await secondOpinion(
                      plan,
                      "alarm",
                      {
                        Minutes: 15,
                        Firing: 1,
                        Question:
                          "Review this prior alert assessment and suggest a read-only check: " +
                          a.Tip,
                      },
                      () => liveRef.current,
                    );
                    if (v)
                      note(
                        v.Provider +
                          " · " +
                          v.Hypothesis +
                          " " +
                          v.Recommendation,
                      );
                  })
                }
              >
                Cloud second opinion
              </button>
            </div>
          ))}
          <button
            className="accent"
            disabled={busy || !worker?.Version}
            onClick={() =>
              run(async () => {
                const r = await job("diagnose");
                set(r);
                note("Ansible · " + r.Status);
              })
            }
          >
            Run Ansible check
          </button>{" "}
          <small>
            Current availability and 15-minute log errors only. No device
            changes.
          </small>
        </div>
      )}
      {tab === "rules" ? (
        <>
          <div className="kwcard">
            <h3>{editing ? "Edit rule" : "New alert rule"}</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(save);
              }}
            >
              <label>
                Signal
                <br />
                <select
                  disabled={!!editing}
                  value={settings.metric}
                  onChange={(e) => change({ metric: e.target.value })}
                >
                  {Object.keys(signals.values).map((k) => (
                    <option key={k} value={k}>
                      {nameMap[k]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Detection
                <br />
                <select
                  disabled={!!editing}
                  value={settings.mode}
                  onChange={(e) =>
                    change({
                      mode: e.target.value,
                      direction: e.target.value === "anomaly" ? "gt" : "lt",
                      limit: e.target.value === "anomaly" ? 3 : 1,
                    })
                  }
                >
                  <option value="threshold">Threshold</option>
                  <option value="anomaly">Anomaly · z-score</option>
                </select>
              </label>
              <label>
                Condition
                <br />
                <select
                  disabled={settings.mode === "anomaly"}
                  value={settings.direction}
                  onChange={(e) => change({ direction: e.target.value })}
                >
                  <option value="lt">Below</option>
                  <option value="gt">Above</option>
                </select>
              </label>
              <label>
                {settings.mode === "anomaly" ? "Deviation (σ)" : "Threshold"}
                <br />
                <input
                  required
                  type="number"
                  step="any"
                  value={settings.limit}
                  onChange={(e) => change({ limit: e.target.valueAsNumber })}
                />
              </label>
              <label>
                Pending minutes
                <br />
                <input
                  required
                  type="number"
                  min="0"
                  max="1440"
                  value={settings.hold}
                  onChange={(e) => change({ hold: e.target.valueAsNumber })}
                />
              </label>
              <label>
                Severity
                <br />
                <select
                  value={settings.severity}
                  onChange={(e) => change({ severity: e.target.value })}
                >
                  <option>warning</option>
                  <option>critical</option>
                  <option>info</option>
                </select>
              </label>
              <label>
                Notification destination
                <br />
                <select
                  value={settings.route}
                  onChange={(e) => change({ route: e.target.value })}
                >
                  <option value="Katvero AI">Katvero AI · local first</option>
                  <option value="">Grafana default · bypass AI</option>
                </select>
              </label>
              <label>
                Evaluation
                <br />
                <select
                  value={settings.paused ? "paused" : "enabled"}
                  disabled={!editing}
                  onChange={(e) =>
                    change({ paused: e.target.value === "paused" })
                  }
                >
                  <option value="paused">Paused</option>
                  <option value="enabled">Enabled · may notify</option>
                </select>
              </label>
              <button type="button" disabled={busy} onClick={() => run(check)}>
                Preview signal
              </button>
              <button className="accent" disabled={busy || !scope}>
                {editing ? "Save changes" : "Create paused rule"}
              </button>
              {editing && (
                <button
                  type="button"
                  onClick={() => {
                    edit("");
                    form(initialPolicy);
                    preview("");
                  }}
                >
                  Cancel
                </button>
              )}
            </form>
            <p>
              Grafana evaluates enabled rules. No data and evaluation errors
              remain separate. No remediation.
            </p>
            {settings.mode === "anomaly" && (
              <p>
                Absolute deviation from the previous hour, excluding the last
                two minutes. At least 30 minute samples are required. A flat
                baseline makes small changes sensitive.
              </p>
            )}
            <details>
              <summary>View query</summary>
              <code>{expr}</code>
            </details>
          </div>
          <div className="kwcard">
            <h3>Grafana rules · {saved.length}</h3>
            {saved.map((r) => (
              <div className="line" key={r.uid}>
                <span>
                  {r.title}
                  <br />
                  <small>
                    {r.isPaused ? "Paused" : "Enabled"} · {r.for} ·{" "}
                    {r.labels.severity} ·{" "}
                    {r.notification_settings?.receiver || "Default policy"}
                  </small>
                </span>
                <button
                  onClick={() => {
                    void run(async () => {
                      const v = JSON.parse(r.annotations.katvero_config);
                      if (!Object.hasOwn(signals.values, v.metric))
                        throw Error("Unsupported signal");
                      form({ ...v, paused: !!r.isPaused });
                      edit(r.uid);
                      preview("");
                    });
                  }}
                >
                  Edit
                </button>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="kwcard">
            <h3>
              {tab === "ansible"
                ? "Policy playbook"
                : "Recommended profile · " + profile}
            </h3>
            <select
              aria-label="Profile"
              value={choice}
              onChange={(e) => pick(e.target.value as typeof profile)}
            >
              {Object.keys(profiles).map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            {profiles[choice].map((v, i) => (
              <div className="line" key={v}>
                <strong>{["Metrics", "Logs", "Alerts"][i]}</strong>
                {v}
              </div>
            ))}
            <small>
              Recommendations depend on installed exporters. This target
              supports the following queries.
            </small>
            {panels.map((p) => (
              <details key={p.id}>
                <summary>{p.title}</summary>
                <code>{p.targets[0].expr}</code>
              </details>
            ))}
            {tab === "profiles" && (
              <div className="line">
                <button
                  disabled={!scope || busy}
                  onClick={() => run(dashboard)}
                >
                  Save Grafana dashboard
                </button>
                {dash && (
                  <a href={dash} target="_blank" rel="noreferrer">
                    Open dashboard
                  </a>
                )}
                <button onClick={() => go("rules")}>Configure alert</button>
              </div>
            )}
          </div>
          <div className="kwcard">
            <h3>Ansible · {worker?.Status || "Connecting"}</h3>
            <p>
              Core {worker?.Core || "—"} · profile.yml ·{" "}
              {worker?.Version?.slice(0, 12) || "—"}
            </p>
            <small>
              Local only · no network · no remote changes. Check mode validates
              the policy. Approval stages its manifest locally for review. It
              does not deploy exporters.
            </small>
            <div className="line">
              <button
                className="accent"
                disabled={busy || !worker?.Version}
                onClick={() => run(async () => set(await job("simulate")))}
              >
                Simulate
              </button>
              <button
                disabled={
                  busy ||
                  last?.Status !== "Passed" ||
                  last.Profile !== choice ||
                  last.Version !== worker?.Version
                }
                onClick={() => run(async () => set(await job("stage")))}
              >
                Approve &amp; stage locally
              </button>
            </div>
            <details>
              <summary>Module catalog &amp; installation</summary>
              <p>ansible.builtin.assert · ansible.builtin.copy</p>
              <p>
                {worker?.Collections?.join(", ") || "No additional collections"}
              </p>
              Install reviewed archives via the offline collection lock and
              rebuild the worker. New playbooks require review.
            </details>
            {worker?.History?.map((h, i) => (
              <div className="line" key={i}>
                <small>
                  {new Date(h.At * 1000).toLocaleString()} · {h.Actor} ·{" "}
                  {h.Version.slice(0, 12)}
                </small>
                {h.Profile} / {h.Action} · {h.Status}
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
