// SPDX-License-Identifier: AGPL-3.0-only
export const profiles = {
  server: [
    "CPU load, free memory, filesystem",
    "System and authentication logs",
    "CPU saturation and low disk space",
  ],
  database: [
    "Connections, transaction lag, file growth",
    "Database errors and backup events",
    "Backup age and connection pressure",
  ],
  network: [
    "Interface rate, drops, link status",
    "Interface events and configuration changes",
    "Link failures and error bursts",
  ],
  storage: [
    "Capacity, IOPS, read latency",
    "Array events and hardware faults",
    "Capacity forecast and latency spikes",
  ],
  web: [
    "HTTP status, latency, request volume",
    "Access logs and application errors",
    "Failed requests and latency deviation",
  ],
  service: [
    "Endpoint availability and check duration",
    "Service lifecycle and errors",
    "Availability and missing samples",
  ],
};
export function recommend(
  kind: string,
  service: string,
): keyof typeof profiles {
  const t = service.toLowerCase();
  if (/sql|database|redis|mongo/.test(t)) return "database";
  if (/http|nginx|iis|apache|web/.test(t)) return "web";
  if (/switch|router|firewall|network/i.test(kind)) return "network";
  if (/san|storage|array|nas/i.test(kind)) return "storage";
  if (/server|vm|linux|windows/i.test(kind)) return "server";
  return "service";
}
export type Settings = {
  metric: string;
  mode: string;
  limit: number;
  direction: string;
  hold: number;
  severity: string;
  route: string;
  paused: boolean;
};
export const initialPolicy: Settings = {
  metric: "up",
  mode: "threshold",
  limit: 1,
  direction: "lt",
  hold: 5,
  severity: "warning",
  route: "Katvero AI",
  paused: true,
};
export function policySignals(target: string, org: number) {
  if (!/^[a-zA-Z0-9_.:\[\]-]{1,160}$/.test(target))
    throw Error("Invalid binding");
  const edge = target.startsWith("kvc:");
  if (edge && (!org || !target.startsWith("kvc:" + org + ":")))
    throw Error("Organization mismatch");
  const sel =
    "instance=" +
    JSON.stringify(target) +
    ',katvero_org="' +
    (edge ? org : "") +
    '"';
  const values: Record<string, string> = { up: "min(up{" + sel + "})" };
  if (edge) {
    const sys =
      'instance="' +
      target.split(":").slice(0, 3).join(":") +
      ':system",katvero_org="' +
      org +
      '",job="katvero_collector"';
    values.cpu =
      "100 * sum(rate(katvero_cpu_busy_ticks{" +
      sys +
      "}[90s])) / sum(rate(katvero_cpu_total_ticks{" +
      sys +
      "}[90s]))";
    values.memory =
      "min(katvero_memory_available_bytes{" + sys + "}) / 1048576";
  } else values.duration = "max(scrape_duration_seconds{" + sel + "})";
  return { values, logs: '{job="katvero",' + sel + "}" };
}
export function queryFor(value: string, mode: string) {
  if (!value) throw Error("Choose a supported metric");
  if (mode === "threshold") return value;
  const series = "(" + value + ")[1h:1m] offset 2m";
  return (
    "abs((" +
    value +
    ") - avg_over_time(" +
    series +
    ")) / clamp_min(stddev_over_time(" +
    series +
    "), 0.000001) and (count_over_time(" +
    series +
    ") >= 30)"
  );
}
export const vm = { type: "prometheus", uid: "victoria_metrics" };
export function grafanaRule(
  scope: string,
  target: string,
  s: Settings,
  expr: string,
  folderUID: string,
) {
  const uid = "kv" + scope.slice(0, 16) + "-" + s.mode + "-" + s.metric;
  const condition = {
    type: "query",
    query: { params: ["A"] },
    reducer: { type: "last", params: [] },
    evaluator: {
      type: s.mode === "anomaly" ? "gt" : s.direction,
      params: [s.limit],
    },
    operator: { type: "and" },
  };
  return {
    uid,
    folderUID,
    title:
      "Katvero · " +
      s.mode +
      " · " +
      s.metric +
      " · " +
      target +
      " · " +
      scope.slice(0, 6),
    ruleGroup: "Katvero",
    condition: "B",
    for: s.hold + "m",
    isPaused: s.paused,
    noDataState: "NoData",
    execErrState: "Error",
    labels: {
      katvero_scope: scope,
      instance: target,
      severity: s.severity,
      katvero_mode: s.mode,
      katvero_signal: s.metric,
    },
    annotations: {
      summary: "Katvero · " + target + " · " + s.metric + " " + s.mode,
      katvero_config: JSON.stringify(s),
    },
    ...(s.route ? { notification_settings: { receiver: s.route } } : {}),
    data: [
      {
        refId: "A",
        queryType: "",
        relativeTimeRange: { from: 600, to: 0 },
        datasourceUid: vm.uid,
        model: {
          refId: "A",
          expr,
          instant: true,
          range: false,
          intervalMs: 1000,
          maxDataPoints: 43200,
          datasource: vm,
        },
      },
      {
        refId: "B",
        queryType: "",
        relativeTimeRange: { from: 0, to: 0 },
        datasourceUid: "__expr__",
        model: {
          refId: "B",
          type: "threshold",
          expression: "A",
          conditions: [condition],
          datasource: { type: "__expr__", uid: "__expr__" },
          intervalMs: 1000,
          maxDataPoints: 43200,
        },
      },
    ],
  };
}
