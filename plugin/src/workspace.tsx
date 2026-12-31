import { compareWindows } from "./evidence";
import { Desk, Start } from "./casebook";
import { secondOpinion } from "./cloud";
import { Management } from "./management";
import { Networks, consoleStyle, request } from "./networks";
import { Customers, CustomerPage } from "./customer-pages";
import { Collectors } from "./collectors";
import { CustomerView, customerEvidence } from "./customer";
import { tree, Plan } from "./infrastructure";
import { Focus } from "./infrastructure";
import { treeStyle } from "./tree";
import { officeAPI } from "./assistant";
import { analyze, Insight, observations } from "./assistant";
import { Planner } from "./planner";
import * as React from "react";
import { Icon } from "@grafana/ui";
import {
  collect,
  count,
  duration,
  explain,
  initial,
  parse,
  queries,
  Context,
  Scope,
  Snapshot,
} from "./evidence";
import { skin, rackStyle } from "./workspaceStyle";

const nav = [
  ["Operations", "overview", "Overview", "apps"],
  ["Operations", "chat", "Ask Katvero", "comment-alt"],
  ["Operations", "ai-live", "Incident center", "bell"],
  ["Operations", "office", "Topology", "cube"],
  ["Infrastructure", "customers", "Customers", "users-alt"],
  ["Infrastructure", "planning", "Datacenters & racks", "cube"],
  ["Infrastructure", "collectors", "Collectors", "database"],
  ["Infrastructure", "msp", "Inventory", "database"],
  ["Infrastructure", "networks", "Networks", "share-alt"],
  ["Infrastructure", "discovery", "Discovery", "search"],
  ["Infrastructure", "topology", "Connections", "share-alt"],
  ["Monitoring", "monitor-metrics", "Metrics", "graph-bar"],
  ["Monitoring", "monitor-logs", "Logs", "list-ul"],
  ["Monitoring", "monitor-alerts", "Live alerts", "exclamation-triangle"],
  ["Monitoring", "rules", "Alert rules", "bell"],
  ["Monitoring", "profiles", "Monitoring profiles", "apps"],
  ["Automation", "ansible", "Action catalog", "cog"],
  ["Automation", "policies", "Repair policies", "shield"],
  ["Automation", "history", "Change history", "history"],
  ["Administration", "credentials", "Credentials", "key-skeleton-alt"],
  ["Administration", "integrations", "Integrations", "plug"],
  ["Administration", "checks", "System health", "heart-rate"],
  ["Administration", "connections", "Setup", "cog"],
] as const;
export const screenKeys = new Set<string>(nav.map((x) => x[1]));
const restricted = [
  "rules",
  "profiles",
  "ansible",
  "customers",
  "networks",
  "collectors",
  "planning",
  "discovery",
  "policies",
  "history",
  "credentials",
  "integrations",
  "connections",
];
type Go = (s: string) => void;
type Turn = {
  text: string;
  ctx: Context;
  result: Snapshot;
  ai?: Insight | null;
};
const clock = (d: number) =>
  new Date(d).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const prompts = [
  "How healthy is my infrastructure?",
  "Any log errors?",
  "Compare log errors with the previous period",
  "Which targets went down?",
];
const periods: Scope[] = [15, 60, 360, 1440];
function Orbit() {
  return (
    <svg className="orbit" viewBox="0 0 380 170" aria-hidden="true">
      <defs>
        <linearGradient id="kvLight">
          <stop stopColor="#00577b" stopOpacity="0" />
          <stop offset=".54" stopColor="#45dcd3" />
          <stop offset="1" stopColor="#7481fc" />
        </linearGradient>
      </defs>
      {Array.from({ length: 28 }, (_, i) => (
        <path
          key={i}
          fill="none"
          stroke="url(#kvLight)"
          opacity={0.32 + i * 0.017}
          strokeWidth=".85"
          d={`M-10 ${30 + i * 4} C 118 ${255 - i * 7}, 168 ${-149 + i * 10}, 254 ${62 + i * 2} S 373 ${153 - i * 6}, 413 ${8 + i * 3}`}
        />
      ))}
    </svg>
  );
}
function Answer({ turn }: { turn: Turn }) {
  const { result, ctx } = turn;
  const [answer, selected] = explain(result, ctx);
  const sources = turn.ai
    ? (Object.keys(queries(ctx.minutes)) as Array<
        keyof ReturnType<typeof queries>
      >)
    : selected;
  const facts = observations("", result, ctx);
  return (
    <div className="kwturn">
      <div className="kwquestion">{turn.text}</div>
      <strong>✦ &nbsp; Katvero</strong>
      {result.previous && (
        <section className="kwcard">
          <h4>Period comparison · {result.minutes} min each</h4>
          <p>
            {new Date(
              result.previous.time - result.minutes * 60000,
            ).toLocaleString("en-GB")}{" "}
            → {new Date(result.previous.time).toLocaleString("en-GB")} →{" "}
            {new Date(result.time).toLocaleString("en-GB")}
          </p>
          <div style={{ overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                textAlign: "left",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              <thead>
                <tr>
                  <th>Signal</th>
                  <th>Previous</th>
                  <th>Current</th>
                  <th>Change</th>
                </tr>
              </thead>
              <tbody>
                {compareWindows(result, ctx.target).map((r) => (
                  <tr key={r.label}>
                    <th scope="row">{r.label}</th>
                    <td>{r.before ?? "—"}</td>
                    <td>{r.current ?? "—"}</td>
                    <td>
                      {r.delta === null
                        ? "—"
                        : (r.delta > 0 ? "+" : "") + r.delta}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <small>
            — means no supporting samples. Check reporting coverage before
            interpreting changes. AI commentary covers the current period only.
          </small>
        </section>
      )}
      {turn.ai ? (
        <section
          style={{
            borderLeft: "3px solid #42d6b1",
            padding: "4px 18px",
            margin: "15px 0",
            background: "#10242e",
            borderRadius: 8,
          }}
        >
          <small>
            {turn.ai.Provider ? "CLOUD · " + turn.ai.Provider : "LOCAL AI"}
          </small>
          <h4>Root cause assessment</h4>
          <p>{turn.ai.Hypothesis}</p>
          <h4>Recommended check</h4>
          <p>{turn.ai.Recommendation}</p>
        </section>
      ) : turn.ai === null ? (
        <p>Local analysis unavailable. Showing query results only.</p>
      ) : null}
      {result.instances && (
        <small>
          Linked instances · {result.instances.join(" · ")} · Coverage depends
          on available samples
        </small>
      )}
      {result.cpu !== undefined && (
        <section className="kwcard">
          <strong>Collector host · Linux</strong>
          <p>
            CPU busy {facts.CollectorCPUPercent ?? "—"}% · Available memory{" "}
            {facts.CollectorAvailableMiB ?? "—"} MiB · Application events{" "}
            {facts.ApplicationEvents ?? "—"} · Errors including HTTP 4xx/5xx{" "}
            {facts.ApplicationErrors ?? "—"}
          </p>
          <small>
            Collector-wide observations. Select one Collector to see its values.
            TCP checks below refer to the linked endpoints.
          </small>
          <details>
            <summary>Collector queries</summary>
            {(["cpu", "memory", "events", "appErrors"] as const).map((k) => (
              <p key={k}>
                <code>{result.expressions?.[k]}</code>
              </p>
            ))}
          </details>
        </section>
      )}
      <p>{answer}</p>
      {turn.ai && (
        <small>
          Down now {facts.DownNow ?? "—"} / {facts.Targets ?? "—"} · Firing{" "}
          {facts.Firing ?? "—"} · Check logs {facts.LogLines ?? "—"} · Check
          errors {facts.ErrorLines ?? "—"} · Refused {facts.Refused ?? "—"} ·
          Timeouts {facts.Timeouts ?? "—"}
        </small>
      )}
      {sources.length > 0 && (
        <>
          <small>
            {ctx.target ||
              (result.instances ? "All linked targets" : "All targets")}{" "}
            · {clock(result.time - ctx.minutes * 60000)} – {clock(result.time)}{" "}
            local · {ctx.minutes === 1440 ? "24 hours" : duration(ctx.minutes)}
          </small>
          <details>
            <summary>
              View evidence · {sources.length}{" "}
              {sources.length === 1 ? "query" : "queries"}
            </summary>
            {ctx.target && (
              <small>
                Results filtered locally to {ctx.target} after the queries
                below.
              </small>
            )}
            {sources.map((k) => (
              <div key={k}>
                <small>
                  {["logs", "errors", "refused", "timeouts"].includes(k)
                    ? "Loki"
                    : "VictoriaMetrics"}{" "}
                  ·{" "}
                  {result[k] === null
                    ? "Unavailable"
                    : result[k]?.length + " series"}
                  {["up", "alerts"].includes(k) ? " · current" : ""}
                </small>
                <code>
                  {result.expressions?.[k] ??
                    queries(ctx.minutes, result.instances)[k]}
                </code>
              </div>
            ))}
          </details>
        </>
      )}
    </div>
  );
}

type Props = {
  tenant?: Plan;
  tab: string;
  go: Go;
  admin: boolean;
  name: string;
  children: React.ReactNode;
};
const choice = "katvero.customer.v12";
export function Workspace(props: Props) {
  const [plan, store] = React.useState<Plan>();
  const [name, pick] = React.useState(
    () => sessionStorage.getItem(choice) || "",
  );
  const [failure, fail] = React.useState(false);
  const update = React.useCallback(
    (p: Plan) =>
      store((prev) => (!prev || prev.Revision < p.Revision ? p : prev)),
    [],
  );
  React.useEffect(() => {
    if (!props.admin || props.tenant) return;
    let alive = true;
    async function refresh() {
      try {
        const p = await request<Plan>("planning");
        const url = new URL(window.location.href),
          advice = url.searchParams.get("advice");
        if (advice && /^[0-9a-f]{64}$/.test(advice)) {
          const q = await request<{ Customer: string; Target: string }>(
            "operations",
            { Action: "resolve", Revision: p.Revision, Target: advice },
          ).catch(() => null);
          if (alive && q) {
            sessionStorage.setItem(choice, q.Customer);
            sessionStorage.setItem(
              "katvero.review",
              JSON.stringify({ ...q, Case: advice }),
            );
            pick(q.Customer);
            url.searchParams.delete("advice");
            window.history.replaceState(null, "", url);
          }
        }
        if (alive) {
          update(p);
          fail(false);
        }
      } catch {
        if (alive) fail(true);
      }
    }
    void refresh();
    const timer = setInterval(refresh, 15000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [props.admin, props.tenant, update]);
  if (!props.admin || props.tenant)
    return (
      <Scoped {...props} key={props.tenant?.Customers[0]?.Name || "viewer"} />
    );
  if (failure || !plan)
    return (
      <p>
        {failure
          ? "Cannot confirm customer access. Reload to retry."
          : "Loading customers…"}
      </p>
    );
  const customer = plan.Customers.find((c) => c.Name === name);
  function change(p: Plan, next: string) {
    sessionStorage.setItem(choice, next);
    update(p);
    pick(next);
  }
  const scope = customer
    ? { Customers: [customer], Revision: plan.Revision }
    : undefined;
  const tab = name && !scope ? "customers" : props.tab;
  return (
    <Scoped
      {...props}
      tab={tab}
      key={JSON.stringify([name, name ? plan.Revision : 0])}
      name={name || props.name}
      full={plan}
      managed={scope}
      change={change}
      update={update}
    />
  );
}
function Scoped({
  tenant,
  tab,
  go,
  admin,
  name,
  children,
  full,
  managed,
  change,
  update,
}: Props & {
  full?: Plan;
  managed?: Plan;
  change?: (p: Plan, n: string) => void;
  update?: (p: Plan) => void;
}) {
  const customerPlan = tenant || managed;
  const root = React.useMemo(
    () => (customerPlan ? tree(customerPlan)[0]?.focus : undefined),
    [customerPlan],
  );
  const operational = [
    "overview",
    "chat",
    "monitor-logs",
    "monitor-alerts",
    "monitor-metrics",
    "office",
    "ai-live",
    "msp",
    "topology",
  ];
  const shared = [
    "credentials",
    "integrations",
    "policies",
    "history",
    "connections",
    "checks",
  ];
  const global = () => {
    if (full && change) change(full, "");
  };
  const [data, set] = React.useState<Snapshot>();
  const [minutes, period] = React.useState<Scope>(15);
  const [turns, remember] = React.useState<Turn[]>([]);
  const [draft, edit] = React.useState("");
  const [busy, wait] = React.useState(false);
  const [mobile, toggle] = React.useState(false);
  const [focus, setFocus] = React.useState<Focus | undefined>(() => root);
  const [blocked, block] = React.useState("");
  const epoch = React.useRef(0);
  React.useEffect(
    () => () => {
      epoch.current++;
    },
    [],
  );
  const choose = React.useCallback(
    (next?: Focus) => {
      epoch.current++;
      setFocus(next || root);
      pick("");
      set(undefined);
      remember([]);
      edit("");
      block("");
    },
    [root],
  );
  const [scope, pick] = React.useState("");
  const [refresh, reload] = React.useState(0);
  const input = React.useRef<HTMLInputElement>(null);
  const bottom = React.useRef<HTMLDivElement>(null);
  const visible = nav
    .filter(([, id]) => !managed || !shared.includes(id) || id === tab)
    .filter(([, id]) =>
      tenant
        ? [
            "chat",
            "planning",
            "overview",
            "msp",
            "office",
            "topology",
            "monitor-logs",
            "monitor-alerts",
            "monitor-metrics",
          ].includes(id)
        : admin || !restricted.includes(id),
    );
  const [denied, deny] = React.useState(false);
  React.useEffect(() => {
    if (!tenant) return;
    let alive = true;
    const check = async () => {
      try {
        const r = await fetch(officeAPI + "planning", { cache: "no-store" });
        if (!r.ok || (await r.json()).Revision !== tenant.Revision)
          throw Error();
      } catch {
        if (alive) deny(true);
      }
    };
    const id = setInterval(check, 15000);
    window.addEventListener("focus", check);
    return () => {
      alive = false;
      clearInterval(id);
      window.removeEventListener("focus", check);
    };
  }, [tenant]);

  const selected = visible.find(([, id]) => id === tab);
  const overview = tab === "overview",
    chat = tab === "chat";
  const active =
    !denied &&
    (overview || chat || (!!customerPlan && operational.includes(tab)));
  React.useEffect(() => {
    if (!active || (focus && !focus.targets.length)) return;
    let stopped = false,
      loading = false;
    const poll = async () => {
      if (document.hidden || loading) return;
      loading = true;
      if (focus && !(await valid(focus))) {
        if (!stopped) {
          set(undefined);
          remember([]);
          block("Scope changed or unavailable. Reselect in Infrastructure.");
        }
        return;
      }
      try {
        const snap =
          tenant ||
          (managed &&
            focus?.targets.length &&
            focus.targets.every((t) => t.startsWith("kvc:")))
            ? await customerEvidence(focus, minutes)
            : await collect(minutes, focus?.targets);
        if (!stopped) set(snap);
      } catch {
        if (!stopped) deny(true);
      } finally {
        loading = false;
      }
    };
    void poll();
    const id = setInterval(poll, 60000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      stopped = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [active, minutes, refresh, focus, tenant]);
  React.useEffect(() => {
    if (chat) {
      bottom.current?.scrollIntoView({ block: "nearest" });
      input.current?.focus();
    }
  }, [turns, chat, busy]);
  const snap = data?.minutes === minutes ? data : undefined;
  const targets = Array.from(
    new Set([...(snap?.up || []), ...(snap?.logs || [])].map((e) => e.name)),
  );
  const navigate = (id: string) => {
    toggle(false);
    go(id);
  };
  async function valid(f: Focus) {
    try {
      const r = await fetch(officeAPI + "planning", { cache: "no-store" });
      return r.ok && (await r.json()).Revision === f.revision;
    } catch {
      return false;
    }
  }
  async function ask(raw: string, target = scope) {
    const text = raw.trim();
    if (!text || busy) return;
    const turnEpoch = epoch.current;
    if (focus && (!focus.targets.length || blocked)) {
      navigate("chat");
      return;
    }
    const last =
      turns.filter((t) => t.ctx.intent !== "help").slice(-1)[0]?.ctx || initial;
    const ctx = parse(text, { ...last, minutes, target }, targets);
    if (ctx.intent !== "help") {
      period(ctx.minutes);
      pick(ctx.target);
    }
    wait(true);
    edit("");
    navigate("chat");
    try {
      if (focus && !(await valid(focus))) {
        if (epoch.current === turnEpoch)
          block("Scope changed or unavailable. Reselect in Infrastructure.");
        return;
      }
      const collectorScope =
        focus?.targets.length &&
        focus.targets.every((t) => t.startsWith("kvc:"));
      const compare =
        ctx.intent !== "help" &&
        /previous period|previous window|prior period/i.test(text);
      const scoped = tenant || (admin && collectorScope);
      const result = scoped
        ? await customerEvidence(focus, ctx.minutes, compare)
        : await collect(ctx.minutes, focus?.targets);
      if (compare && !scoped && epoch.current === turnEpoch)
        result.previous = await collect(
          ctx.minutes,
          focus?.targets,
          result.time - ctx.minutes * 60000,
        );
      if (compare && !result.previous && epoch.current === turnEpoch) {
        block("Previous period unavailable. Refresh and try again.");
        return;
      }
      if (epoch.current !== turnEpoch) return;
      if (
        focus &&
        !(result.up?.length || result.logs?.length || result.alerts?.length)
      ) {
        block(
          "No evidence for these linked targets. Verify the mapping or time range in Infrastructure.",
        );
        return;
      }
      const stale = result.instances?.filter(
        (t) =>
          t.startsWith("kvc:") &&
          (!ctx.target || ctx.target === t) &&
          !result.up?.some((row) => row.name === t),
      );
      if (stale?.length) {
        block(
          "No current Collector sample. Check the connection and refresh the scope.",
        );
        return;
      }
      const ai =
        (admin || tenant) && ctx.intent !== "help"
          ? cloud && customerPlan
            ? await secondOpinion(
                customerPlan,
                "chat",
                observations(text, result, ctx),
                () => epoch.current === turnEpoch,
              ).catch((e) => {
                if (epoch.current === turnEpoch) block((e as Error).message);
                return undefined;
              })
            : await analyze(text, result, ctx)
          : undefined;
      if (epoch.current !== turnEpoch) return;
      if (cloud && !ai && ctx.intent !== "help") {
        edit(text);
        return;
      }
      if (focus && !(await valid(focus))) {
        block("Scope changed. Reselect in Infrastructure.");
        return;
      }
      if (epoch.current !== turnEpoch) return;
      remember((prev) => [...prev.slice(-11), { text, ctx, result, ai }]);
      if (ctx.intent !== "help") set(result);
    } catch {
      if (tenant) deny(true);
      else block("Evidence unavailable.");
    } finally {
      wait(false);
    }
  }
  if (denied)
    return (
      <p role="alert">
        Access or evidence changed. Reload to verify your workspace.
      </p>
    );
  const up = snap?.up;
  const good = up?.filter((row) => row.value === 1).length;
  const logs = snap?.logs;
  const tiles = [
    [
      "Targets up",
      up?.length ? good + " / " + up.length : "—",
      "msp",
      "VictoriaMetrics",
      "database",
    ],
    [
      "Firing alerts",
      snap?.alerts?.length ?? "—",
      "monitor-alerts",
      "Current series",
      "bell",
    ],
    [
      "Log entries",
      logs?.length ? count(logs) : "—",
      "monitor-logs",
      "Loki · " + duration(minutes),
      "list-ul",
    ],
    [
      "Error matches",
      logs?.length ? count(snap?.errors ?? null) : "—",
      "chat",
      "Log patterns · " + duration(minutes),
      "exclamation-triangle",
    ],
  ] as const;
  const [cloud, useCloud] = React.useState(false);
  const composer = (
    <>
      {" "}
      {customerPlan && (
        <label style={{ display: "block", margin: "8px 0" }}>
          Analysis ·{" "}
          <select
            aria-label="Analysis provider"
            disabled={busy}
            value={cloud ? "cloud" : "local"}
            onChange={(e) => useCloud(e.target.value === "cloud")}
          >
            <option value="local">Local AI</option>
            <option value="cloud">Cloud · confirm every request</option>
          </select>
        </label>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask(draft, overview ? "" : scope);
        }}
        className="askbar"
      >
        <Icon name="comment-alt" size="lg" />
        <input
          ref={input}
          aria-label="Ask Katvero"
          maxLength={300}
          placeholder="Ask about target health, log errors or active alerts…"
          value={draft}
          onChange={(e) => edit(e.target.value)}
        />
        <button
          type="submit"
          aria-label="Send question"
          disabled={
            busy ||
            !draft.trim() ||
            (!!focus && (!focus.targets.length || !!blocked))
          }
        >
          <Icon name="arrow-right" size="lg" />
        </button>
      </form>
    </>
  );
  const suggestions = (
    <div className="promptrow">
      {prompts.map((s) => (
        <button
          key={s}
          disabled={busy}
          onClick={() => void ask(s, overview ? "" : scope)}
        >
          {s}
        </button>
      ))}
    </div>
  );
  return (
    <div className="kat kw">
      <style>
        {skin}
        {rackStyle}
      </style>
      <style>{consoleStyle}</style>
      <nav aria-label="Workspace" className={mobile ? "opened" : ""}>
        <div className="kwbrand">
          <img
            alt=""
            src="/public/plugins/katvero-signalbrief-app/img/logo.svg"
          />
          Katvero
          <button
            aria-label="Toggle navigation"
            onClick={() => toggle(!mobile)}
          >
            <Icon name="bars" />
          </button>
        </div>
        {full && change ? (
          <label className="customer-picker">
            Customer
            <select
              aria-label="Switch customer"
              value={managed ? name : ""}
              onChange={(e) => {
                change(full, e.target.value);
                if (tab === "customers" || shared.includes(tab)) go("overview");
              }}
            >
              <option value="">Workspace · {managed ? "All" : name}</option>
              {full.Customers.map((c) => (
                <option key={c.Name} value={c.Name}>
                  {c.Name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="kwname">
            <Icon name="cube" />
            {name || "Workspace"}
          </div>
        )}
        {visible.map(([section, id, label, icon], i) => (
          <React.Fragment key={id}>
            {visible[i - 1]?.[0] !== section && (
              <div className="kwgroup">{section}</div>
            )}
            <button
              aria-current={tab === id ? "page" : undefined}
              className={tab === id ? "active" : ""}
              onClick={() => navigate(id)}
            >
              <Icon name={icon} />
              {label}
            </button>
          </React.Fragment>
        ))}
        <button
          className="logout"
          onClick={() => window.location.assign("/logout")}
        >
          <Icon name="signout" />
          Sign out
        </button>
      </nav>
      <div className="content">
        <div className="kwtop">
          <div>
            <small>
              {selected?.[0] || "Workspace"} &nbsp; / &nbsp; {name || "Katvero"}
            </small>
            <h2>{selected?.[2] || "Restricted page"}</h2>
          </div>
          <div className="kwtools">
            {active ? (
              <>
                <small>
                  {snap
                    ? "Updated " + clock(snap.time)
                    : focus && !focus.targets.length
                      ? "No linked targets"
                      : "Reading sources…"}
                </small>
                <select
                  aria-label="Time range"
                  value={minutes}
                  disabled={busy}
                  onChange={(e) => period(Number(e.target.value) as Scope)}
                >
                  {periods.map((m) => (
                    <option key={m} value={m}>
                      Last {duration(m)}
                    </option>
                  ))}
                </select>
                <button
                  aria-label="Refresh observations"
                  onClick={() => reload(refresh + 1)}
                >
                  <Icon name="sync" />
                </button>
              </>
            ) : (
              <button onClick={() => navigate("chat")}>
                ✦ &nbsp; Ask Katvero
              </button>
            )}
          </div>
        </div>
        <style>{treeStyle}</style>
        {active &&
          focus &&
          (overview ||
            chat ||
            ["monitor-logs", "monitor-metrics", "monitor-alerts"].includes(
              tab,
            )) && (
            <div className="infScope">
              <b>{focus.path}</b>
              <span>
                {focus.level} · {focus.targets.length} linked
              </span>
              <button onClick={() => navigate("planning")}>Change scope</button>
              <button disabled={busy} onClick={() => choose(root)}>
                {customerPlan ? "All customer targets" : "Use entire workspace"}
              </button>
            </div>
          )}
        {active &&
          focus &&
          (overview || chat) &&
          (!focus.targets.length || blocked) && (
            <p role="status">
              {blocked ||
                "No linked targets in this scope. Link a device or service in Infrastructure to ask a question."}
            </p>
          )}
        {!selected ? (
          <p>This page is unavailable for your role.</p>
        ) : tab === "ai-live" && full && admin ? (
          <Desk
            plan={full}
            customer={managed ? name : ""}
            brief={false}
            investigate={
              root
                ? (target, route) => {
                    if (!root.targets.includes(target)) {
                      block("Target no longer linked. Refresh Infrastructure.");
                      return;
                    }
                    choose({
                      ...root,
                      path: root.path + " / " + target,
                      level: "Target",
                      targets: [target],
                    });
                    navigate(route);
                  }
                : undefined
            }
            go={navigate}
            refresh={refresh}
            snap={snap}
          />
        ) : ["profiles", "rules", "ansible"].includes(tab) ? (
          managed ? (
            <Management plan={managed} tab={tab} go={navigate} />
          ) : (
            <div className="kwbody ns">
              <div className="kwcard">
                <h3>Select a customer</h3>Choose a customer in the sidebar to
                manage monitoring and automation.
                <button onClick={() => go("customers")}>Open customers</button>
              </div>
            </div>
          )
        ) : tab === "customers" && full && change ? (
          <Customers
            plan={full}
            change={(p, n) => {
              change(p, n);
              go("overview");
            }}
          />
        ) : (tab === "networks" || tab === "discovery") &&
          managed &&
          full &&
          update ? (
          <Networks
            key={tab}
            plan={full}
            customer={name}
            update={update}
            go={go}
            discovery={tab === "discovery"}
          />
        ) : tab === "networks" || tab === "discovery" ? (
          <div className="kwbody ns">
            <div className="kwcard">
              <h3>Choose a customer</h3>
              <p>Use the customer picker to manage private networks.</p>
              <button onClick={() => go("customers")}>Open customers</button>
            </div>
          </div>
        ) : managed && shared.includes(tab) ? (
          <div className="kwbody ns">
            <div className="kwcard">
              <h3>Workspace administration</h3>
              <p>
                This setting applies to the installation. Customer data and
                secrets are not displayed here.
              </p>
              <button onClick={global}>Switch to workspace</button>
            </div>
          </div>
        ) : customerPlan && operational.includes(tab) && !overview && !chat ? (
          <CustomerPage
            focus={focus}
            plan={customerPlan}
            tab={tab}
            data={snap}
            go={go}
            select={choose}
          />
        ) : tab === "collectors" && admin && !tenant ? (
          <Collectors customer={managed ? name : undefined} />
        ) : tab === "planning" ? (
          tenant ? (
            <CustomerView
              plan={tenant}
              focus={focus}
              select={choose}
              ask={() => navigate("chat")}
            />
          ) : (
            <Planner
              openCustomer={change}
              customer={managed ? name : undefined}
              onSaved={(p, n) => {
                if (managed && change) change(p, n);
                else update?.(p);
              }}
              focus={focus}
              choose={choose}
              ask={() => navigate("chat")}
            />
          )
        ) : active ? (
          <div className="kwbody">
            {overview && (
              <>
                {full && admin && (
                  <>
                    <Desk
                      plan={full}
                      customer={managed ? name : ""}
                      brief
                      go={navigate}
                      refresh={refresh}
                      snap={snap}
                      focus={focus?.targets}
                    />
                    {(!focus || focus.level === "Customer") && (
                      <Start
                        openCustomer={(n) => {
                          change?.(full, n);
                          navigate("overview");
                        }}
                        plan={full}
                        customer={managed ? name : ""}
                        go={navigate}
                        snap={snap}
                      />
                    )}
                  </>
                )}
                <section className="askhero">
                  <Orbit />
                  <div className="kwsignal">✦ &nbsp; ASK KATVERO</div>
                  <h3>What would you like to investigate?</h3>
                  {composer}
                  {suggestions}
                </section>
                <div className="kwtiles">
                  {tiles.map(([label, value, key, hint, icon]) => (
                    <button
                      key={label}
                      onClick={() =>
                        key === "chat"
                          ? void ask("Any log errors?", "")
                          : navigate(key)
                      }
                    >
                      <span>
                        <Icon name={icon} />
                        {label}
                      </span>
                      <strong>{value}</strong>
                      <small>{hint}</small>
                    </button>
                  ))}
                </div>
                <div className="kwpanes">
                  <div className="kwcard">
                    <div className="kwhead">
                      <h3>Monitored targets</h3>
                      <button onClick={() => navigate("msp")}>
                        Inventory ↗
                      </button>
                    </div>
                    {!up?.length ? (
                      <p>
                        {focus && !focus.targets.length
                          ? "No linked targets."
                          : !snap
                            ? "Loading…"
                            : up === null
                              ? "Metrics unavailable. Check the data source."
                              : "No scrape targets in this range."}
                      </p>
                    ) : (
                      up.slice(0, 8).map((row, i) => {
                        const n = logs?.find((x) => x.name === row.name)?.value;
                        return (
                          <button
                            className="kwtarget"
                            key={i}
                            onClick={() =>
                              void ask("Check target health and logs", row.name)
                            }
                          >
                            <span>
                              <Icon name="database" />
                              {row.name}
                            </span>
                            <small>
                              {n === undefined ? "No log samples" : n + " logs"}
                            </small>
                            <span
                              className={row.value === 1 ? "kwok" : "kwwarn"}
                            >
                              ● {row.value === 1 ? "Up" : "Down"}
                            </span>
                            <Icon name="angle-right" />
                          </button>
                        );
                      })
                    )}
                    <small>Choose a target to investigate its signals.</small>
                  </div>
                  <div className="kwcard">
                    <div className="kwhead">
                      <h3>Data sources</h3>
                      <button
                        onClick={() => {
                          if (managed) global();
                          navigate("checks");
                        }}
                        disabled={!!tenant}
                      >
                        Health ↗
                      </button>
                    </div>
                    {(
                      [
                        ["VictoriaMetrics", up],
                        ["Loki", logs],
                        ["Alert series", snap?.alerts],
                      ] as const
                    ).map(([label, result]) => (
                      <div className="kwsource" key={label}>
                        <span>{label}</span>
                        <span
                          className={
                            result === null
                              ? "kwwarn"
                              : result?.length
                                ? "kwok"
                                : ""
                          }
                        >
                          {focus && !focus.targets.length
                            ? "No linked targets"
                            : result === undefined
                              ? "Reading…"
                              : result === null
                                ? "Unavailable"
                                : result.length
                                  ? "Connected"
                                  : "No series"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
            {chat && (
              <div className="kwchat">
                <div className="kwhead">
                  <span className="kwsignal">
                    ✦ &nbsp; READ-ONLY · LOCAL EVIDENCE
                  </span>
                  <button
                    disabled={busy}
                    onClick={() => {
                      remember([]);
                      pick("");
                      edit("");
                    }}
                  >
                    Clear chat
                  </button>
                </div>
                {!turns.length && !busy && (
                  <>
                    <h3>Explore metrics and logs together</h3>
                    <p>
                      Ask about scrape availability, log counts, error patterns
                      or firing alerts. Follow up with another time range. Ask
                      for a likely cause and a verification step. Local AI uses
                      selected counts when enabled.
                    </p>
                    {suggestions}
                  </>
                )}
                <div aria-live="polite">
                  {turns.map((turn, i) => (
                    <Answer key={i} turn={turn} />
                  ))}
                  {busy && <p>Reviewing VictoriaMetrics and Loki evidence…</p>}
                  {turns.length > 0 && !busy && (
                    <div className="promptrow">
                      {[
                        "Show log counts",
                        "Check scrape health",
                        "Any firing alerts?",
                      ].map((q) => (
                        <button key={q} onClick={() => void ask(q)}>
                          {q}
                        </button>
                      ))}
                    </div>
                  )}
                  <div ref={bottom} />
                </div>
                <div className="kwcompose">
                  <select
                    aria-label="Target"
                    value={scope}
                    onChange={(e) => pick(e.target.value)}
                  >
                    <option value="">
                      {focus ? "All linked targets" : "All targets"}
                    </option>
                    {Array.from(
                      new Set([...targets, ...(scope ? [scope] : [])]),
                    ).map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                  {composer}
                  <small>
                    Local session · Last 12 exchanges · Cloud requires
                    confirmation · Never enter credentials
                  </small>
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
            {admin && tab === "discovery" && (
              <div className="ns">
                <div className="kwcard">
                  <strong>Workspace service catalog</strong>
                  <p>
                    For customer discovery, select a customer in the sidebar or
                    open Customers.
                  </p>
                  <button onClick={() => go("customers")}>
                    Open customers
                  </button>
                </div>
              </div>
            )}
            {tab === "monitor-alerts" && (
              <p>
                Grafana Alerting · Workspace rules and contact points. Katvero
                does not edit or silence rules.
              </p>
            )}
            {children}
          </>
        )}
      </div>
    </div>
  );
}
