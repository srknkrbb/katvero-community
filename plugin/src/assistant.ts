import type { Snapshot, Context, Result } from "./evidence";
export const officeAPI =
  "/api/plugins/katvero-signalbrief-app/resources/api/office/";
export type Insight = {
  Provider?: string;
  Hypothesis: string;
  Recommendation: string;
};
export function observations(question: string, s: Snapshot, ctx: Context) {
  const select = (v: Result) =>
    v?.filter(
      (e) =>
        !ctx.target ||
        e.name === ctx.target ||
        e.name.endsWith(" · " + ctx.target),
    );
  const sum = (v: Result) =>
    select(v)?.reduce((n, e) => n + e.value, 0) ?? null;
  const up = select(s.up),
    dips = select(s.failures),
    errors = select(s.errors);
  const bad = new Set(errors?.filter((e) => e.value > 0).map((e) => e.name));
  const hosts = Array.from(
    new Set(
      (s.instances || [])
        .filter(
          (v) => v.startsWith("kvc:") && (!ctx.target || ctx.target === v),
        )
        .map((v) => v.split(":").slice(0, 3).join(":") + ":system"),
    ),
  );
  const reading = (value?: Result) => {
    const row = value?.find((v) => v.name === hosts[0]);
    return hosts.length === 1 && row ? Math.round(row.value) : null;
  };
  return {
    CollectorCPUPercent: reading(s.cpu),
    CollectorAvailableMiB: reading(s.memory),
    ApplicationEvents: reading(s.events),
    ApplicationErrors:
      reading(s.appErrors) ??
      (reading(s.events) !== null && Array.isArray(s.appErrors) ? 0 : null),
    Question: question,
    Minutes: s.minutes,
    Targets: up?.length || null,
    DownNow: up?.length ? up.filter((e) => e.value === 0).length : null,
    HadOutage: dips?.length ? dips.filter((e) => e.value === 0).length : null,
    Firing: select(s.alerts)?.length ?? null,
    LogLines: sum(s.logs),
    ErrorLines: sum(s.errors),
    Refused: sum(s.refused),
    Timeouts: sum(s.timeouts),
    OutageWithErrors:
      dips?.length && errors
        ? dips.filter((e) => e.value === 0 && bad.has(e.name)).length
        : null,
  };
}
export async function analyze(
  text: string,
  s: Snapshot,
  ctx: Context,
): Promise<Insight | null> {
  const facts = observations(text, s, ctx);
  if (!facts.Targets && !facts.LogLines && !facts.Firing) return null;
  try {
    const r = await fetch(officeAPI + "analyze", {
      method: "POST",
      mode: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(facts),
      signal: AbortSignal.timeout(30000),
    });
    if (r.ok) {
      const a = await r.json();
      if (
        typeof a?.Hypothesis === "string" &&
        typeof a?.Recommendation === "string"
      )
        return a;
    }
  } catch {}
  return null;
}
