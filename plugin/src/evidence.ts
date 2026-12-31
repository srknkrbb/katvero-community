// Read-only queries. Neither user text nor raw log messages leave this module as query parameters.
export type Entry = { name: string; value: number; at: number };
export type Result = Entry[] | null;
export type Scope = 15 | 60 | 360 | 1440;
type Vector = { metric: Record<string, string>; value: [number, string] };
const path = "/api/datasources/proxy/uid/";
export function queries(minutes: Scope, instances?: string[]) {
  if (
    instances &&
    (!instances.length ||
      instances.some((v) => !/^[a-zA-Z0-9_.:\[\]-]{1,160}$/.test(v)))
  )
    throw Error("Missing or invalid target");
  const selector = instances
    ? instances.length === 1
      ? "instance=" + JSON.stringify(instances[0])
      : "instance=~" +
        JSON.stringify(
          instances
            .map((v) => v.replace(/[.\[\]]/g, (c) => "\\" + c))
            .join("|"),
        )
    : "";
  const suffix = selector ? "," + selector : "";
  const logs = '{job="katvero"' + suffix + "}";
  const up = selector ? "up{" + selector + "}" : "up";
  return {
    up,
    alerts: 'ALERTS{alertstate="firing"' + suffix + "}",
    failures: "min_over_time(" + up + "[" + minutes + "m])",
    logs:
      "sum by (instance) (count_over_time(" + logs + " [" + minutes + "m]))",
    refused:
      "sum by (instance) (count_over_time(" +
      logs +
      ' |~ "(?i)connection refused|econnrefused" [' +
      minutes +
      "m]))",
    timeouts:
      "sum by (instance) (count_over_time(" +
      logs +
      ' |~ "(?i)timeout|timed out" [' +
      minutes +
      "m]))",
    errors:
      "sum by (instance) (count_over_time(" +
      logs +
      ' |~ "(?i)error|failed|failure|fatal|scrape down|timeout|timed out|connection refused|econnrefused" [' +
      minutes +
      "m]))",
  };
}
export type Source = keyof ReturnType<typeof queries>;
export type Snapshot = Record<Source, Result> & {
  cpu?: Result;
  memory?: Result;
  events?: Result;
  appErrors?: Result;
  expressions?: Record<Source, string> &
    Partial<Record<"cpu" | "memory" | "events" | "appErrors", string>>;
  instances?: string[];
  previous?: Snapshot;
  time: number;
  minutes: Scope;
};
export async function collect(
  minutes: Scope,
  instances?: string[],
  time = Date.now(),
): Promise<Snapshot> {
  const expressions = queries(minutes, instances);
  async function read(key: Source): Promise<Result> {
    const loki = ["logs", "errors", "refused", "timeouts"].includes(key);
    const url =
      path +
      (loki ? "loki/loki/api/v1/query" : "victoria_metrics/api/v1/query");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const q = new URLSearchParams({
        query: expressions[key],
        time: String(Math.floor(time / 1000)),
      });
      const response = await fetch(url + "?" + q, {
        signal: controller.signal,
        cache: "no-store",
        mode: "same-origin",
        credentials: "same-origin",
      });
      if (!response.ok) return null;
      const body = await response.json();
      if (
        body.status !== "success" ||
        body.data?.resultType !== "vector" ||
        !Array.isArray(body.data.result)
      )
        return null;
      return body.data.result
        .filter(
          (item: Vector) =>
            !instances || instances.includes(item.metric.instance),
        )
        .map((item: Vector) => {
          const m = item.metric;
          const name = m.instance || m.host || m.job || "Unlabelled";
          const value = Number(item.value[1]);
          if (!Number.isFinite(value)) throw new Error("No data");
          return {
            name:
              key === "alerts" ? (m.alertname || "Alert") + " · " + name : name,
            value,
            at: item.value[0],
          };
        });
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  const [up, alerts, failures, logs, refused, timeouts, errors] =
    await Promise.all((Object.keys(expressions) as Source[]).map(read));
  return {
    time,
    instances,
    minutes,
    up,
    alerts,
    failures,
    logs,
    refused,
    timeouts,
    errors,
  };
}
const total = (v: Entry[]) => v.reduce((sum, e) => sum + e.value, 0);
export function count(v: Result) {
  return v === null ? "—" : total(v).toLocaleString("en-US");
}
export const duration = (m: Scope) =>
  m === 15
    ? "15 min"
    : m === 60
      ? "1 hour"
      : m === 360
        ? "6 hours"
        : "24 hours";
export type Intent =
  "health" | "logs" | "errors" | "alerts" | "metrics" | "help";
export type Context = { minutes: Scope; intent: Intent; target: string };
export const initial: Context = { minutes: 15, intent: "health", target: "" };
export function parse(text: string, last: Context, targets: string[]): Context {
  const question = text.toLowerCase().replaceAll("ı", "i");
  const tokens = question
    .split(/[^a-z0-9_.:-]+/)
    .map((v) => v.replace(/\.$/, ""));
  const exact = targets.find((t) => tokens.includes(t.toLowerCase()));
  const candidates = targets.filter(
    (t) =>
      t.startsWith("kvc:") && tokens.includes(t.split(":").slice(3).join(":")),
  );
  const match = exact || (candidates.length === 1 ? candidates[0] : undefined);
  const s = match
    ? question.replace(
        exact ? match.toLowerCase() : match.split(":").slice(3).join(":"),
        "",
      )
    : question;
  const period = s.match(
    /\b(15|60|1|6|24)\s*(min(?:ute)?s?|m|dk|dakika|h(?:ou)?rs?|hours?|h|saat)\b/,
  );
  const minutes: Scope = /yesterday|last day|past day|son gün/.test(s)
    ? 1440
    : /last hour|past hour|son saat/.test(s)
      ? 60
      : period
        ? (
            { "15": 15, "60": 60, "1": 60, "6": 360, "24": 1440 } as Record<
              string,
              Scope
            >
          )[period[1]]
        : last.minutes;
  const target =
    match || (/all targets|everyone|tümü|hepsi/.test(s) ? "" : last.target);
  const intent: Intent =
    /delete|restart|shutdown|reboot|sil\b|kapat|başlat|disk|yesterday|\b\d+\s*(days?|weeks?|gün)\b/.test(
      s,
    )
      ? "help"
      : /cpu|memory|ram\b|bellek|işlemci/.test(s)
        ? targets.some((t) => t.startsWith("kvc:"))
          ? "metrics"
          : "help"
        : /health|status|durum|sağl|overview|summary|özet/.test(s)
          ? "health"
          : /error|fail|timeout|hata|fatal/.test(s)
            ? "errors"
            : /log|event|kayıt|kayit/.test(s)
              ? "logs"
              : /alert|alarm|incident/.test(s)
                ? "alerts"
                : /metric|metrik|scrape|target|down|offline|available|uptime|kesinti|erişim/.test(
                      s,
                    )
                  ? "metrics"
                  : /problem|sorun|root cause|kök neden|neden|why|diagnos|recommend|öner|investigate|wrong|happen|anomal|troubleshoot/.test(
                        s,
                      )
                    ? "health"
                    : period ||
                        match ||
                        target !== last.target ||
                        minutes !== last.minutes
                      ? last.intent
                      : "help";
  const invalidWindow =
    (!period &&
      /\b\d+\s*(?:min|m\b|hour|h\b|dk|saat|dakika|second|sec)/.test(s)) ||
    (period && !(/^(15|60)$/.test(period[1]) === /^(m|d)/.test(period[2])));
  const unknownTarget = (s.match(/[a-z0-9_.-]+:\d+/g) || []).some(
    (v) => v !== target.toLowerCase(),
  );
  return {
    minutes,
    intent: invalidWindow || unknownTarget ? "help" : intent,
    target,
  };
}
export function explain(data: Snapshot, ctx: Context) {
  const filter = (v: Result) =>
    v === null
      ? null
      : v.filter(
          (e) =>
            !ctx.target ||
            e.name === ctx.target ||
            e.name.endsWith(" · " + ctx.target),
        );
  const up = filter(data.up),
    alerts = filter(data.alerts),
    logs = filter(data.logs),
    errors = filter(data.errors),
    fail = filter(data.failures);
  const list = (v: Entry[]) =>
    v
      .slice(0, 6)
      .map((e) => e.name)
      .join(", ") + (v.length > 6 ? " …" : "");
  const unavailable =
    "No current samples. Check the data source and target labels.";
  const down = up?.filter((e) => e.value === 0);
  const dips = fail?.filter((e) => e.value === 0);
  const status = !up?.length
    ? unavailable
    : up.filter((e) => e.value === 1).length +
      " of " +
      up.length +
      (up.length === 1 ? " target is up now." : " targets are up now.") +
      (down?.length ? " Down: " + list(down) + "." : "");
  const metrics = !fail?.length
    ? "No historical scrape samples."
    : dips?.length
      ? "Failed scrapes observed for " + list(dips) + "."
      : "No failed scrapes in the available samples.";
  const alarm =
    alerts === null
      ? "Alert query unavailable."
      : alerts.length
        ? alerts.length + " firing alert series: " + list(alerts) + "."
        : "No firing alert series returned.";
  const err =
    logs === null
      ? "Loki log query unavailable."
      : errors === null
        ? "Error query unavailable."
        : !logs?.length
          ? "No Katvero log samples to assess."
          : errors.length
            ? count(errors) +
              " matching error events. " +
              errors
                .slice(0, 5)
                .map((e) => e.name + " × " + e.value)
                .join(", ") +
              ". Review the matching logs."
            : "No matching error events in " + count(logs) + " log entries.";
  const volume =
    logs === null
      ? "Loki is unavailable."
      : !logs.length
        ? "No Katvero log streams returned."
        : count(logs) +
          " log entries. " +
          logs
            .slice(0, 6)
            .map((e) => e.name + " × " + e.value)
            .join(", ") +
          ".";
  const correlated = (dips || []).filter((t) =>
    errors?.some((e) => e.name === t.name),
  );
  const advice = correlated.length
    ? "Both signals appeared for " +
      list(correlated) +
      ". Check the exporter and its network path. Their timing alone does not establish a cause."
    : down?.length
      ? "Check whether the exporter is running and reachable from the collector."
      : "";
  const answers: Record<Intent, [string, Source[]]> = {
    health: [
      [status, metrics, alarm, err, advice].filter(Boolean).join(" "),
      ["up", "failures", "alerts", "logs", "errors"],
    ],
    metrics: [status + " " + metrics, ["up", "failures"]],
    alerts: [alarm, ["alerts"]],
    logs: [volume + " " + err, ["logs", "errors"]],
    errors: [err, ["errors", "logs"]],
    help: [
      "I can check scrape health, firing alerts, log volume and error patterns. Try “Any errors in the last hour?” or choose a target below. I cannot run actions or custom queries.",
      [],
    ],
  };
  return answers[ctx.intent];
}

export function compareWindows(s: Snapshot, target: string) {
  const prior = s.previous;
  if (
    !prior ||
    prior.minutes !== s.minutes ||
    prior.time !== s.time - 60000 * s.minutes
  )
    return [];
  function counts(snapshot: Snapshot) {
    const selected = (input: Result) =>
      input?.filter((e) => !target || e.name === target);
    const logs = selected(snapshot.logs),
      errors = selected(snapshot.errors),
      samples = selected(snapshot.failures);
    const sum = (rows: Entry[]) => rows.reduce((n, r) => n + r.value, 0);
    return [
      logs?.length ? sum(logs) : null,
      logs?.length && errors ? sum(errors) : null,
      samples?.length
        ? new Set(samples.filter((x) => x.value === 0).map((x) => x.name)).size
        : null,
      samples?.length ? new Set(samples.map((x) => x.name)).size : null,
    ];
  }
  const old = counts(prior),
    now = counts(s);
  return [
    "Log entries",
    "Error entries",
    "Targets with downtime",
    "Reporting targets",
  ].map((label, i) => {
    const before = old[i],
      current = now[i];
    return {
      label,
      before,
      current,
      delta: before === null || current === null ? null : current - before,
    };
  });
}
