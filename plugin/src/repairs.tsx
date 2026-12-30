// SPDX-License-Identifier: AGPL-3.0-only
import * as React from "react";
import { request } from "./networks";

type Case = {
  ID: string;
  Tip: string;
  Source: string;
  At: number;
  State: string;
};
type Event = {
  setting: string;
  run: string;
  state: string;
  stamp: number;
  before: string;
  after: string;
  actor: string;
  reason: string;
  version: string;
};
type Catalog = {
  managed?: boolean;
  version: string;
  catalog: Record<string, [string, string]>;
  events: Event[];
  error?: string;
  suggestion?: string;
};
type Input = {
  initialId?: string;
  identity: { Customer: string; Revision: number; Target: string };
  cases: Case[];
};
export function Repairs({ identity, cases, initialId }: Input) {
  const [id, select] = React.useState(initialId || "");
  const ready = cases.filter((c) => c.Tip && c.State !== "analyzing");
  const current = id ? ready.find((c) => c.ID === id) : ready[0];
  return (
    <section className="kwcard">
      <div className="line">
        <div>
          <small style={{ color: "#68e0c7" }}>
            ISOLATED LAB · LOCALHOST ONLY
          </small>
          <h3>Intervention catalog</h3>
        </div>
        {current && (
          <select
            aria-label="Incident"
            value={current.ID}
            onChange={(e) => select(e.target.value)}
          >
            {ready.map((c) => (
              <option key={c.ID} value={c.ID}>
                {new Date(c.At * 1000).toLocaleString()} · {c.ID.slice(0, 8)}
              </option>
            ))}
          </select>
        )}
      </div>
      {current ? (
        <Workflow key={current.ID} identity={identity} incident={current} />
      ) : (
        <p>
          No matching recent case. Open Incident center for the full review
          arrives.
        </p>
      )}
    </section>
  );
}
function Workflow({
  identity,
  incident,
}: {
  identity: Input["identity"];
  incident: Case;
}) {
  const [view, set] = React.useState<Catalog>(),
    [selected, pick] = React.useState("route"),
    [drill, simulateFault] = React.useState(false),
    [busy, wait] = React.useState(""),
    [error, warn] = React.useState(""),
    [suggestion, suggest] = React.useState("");
  const seq = React.useRef(0);
  const last = view?.events[0],
    state = last?.state || "Ready";
  const locked = [
    "Simulated",
    "Approved",
    "Applied",
    "Applying",
    "Restoring",
    "Recovery required",
  ].includes(state);
  const key = locked && last ? last.setting : selected;
  const fault = locked ? !!last?.run.startsWith("drill-") : drill;
  const entry = view?.catalog[key];
  async function call(Command: string) {
    const ticket = ++seq.current;
    wait(Command);
    warn("");
    try {
      const result = await request<Catalog>("operations", {
        ...identity,
        Profile: "service",
        Action: "repair",
        Repair: {
          Command,
          Case: incident.ID,
          Setting: key,
          Drill: fault,
          Build: view?.version || "",
          Run: last?.run || "",
        },
      });
      if (seq.current !== ticket) return;
      if (result.error) {
        warn(result.error);
        return;
      }
      if (Command === "suggest") {
        const name = result.suggestion || "none";
        suggest(name);
        if (view?.catalog[name]) pick(name);
        return;
      }
      set(result);
      if (result.events[0]) {
        pick(result.events[0].setting);
        simulateFault(result.events[0].run.startsWith("drill-"));
      }
    } catch {
      if (seq.current === ticket)
        warn("Request unavailable. Refresh the timeline before retrying.");
    } finally {
      if (seq.current === ticket) wait("");
    }
  }
  React.useEffect(() => {
    void call("inspect");
    return () => {
      seq.current++;
    };
  }, []);
  const button = (op: string, text: string, primary = false) => (
    <button
      className={primary ? "accent" : ""}
      disabled={!!busy}
      onClick={() => void call(op)}
    >
      {text}
    </button>
  );
  return (
    <>
      <p>
        <strong>{incident.Source}</strong> · {incident.Tip}
      </p>
      <small>
        {view?.managed
          ? "Managed lab · Nginx readiness file. A different administrator must approve and apply. Rollback removes the file."
          : "Only a disposable replica changes. The linked device supplies context. Restoring the initial state recreates the original lab fault."}
      </small>
      {error && <p role="alert">{error}</p>}
      <div className="line">
        <strong role="status">{busy ? "Working · " + busy : state}</strong>
        {button("inspect", "Refresh timeline")}
      </div>
      {view && entry && (
        <>
          <div className="line">
            <label>
              Playbook
              <br />
              <select
                aria-label="Playbook"
                disabled={locked || !!busy}
                value={key}
                onChange={(e) => pick(e.target.value)}
              >
                {Object.entries(view.catalog).map(([k, [label]]) => (
                  <option value={k} key={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {!locked && button("suggest", "Ask local AI to select")}
            <label>
              Health test
              <br />
              <select
                aria-label="Health test"
                disabled={locked || !!busy}
                value={fault ? "fault" : "normal"}
                onChange={(e) => simulateFault(e.target.value === "fault")}
              >
                <option value="normal">Standard</option>
                <option value="fault">Force post-check failure</option>
              </select>
            </label>
          </div>
          {suggestion && (
            <p>
              Local AI ·{" "}
              {view.catalog[suggestion]?.[0] ||
                "No matching exercise. Review the catalog manually."}
            </p>
          )}
          <p>
            <strong>Expected result</strong> · {entry[1]}
          </p>
          <small>
            One local configuration file · disabled → enabled · build{" "}
            {view.version.slice(0, 10)} · automatic restore on failed health
            check
          </small>
          {last && (
            <p>
              Before · {last.before || "—"}
              <br />
              After · {last.after || "—"}
              <br />
              {last.reason}
            </p>
          )}
          <div className="line">
            {!locked && button("simulate", "Simulate intervention", true)}
            {state === "Simulated" && (
              <>
                {button("reject", "Reject")}
                {button("approve", "Approve simulation", true)}
              </>
            )}
            {state === "Approved" &&
              button(
                "apply",
                view?.managed
                  ? "Apply to managed Nginx"
                  : "Apply to lab replica",
                true,
              )}
            {state === "Applied" &&
              button("rollback", "Restore previous state")}
            {state === "Recovery required" && button("retry", "Retry recovery")}
            {["Approved", "Simulated"].includes(state) &&
              button("simulate", "Repeat simulation")}
          </div>
          {!!view.events.length && (
            <details open>
              <summary>
                Case timeline · {view.events.length} recent events
              </summary>
              {view.events.map((e, i) => (
                <div className="line" key={i}>
                  <div>
                    <strong>{e.state}</strong> · {view.catalog[e.setting]?.[0]}
                    <br />
                    <small>
                      {new Date(e.stamp * 1000).toLocaleString()} · {e.actor} ·{" "}
                      {e.run.slice(0, 14)} · {e.version.slice(0, 10)}
                    </small>
                  </div>
                  <div>
                    {e.before} {e.after ? "→ " + e.after : ""}
                    <br />
                    <small>{e.reason}</small>
                  </div>
                </div>
              ))}
            </details>
          )}
        </>
      )}
    </>
  );
}
