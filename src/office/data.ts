import tr from "./tr.json";
export type Status = "working" | "idle" | "error" | "not_installed" | "unknown";
export type Agent = {
  id: string;
  name: string;
  status: Status;
  metricLabel: string;
  metricValue: number | null;
  lastRunAt: string | null;
  lastMessage: string | null;
  lastMessageAt?: string;
  lastOutputSummary?: string;
  lastOutputSummaryEN?: string;
  recentErrors?: string[];
};
export type QueueView = {
  At: number;
  Pending: number;
  Oldest: number;
  Open: number;
  Recovered: number;
  Completed: number;
  Items: { At: number; Attempts: number }[];
  Switches: {
    At: number;
    From: "legacy" | "permanent";
    To: "legacy" | "permanent";
  }[];
};
export type HistoryWindow = {
  Gaps?: { Due: number; Observed: number }[] | null;
  Transition?: { Previous: number; Resumed: number } | null;
  First: number;
  Last: number;
  Count: number;
  Missing: number;
  Issues: number;
  GapStart: number;
  GapEnd: number;
  Prior: boolean;
  Delayed: boolean;
  Hours: string;
  Legacy: number | null;
};
export type State = {
  agents: Agent[];
  summary: {
    queue?: QueueView | null;
    lab?: {
      Final: boolean;
      Before: number[];
      Calls: number;
      Queue: QueueView;
    } | null;
    history?: HistoryWindow | null;
    working: number;
    total: number;
    waitingForYou: number | null;
    conversations24h: number | null;
  };
};
export type Get = () => Promise<State>;
export const colors = {
  working: "#42f6c0",
  idle: "#8cacf5",
  error: "#ff577d",
  not_installed: "#9eaac0",
  unknown: "#ffbf69",
};
function demo(n: number): State {
  const statuses: Status[] = [
    "working",
    "idle",
    "working",
    "error",
    "not_installed",
  ];
  const agents = Array.from({ length: n }, (_, i) => {
    const a = tr.agents[i],
      status: Status =
        a?.source === "not_installed" ? "not_installed" : statuses[i % 5];
    return {
      id: a?.id ?? "demo" + i,
      name: a?.name ?? tr.sample + " " + (i + 1),
      metricLabel: a?.metricLabel ?? tr.sampleMetric,
      metricValue: status === "not_installed" ? null : [13, 60, 48, 2][i % 5],
      status,
      lastRunAt:
        status === "not_installed"
          ? null
          : new Date(
              Date.now() - (status === "working" ? 0 : 90000),
            ).toISOString(),
      lastMessage: i === 0 ? tr.message : null,
      lastOutputSummary: i === 0 ? tr.message : undefined,
      recentErrors: status === "error" ? [tr.sampleError] : undefined,
    };
  });
  return {
    agents,
    summary: {
      working: agents.filter((a) => a.status === "working").length,
      total: n,
      waitingForYou: 2,
      conversations24h: 10,
    },
  };
}
export function subscribe(
  mock: boolean,
  get: Get,
  update: (v: State | null) => void,
) {
  let active = true,
    pending = false,
    generation = 0;
  const count = Math.min(
    20,
    Math.max(
      1,
      Number(new URLSearchParams(location.search).get("count")) ||
        tr.agents.length,
    ),
  );
  async function poll() {
    if (!active || document.hidden || pending) return;
    pending = true;
    const current = generation;
    let timeout = 0;
    try {
      const v = mock
        ? demo(count)
        : await Promise.race([
            get(),
            new Promise<never>((_, fail) => {
              timeout = window.setTimeout(fail, 4500);
            }),
          ]);
      if (
        !v?.summary ||
        !Array.isArray(v.agents) ||
        v.agents.some((a) => !(a.status in colors))
      )
        throw Error();
      if (active && current === generation) update(v);
    } catch {
      if (active && current === generation) update(null);
    } finally {
      clearTimeout(timeout);
      pending = false;
    }
  }
  function visibility() {
    generation++;
    if (!document.hidden) poll();
  }
  const timer = setInterval(poll, 5000);
  document.addEventListener("visibilitychange", visibility);
  poll();
  return () => {
    active = false;
    clearInterval(timer);
    document.removeEventListener("visibilitychange", visibility);
  };
}
