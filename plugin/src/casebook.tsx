// SPDX-License-Identifier: AGPL-3.0-only
import * as React from "react";
import { Plan, tree } from "./infrastructure";
import { Snapshot } from "./evidence";
import { request } from "./networks";
import { Repairs } from "./repairs";

type History = {
  Sequence: number;
  At: number;
  Actor: string;
  Status: string;
  Note: string;
};
type Item = {
  ID: string;
  At: number;
  Customer: string;
  Target: string;
  Tip: string;
  Source: string;
  Severity: string;
  Mode: string;
  Signal: string;
  Evidence: string;
  Cleared: number;
  State: string;
  Events?: History[];
};
type Book = {
  Targets: Record<string, { Customer: string; Target: string }>;
  Items: Item[];
  More: boolean;
  Rehearsal: boolean;
};
const status = (i: Item) => i.Events?.[0]?.Status || "Open";
const stamp = (n: number) => new Date(n * 1000).toLocaleString("en-GB");
const same = (a: Item, b: Item) =>
  a.Target === b.Target &&
  a.Customer === b.Customer &&
  a.Signal &&
  a.Signal === b.Signal &&
  a.ID !== b.ID &&
  (a.State === "lab-only") === (b.State === "lab-only");
function facts(i: Item) {
  try {
    return Object.entries(JSON.parse(i.Evidence))
      .filter(([k, v]) => k !== "Minutes" && typeof v === "number")
      .map(([k, v]) => k.replace(/([a-z])([A-Z])/g, "$1 $2") + " " + v)
      .join(" · ");
  } catch {
    return "";
  }
}
export function Desk({
  plan,
  customer,
  brief,
  go,
  refresh,
  snap,
  focus,
  investigate,
}: {
  plan: Plan;
  customer: string;
  brief: boolean;
  go: (id: string) => void;
  refresh: number;
  snap?: Snapshot;
  focus?: string[];
  investigate?: (target: string, route: string) => void;
}) {
  const [failed, fail] = React.useState(false);
  const [book, show] = React.useState<Book>(),
    [id, pick] = React.useState(""),
    [filter, choose] = React.useState("Active"),
    [query, find] = React.useState(""),
    [note, edit] = React.useState(""),
    [err, warn] = React.useState(""),
    [tick, reload] = React.useState(0),
    [busy, wait] = React.useState(false);
  const rev = plan.Revision;
  const [rules, setRules] = React.useState<
    {
      labels?: Record<string, string>;
      isPaused?: boolean;
      notification_settings?: { receiver: string };
    }[]
  >();
  React.useEffect(() => {
    if (brief) return;
    let live = true;
    fetch("/api/v1/provisioning/alert-rules", { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const x = await r.json();
        if (live && Array.isArray(x)) setRules(x);
      })
      .catch(() => {
        if (live) setRules(undefined);
      });
    return () => {
      live = false;
    };
  }, [brief, tick, refresh, rev]);
  React.useEffect(() => {
    let live = true,
      loading = false;
    const load = async () => {
      if (document.hidden || loading) return;
      loading = true;
      try {
        const b = await request<Book>("operations", {
          Action: "cases",
          Customer: customer,
          Revision: rev,
        });
        if (live) {
          show(b);
          fail(false);
        }
      } catch {
        if (live) {
          show(undefined);
          fail(true);
        }
      } finally {
        loading = false;
      }
    };
    void load();
    const t = setInterval(load, 30000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [customer, rev, tick, refresh]);
  const items = (book?.Items || []).filter(
    (i) => !brief || !focus || focus.includes(i.Target),
  );
  const active = items.filter((i) => status(i) !== "Closed");
  const now = Date.now() / 1000;
  const recent = (at: number) => at <= now && at > now - 86400;
  const day = items.filter((i) => recent(i.At));
  const closed = items.filter(
    (i) =>
      i.State !== "lab-only" &&
      status(i) === "Closed" &&
      recent(i.Events![0].At) &&
      i.Events![0].At >= i.At,
  );
  const oldest = active
    .filter((i) => i.State !== "lab-only" && i.At <= now)
    .sort((a, b) => a.At - b.At)[0];
  const minutesToClose = closed.length
    ? Math.round(
        closed.reduce((sum, i) => sum + i.Events![0].At - i.At, 0) /
          60 /
          closed.length,
      )
    : null;
  const rows = items.filter(
    (i) =>
      (filter === "All" ||
        (filter === "Active"
          ? status(i) !== "Closed"
          : status(i) === filter)) &&
      [i.Customer, i.Target, i.Signal, i.Severity, i.ID, i.Tip]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const [draftSequence, lock] = React.useState<number>();
  const current = id ? rows.find((i) => i.ID === id) : rows[0];
  React.useEffect(() => {
    edit("");
    lock(undefined);
    warn("");
  }, [current?.ID]);
  const conflict =
    !!note &&
    draftSequence !== undefined &&
    draftSequence !== (current?.Events?.[0]?.Sequence || 0);
  async function save(i: Item, Status: string) {
    if (conflict || busy) return;
    wait(true);
    warn("");
    try {
      await request("operations", {
        Action: "review",
        Customer: i.Customer,
        Target: i.Target,
        Revision: rev,
        Profile: "service",
        Change: {
          ID: i.ID,
          Sequence: i.Events?.[0]?.Sequence || 0,
          Note: note,
          Status,
        },
      });
      edit("");
      choose("All");
      pick(i.ID);
      reload((t) => t + 1);
    } catch {
      warn(
        "Review not saved. Check access, refresh the case and omit credentials or links.",
      );
    } finally {
      wait(false);
    }
  }
  const cases = book ? (
    <>
      <div className="line">
        <div>
          <small className="kwsignal">
            {brief
              ? "DAILY BRIEFING  /  LAST 24 HOURS"
              : "INCIDENT CENTER  /  OPERATOR QUEUE"}
          </small>
          <h3 style={{ marginTop: 7 }}>
            {active.length} active ·{" "}
            {active.filter((i) => i.Severity === "critical").length} critical ·{" "}
            {day.length} new in 24h
          </h3>
          <small>
            {active.filter((i) => status(i) === "Open").length} unassigned ·{" "}
            {active.filter((i) => i.Cleared).length} recovered signals awaiting
            review · {items.filter((i) => i.State === "lab-only").length} lab
            records included
          </small>
        </div>
        <button
          className="accent"
          onClick={() => (brief ? go("ai-live") : reload((t) => t + 1))}
        >
          {brief ? "Review incidents →" : "Refresh inbox"}
        </button>
      </div>
      {book.More && (
        <p role="alert">
          Latest 250 notifications only. Totals may be incomplete.
        </p>
      )}
    </>
  ) : !failed ? (
    <p role="status">Loading incident history…</p>
  ) : (
    <p role="status">
      Inbox not available yet.{" "}
      <button onClick={() => reload((t) => t + 1)}>Retry</button>
    </p>
  );
  if (!book) return <div className="ns kwcard">{cases}</div>;
  if (brief)
    return (
      <div className="ns">
        <section className="kwcard">
          {cases}
          {book && (
            <p>
              Excluding lab records · {closed.length} closed in 24h · Mean time
              from first signal to closure{" "}
              {minutesToClose === null ? "—" : minutesToClose + " min"} · Oldest
              active {oldest ? stamp(oldest.At) : "—"}
            </p>
          )}
          {active.length > 0 && (
            <p>
              Next review ·{" "}
              {
                [...active].sort(
                  (a, b) =>
                    Number(b.Severity === "critical") -
                    Number(a.Severity === "critical"),
                )[0].Target
              }{" "}
              ·{" "}
              {
                active.filter(
                  (i) => i.State === "pending" || i.State === "unknown",
                ).length
              }{" "}
              pending or uncertain deliveries
            </p>
          )}
        </section>
      </div>
    );
  return (
    <div className="ns kwbody">
      <section className="kwcard">
        {cases}
        <div className="line">
          <input
            aria-label="Search cases"
            placeholder="Search target, signal or case"
            value={query}
            onChange={(e) => {
              pick("");
              find(e.target.value);
              edit("");
            }}
          />
          <select
            aria-label="Case status"
            value={filter}
            onChange={(e) => {
              pick("");
              choose(e.target.value);
              edit("");
            }}
          >
            {["Active", "Open", "Investigating", "Closed", "All"].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <button onClick={() => go("monitor-alerts")}>
            Live alert series · {snap?.alerts?.length ?? "—"}
          </button>
        </div>
        <details>
          <summary>
            Monitoring coverage · {Object.keys(book?.Targets || {}).length}{" "}
            linked targets
          </summary>
          {!rules && (
            <p>Grafana rule list unavailable. Check operator permissions.</p>
          )}
          {rules &&
            Object.entries(book?.Targets || {}).map(([key, t]) => {
              const linked = rules.filter(
                (r) =>
                  r.labels?.katvero_scope === key &&
                  r.labels.instance === t.Target,
              );
              const enabled = linked.filter((r) => r.isPaused !== true);
              return (
                <div className="line" key={key}>
                  <span>
                    {t.Customer} / {t.Target}
                  </span>
                  <small>
                    {enabled.length} enabled · {linked.length - enabled.length}{" "}
                    paused ·{" "}
                    {
                      enabled.filter(
                        (r) =>
                          r.notification_settings?.receiver === "Katvero AI",
                      ).length
                    }{" "}
                    directly routed to AI
                  </small>
                  {customer && (
                    <button
                      onClick={() => {
                        sessionStorage.setItem(
                          "katvero.review",
                          JSON.stringify(t),
                        );
                        go("rules");
                      }}
                    >
                      Review rules
                    </button>
                  )}
                </div>
              );
            })}
        </details>
        <small>
          Katvero webhook cases only. Closing a case never silences a Grafana
          rule. Missing recovery signals do not confirm an outage.
        </small>
      </section>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,360px),1fr))",
          gap: 16,
          alignItems: "start",
        }}
      >
        <section
          className="kwcard"
          style={{ maxHeight: "68vh", overflowY: "auto" }}
        >
          <h3>Cases · {rows.length}</h3>
          {book && !rows.length && (
            <p>No matching cases. Check alert routing and filters.</p>
          )}
          {rows.map((i) => (
            <button
              key={i.ID}
              style={{
                width: "100%",
                textAlign: "left",
                marginBottom: 8,
                borderColor: current === i ? "#66e5ca" : undefined,
              }}
              onClick={() => {
                pick(i.ID);
                edit("");
                warn("");
              }}
            >
              <small>
                {i.Customer} · {stamp(i.At)}
              </small>
              <h4>
                {i.Target} · {i.Signal || "Notification"}
              </h4>
              <span
                style={{
                  color: i.Severity === "critical" ? "#ff8787" : "#80e8ce",
                }}
              >
                {i.Severity} · {status(i)}
              </span>{" "}
              · {i.State}
            </button>
          ))}
        </section>
        {current && (
          <section key={current.ID} className="kwcard">
            <small>
              {current.Customer} / {current.Target} · #{current.ID.slice(0, 8)}
            </small>
            <h3>
              {current.Signal || "Incident"} · {current.Mode} ·{" "}
              {status(current)}
            </h3>
            <p>
              {current.Source || "Analysis pending"} · {current.Tip}
            </p>
            {current.Evidence && <Replay key={current.ID} item={current} />}
            <h4>Evidence at analysis · preceding 15 min</h4>
            <p>
              {facts(current) ||
                "No archived sample. Check current observations."}
            </p>
            <small>
              {current.Cleared
                ? "Recovery received " + stamp(current.Cleared)
                : "Recovery unconfirmed"}{" "}
              · Delivery {current.State}
            </small>
            <div className="line">
              <button
                onClick={() => {
                  sessionStorage.setItem(
                    "katvero.review",
                    JSON.stringify({
                      Customer: current.Customer,
                      Target: current.Target,
                      Case: current.ID,
                    }),
                  );
                  go("ansible");
                }}
                disabled={!customer}
              >
                Review automation
              </button>
              {investigate &&
              book?.Targets &&
              Object.values(book.Targets).some(
                (x) =>
                  x.Target === current.Target &&
                  x.Customer === current.Customer,
              ) ? (
                <>
                  <button
                    onClick={() => investigate(current.Target, "monitor-logs")}
                  >
                    Target logs
                  </button>
                  <button onClick={() => investigate(current.Target, "chat")}>
                    Ask about this target
                  </button>
                </>
              ) : (
                <small>
                  Select the mapped customer to investigate this target.
                </small>
              )}
            </div>
            <h4>Operator review</h4>
            {conflict && (
              <p role="alert">
                Another review changed this case. Read the updated history
                before saving.{" "}
                <button
                  onClick={() => lock(current.Events?.[0]?.Sequence || 0)}
                >
                  Keep draft against latest review
                </button>
              </p>
            )}
            <input
              style={{ width: "100%" }}
              aria-label="Resolution note"
              placeholder="Diagnosis and outcome · no secrets"
              maxLength={400}
              value={note}
              disabled={busy}
              onChange={(e) => {
                pick(current.ID);
                if (!note) lock(current.Events?.[0]?.Sequence || 0);
                edit(e.target.value);
              }}
            />
            <div className="line">
              <button
                className="accent"
                disabled={
                  busy ||
                  conflict ||
                  (status(current) === "Investigating" && !note.trim())
                }
                onClick={() =>
                  void save(
                    current,
                    status(current) === "Open"
                      ? "Investigating"
                      : status(current) === "Closed"
                        ? "Open"
                        : "Closed",
                  )
                }
              >
                {status(current) === "Open"
                  ? "Assign to me"
                  : status(current) === "Closed"
                    ? "Reopen case"
                    : "Close with outcome"}
              </button>
            </div>
            {err && <p role="alert">{err}</p>}
            {current.Events?.map((e) => (
              <p key={e.Sequence}>
                <small>
                  {stamp(e.At)} · {e.Actor} · {e.Status}
                </small>
                <br />
                {e.Note}
              </p>
            ))}
            <details>
              <summary>Related cases · same target and signal</summary>
              {items
                .filter((i) => same(i, current))
                .map((i) => (
                  <p key={i.ID}>
                    {stamp(i.At)} · {status(i)} · {i.Events?.[0]?.Note || i.Tip}
                  </p>
                ))}
            </details>
            {book?.Rehearsal && current.Tip && (
              <Repairs
                key={current.ID}
                identity={{
                  Customer: current.Customer,
                  Target: current.Target,
                  Revision: rev,
                }}
                cases={[current]}
              />
            )}
          </section>
        )}
      </div>
    </div>
  );
}

export function Start({
  openCustomer,
  plan,
  customer,
  go,
  snap,
}: {
  plan: Plan;
  customer: string;
  go: (s: string) => void;
  snap?: Snapshot;
  openCustomer: (name: string) => void;
}) {
  const c = plan.Customers.find((x) => x.Name === customer);
  const targets = c
    ? tree({ Customers: [c], Revision: plan.Revision })[0]?.focus.targets || []
    : [];
  const [count, set] = React.useState<number>();
  React.useEffect(() => {
    let alive = true;
    set(undefined);
    if (c?.GrafanaOrg)
      request<{ Org: number; State: string }[]>("collectors")
        .then((a) => {
          if (alive)
            set(
              a.filter((x) => x.Org === c.GrafanaOrg && x.State === "Online")
                .length,
            );
        })
        .catch(() => {
          if (alive) set(-1);
        });
    return () => {
      alive = false;
    };
  }, [c?.GrafanaOrg]);
  const steps: [string, string, boolean, string][] = [
    ["Customer", "customers", !!c, "Create or select a customer"],
    [
      "Access",
      "planning",
      !!c?.GrafanaOrg,
      "Bind a dedicated Grafana organization",
    ],
    [
      "Collector",
      "collectors",
      (count ?? 0) > 0,
      count === -1
        ? "Collector check unavailable. Open Collectors to retry."
        : "Register a collector and confirm it is online",
    ],
    [
      "Network",
      "networks",
      !!c?.Networks?.length,
      "Add a private network for passive discovery",
    ],
    [
      "Inventory",
      "discovery",
      !!targets.length,
      "Link observed services to devices",
    ],
    [
      "Telemetry",
      "profiles",
      !!targets.length &&
        targets.every((t) =>
          snap?.up?.some((r) => r.name === t && r.value === 1),
        ),
      "Verify all linked targets in this scope",
    ],
  ];
  if (!c && plan.Customers.length)
    return (
      <section className="ns kwcard">
        <small className="kwsignal">CUSTOMER WORKSPACES</small>
        <div className="line">
          <h3>Choose where to investigate</h3>
          <button onClick={() => go("customers")}>Manage customers</button>
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit,minmax(min(230px,100%),1fr))",
            gap: 12,
          }}
        >
          {plan.Customers.map((x) => {
            const devices = x.Datacenters.flatMap((dc) =>
              dc.Racks.flatMap((r) => r.Devices),
            ).length;
            const linked = new Set(
              tree({ Revision: plan.Revision, Customers: [x] })[0].focus
                .targets,
            ).size;
            return (
              <button
                key={x.Name}
                onClick={() => openCustomer(x.Name)}
                style={{
                  textAlign: "left",
                  height: "auto",
                  whiteSpace: "normal",
                  padding: 16,
                  overflowWrap: "anywhere",
                }}
              >
                <strong>{x.Name} →</strong>
                <p>
                  {x.Datacenters.length}{" "}
                  {x.Datacenters.length === 1 ? "site" : "sites"} · {devices}{" "}
                  {devices === 1 ? "device" : "devices"} · {linked}{" "}
                  {linked === 1 ? "target" : "targets"}
                </p>
                <small>
                  {!x.GrafanaOrg
                    ? "Organization required"
                    : !linked
                      ? "Link first target"
                      : "Review coverage"}
                </small>
              </button>
            );
          })}
        </div>
      </section>
    );
  const next = steps.find((s) => !s[2]);
  const done = steps.filter((s) => s[2]).length;
  return (
    <section className="ns">
      <div className="kwcard">
        {next && (
          <div className="line">
            <span>Next · {next[3]}</span>
            <button className="accent" onClick={() => go(next[1])}>
              {next[0]} →
            </button>
          </div>
        )}
        <details open={!c && !plan.Customers.length}>
          <summary>
            Getting started · {done}/{steps.length} setup checks met ·{" "}
            {targets.length} linked targets
          </summary>
          {steps.map(([label, route, ok, help], i) => (
            <div className="line" key={route}>
              <span>
                {ok ? "✓" : i + 1} · {label} · {help}
              </span>
              <button disabled={!c && i > 0} onClick={() => go(route)}>
                Open →
              </button>
            </div>
          ))}
          <button onClick={() => go("rules")} disabled={!targets.length}>
            Review routing &amp; alert rules
          </button>
        </details>
      </div>
    </section>
  );
}

function Replay({ item }: { item: Item }) {
  const [text, show] = React.useState(""),
    [busy, wait] = React.useState(false);
  async function analyze() {
    wait(true);
    try {
      const answer = await request<{
        Hypothesis: string;
        Recommendation: string;
      }>("analyze", JSON.parse(item.Evidence));
      show([answer.Hypothesis, answer.Recommendation].join(" "));
    } catch {
      show(
        "Local model busy or unavailable. Original evidence and delivery are unchanged.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <div className="line">
      <button disabled={busy} onClick={() => void analyze()}>
        {busy ? "Analyzing locally…" : "Reassess archived evidence"}
      </button>
      <small>Local AI only · no email, no changes</small>
      {text && <p role="status">{text}</p>}
    </div>
  );
}
