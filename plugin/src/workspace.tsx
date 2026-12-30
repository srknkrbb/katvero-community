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
  ["Operations", "ai-live", "Incidents", "bell"],
  ["Operations", "office", "Topology", "cube"],
  ["Assets", "planning", "Infrastructure", "cube"],
  ["Assets", "collectors", "Collectors", "database"],
  ["Assets", "msp", "Inventory", "database"],
  ["Assets", "discovery", "Discovery", "search"],
  ["Assets", "topology", "Connections", "share-alt"],
  ["Observability", "monitor-metrics", "Metrics", "graph-bar"],
  ["Observability", "monitor-logs", "Logs", "list-ul"],
  ["Observability", "monitor-alerts", "Alerts", "exclamation-triangle"],
  ["Automation", "policies", "Repair policies", "shield"],
  ["Automation", "history", "Change history", "history"],
  ["Administration", "credentials", "Credentials", "key-skeleton-alt"],
  ["Administration", "integrations", "Integrations", "plug"],
  ["Administration", "checks", "System health", "heart-rate"],
  ["Administration", "connections", "Setup", "cog"],
] as const;
export const screenKeys = new Set<string>(nav.map((x) => x[1]));
const restricted = [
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
            LOCAL AI ·{" "}
            {facts.Targets && facts.LogLines ? "Qwen3-4B" : "Partial evidence"}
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

export function Workspace({
  tenant,
  tab,
  go,
  admin,
  name,
  children,
}: {
  tenant?: Plan;
  tab: string;
  go: Go;
  admin: boolean;
  name: string;
  children: React.ReactNode;
}) {
  const [data, set] = React.useState<Snapshot>();
  const [minutes, period] = React.useState<Scope>(15);
  const [turns, remember] = React.useState<Turn[]>([]);
  const [draft, edit] = React.useState("");
  const [busy, wait] = React.useState(false);
  const [mobile, toggle] = React.useState(false);
  const [focus, setFocus] = React.useState<Focus | undefined>(() =>
    tenant ? tree(tenant)[0].focus : undefined,
  );
  const [blocked, block] = React.useState("");
  const epoch = React.useRef(0);
  const choose = React.useCallback((next?: Focus) => {
    epoch.current++;
    setFocus(next);
    pick("");
    set(undefined);
    remember([]);
    edit("");
    block("");
  }, []);
  const [scope, pick] = React.useState("");
  const [refresh, reload] = React.useState(0);
  const input = React.useRef<HTMLInputElement>(null);
  const bottom = React.useRef<HTMLDivElement>(null);
  const visible = nav.filter(([, id]) =>
    tenant
      ? ["chat", "planning"].includes(id)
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
  const active = !denied && (overview || chat);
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
        const snap = tenant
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
      const result =
        tenant || (admin && collectorScope)
          ? await customerEvidence(focus, ctx.minutes)
          : await collect(ctx.minutes, focus?.targets);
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
          ? await analyze(text, result, ctx)
          : undefined;
      if (epoch.current !== turnEpoch) return;
      if (focus && !(await valid(focus))) {
        if (epoch.current === turnEpoch)
          block("Scope changed or unavailable. Reselect in Infrastructure.");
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
  const composer = (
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
        <div className="kwname">
          <Icon name="cube" />
          {name || "Workspace"}
        </div>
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
        {active && focus && (
          <div className="infScope">
            <b>{focus.path}</b>
            <span>
              {focus.level} · {focus.targets.length} linked
            </span>
            <button onClick={() => navigate("planning")}>Change scope</button>
            <button
              disabled={busy}
              onClick={() => choose(tenant ? tree(tenant)[0].focus : undefined)}
            >
              {tenant ? "All customer targets" : "Use entire workspace"}
            </button>
          </div>
        )}
        {active && focus && (!focus.targets.length || blocked) && (
          <p role="status">
            {blocked ||
              "No linked targets in this scope. Link a device or service in Infrastructure to ask a question."}
          </p>
        )}
        {!selected ? (
          <p>This page is unavailable for your role.</p>
        ) : tab === "collectors" && admin && !tenant ? (
          <Collectors />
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
              focus={focus}
              choose={choose}
              ask={() => navigate("chat")}
            />
          )
        ) : active ? (
          <div className="kwbody">
            {overview && (
              <>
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
                        {!snap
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
                      <button onClick={() => navigate("checks")}>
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
                          {result === undefined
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
                    Local session · Last 12 exchanges · No cloud inference ·
                    Never enter credentials
                  </small>
                </div>
              </div>
            )}
          </div>
        ) : (
          children
        )}
      </div>
    </div>
  );
}
