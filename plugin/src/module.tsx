import {Workspace,screenKeys} from "./workspace";
import {askOperator, DecisionHost} from "./decision";
import * as scene from "./office/scene";
import * as React from "react";
import { AppPlugin } from "@grafana/data";
import { getBackendSrv } from "@grafana/runtime";

// BEGIN KATVERO
type Incident = {
  ID: string;
  Options: string[];
  Confirmed: string;
  Host: string;
  Site: string;
  Route: string;
  State: string;
  Status: string;
  Signals: string[];
  Timeline?: { Signal: string; Start: number; Finish?: number; Recovered: boolean }[];
  Action: string;
  History: string[] | null;
  Verified: boolean;
  Created: number;
};
type Payload = {
  labLearning?: boolean;
  cases: Incident[];
  cloud: boolean;
  delivery: boolean;
  providers: string[];
  actions: Record<string, string>;
  local: boolean;
};
const base = "/api/plugins/katvero-signalbrief-app/resources/";
const css = `
.sb{--mint:#54e0bf;--edge:#30414b;background:#0a1320;color:#f2f5f8;min-height:100%;padding:clamp(16px,3vw,46px);font:14px/1.55 system-ui}
.sb h1,.sb h2,.sb h3{color:inherit;font-weight:600;margin:0}.sb h1{font-size:30px;letter-spacing:-1px}.sb h2{font-size:20px}.sb h3{font-size:15px}
.sb header{margin-bottom:20px}.sb header,.sb .line{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.sb small,.sb .muted{color:#acbccb}.sb small{font-size:12px}.sb .mint{color:var(--mint)}.sb .amber{color:#ffcf87}
.sb button,.sb input,.sb select{border:1px solid var(--edge);background:#192934;color:#eef6ff;border-radius:6px;padding:8px 12px;font:inherit}
.sb button:hover,.sb button:focus-visible,.sb button.chosen{background:#25404b;border-color:var(--mint)}
.sb button:disabled{opacity:.55;cursor:default}.sb button.primary{background:var(--mint);color:#0d2725;font-weight:650}
.sb .stats{display:grid;grid-template-columns:repeat(4,1fr);border-block:1px solid var(--edge);margin:25px 0;padding:16px 0;gap:16px}
.sb .stats b{font-size:22px;display:block;font-weight:550}.sb .workspace{display:grid;grid-template-columns:minmax(300px,1.2fr) minmax(290px,1fr);gap:24px}
.sb .row{display:block;width:100%;text-align:left;padding:14px;margin-top:8px;overflow-wrap:anywhere}
.sb aside{background:#172530;border:1px solid var(--edge);border-radius:10px;padding:22px;align-self:start;overflow-wrap:anywhere}
.sb .tag{display:inline-block;background:#243946;border-radius:5px;padding:4px 8px;margin:4px 5px 3px 0}
.sb section{margin-top:16px;padding-top:16px;border-top:1px solid var(--edge)}.sb p{margin:8px 0 14px}.sb .accent{border-left:3px solid var(--mint);padding-left:14px;margin:18px 0}
@media(max-width:850px){.sb .workspace{grid-template-columns:1fr}.sb .stats{grid-template-columns:1fr 1fr}}
`;
function ChainTimeline({ c, t }: { c: Incident; t: Translator }) {
  if (!c.Timeline || c.Timeline.length < 1) return null;
  const active = c.Timeline.filter((p) => !p.Recovered).length;
  return <details>
    <summary>{c.Timeline.length} {t("related alerts", "ilişkili alarm")} · {active} {t("active", "aktif")}</summary>
    <ol>{c.Timeline.map((point, i) => <li key={i}>
      {new Date(point.Start * 1000).toLocaleString(t("en-GB", "tr-TR"))} · {point.Signal} · {point.Recovered ? t("Resolved", "Düzeldi") : t("Active", "Aktif")}{point.Finish ? " · "+new Date(point.Finish*1000).toLocaleString(t("en-GB","tr-TR")) : ""}
    </li>)}</ol>
  </details>;
}

const trAdvice: Record<string, string> = {
  check_port: "Depolama portu sağlığını ve hata artışlarını switch sayaçlarıyla karşılaştırın.",
  check_array: "Depolama olaylarını etkilenen bileşenler ve yedekli yollarla birlikte inceleyin.",
  check_profile: "Etkin ağ kategorisini ve genel ağ güvenlik duvarı profilini onaylı ilkeyle karşılaştırın.",
  check_policy: "Etkin etki alanı ilkesiyle yerel güvenlik duvarı durumunu karşılaştırın.",
  check_listener:
    "Alıcı servisin dinlemede ve hazır olduğunu doğrula. Sağlıklı bir göndericiyle karşılaştır.",
  check_bookmark:
    "Ajanın kaldığı konumu ve filtreleri son yerel olaylarla karşılaştır.",
  check_service_logs:
    "Ajanın başlangıç hatalarını ve son başarılı yapılandırma yüklemesini incele.",
  check_path:
    "Hedef servisin hazır olduğunu ve bağlantı yolunu kontrol et. İzin değişikliği için ret kanıtı ara.",
  check_channel:
    "Yerel olay zamanlarını, ajan okuma konumunu ve alıcı etiketlerini karşılaştır.",
  check_agent: "Ajanın kurulu olduğunu ve servis durumunu doğrula.",
  check_delivery:
    "Sunucu erişimini, kolektör sağlığını ve son olay zamanlarını karşılaştır.",
  recovered: "Vakayı kapatmadan önce yeni olayları doğrula.",
  inspect: "Alarm kuralını ve güncel bulguları incele.",
};

const taskSource: Record<
  string,
  { name: string; verify: string; risk: string; depends: string[] }
> = JSON.parse("{\n  \"metric_scope\": {\n    \"name\": \"Metrik kapsam\u0131\",\n    \"categories\": [\n      \"windows\",\n      \"vm\",\n      \"device\"\n    ],\n    \"field\": \"metric\",\n    \"risk\": \"low\",\n    \"verify\": \"\u00d6l\u00e7\u00fcm ve hedef etiketlerinin kapsam\u0131n\u0131 do\u011frula.\",\n    \"depends\": [],\n    \"order\": 0\n  },\n  \"onboarding_scope\": {\n    \"name\": \"Windows otomasyon kapsam\u0131\",\n    \"categories\": [\n      \"windows\"\n    ],\n    \"field\": \"onboarding\",\n    \"risk\": \"medium\",\n    \"verify\": \"Kat\u0131l\u0131m denetimi ve eri\u015fim \u00f6nko\u015fullar\u0131n\u0131 kontrol et.\",\n    \"depends\": [\n      \"metric_scope\"\n    ],\n    \"order\": 1\n  },\n  \"channel_scope\": {\n    \"name\": \"Windows log kanallar\u0131\",\n    \"categories\": [\n      \"windows\"\n    ],\n    \"field\": \"logs\",\n    \"risk\": \"medium\",\n    \"verify\": \"Application, System ve Security olaylar\u0131n\u0131 ayr\u0131 ayr\u0131 kontrol et.\",\n    \"depends\": [\n      \"onboarding_scope\"\n    ],\n    \"order\": 2\n  },\n  \"log_scope\": {\n    \"name\": \"VM ve cihaz loglar\u0131\",\n    \"categories\": [\n      \"vm\",\n      \"device\"\n    ],\n    \"field\": \"logs\",\n    \"risk\": \"medium\",\n    \"verify\": \"\u00d6nce beklenen log kayna\u011f\u0131n\u0131 ve sessiz \u00e7al\u0131\u015fma aral\u0131\u011f\u0131n\u0131 do\u011frula.\",\n    \"depends\": [\n      \"metric_scope\"\n    ],\n    \"order\": 3\n  },\n  \"rule_scope\": {\n    \"name\": \"Alarm kural\u0131 e\u015fle\u015fmesi\",\n    \"categories\": [\n      \"windows\",\n      \"vm\",\n      \"device\"\n    ],\n    \"field\": \"rules\",\n    \"risk\": \"high\",\n    \"verify\": \"Genel kurallar\u0131 ve hedef etiketlerini kontrol et. Mevcut e\u015fikleri koru.\",\n    \"depends\": [\n      \"channel_scope\",\n      \"log_scope\"\n    ],\n    \"order\": 4\n  }\n}\n");
type Plan = {
  ID: string;
  Zone: string;
  Task: string;
  Risk: string;
  Status: string;
  Scope: number;
  Direct: number;
  Indirect: number;
  Total: number;
  Required: number;
  Granted: number;
  Depends: string[];
  CanVote: boolean;
};
type Impact = {
  Eligible: number;
  Excluded: number;
  Unique: number;
  Plans: Plan[];
};
type Review = {
  ID: string;
  Owner: string;
  Created: number;
  Expires: number;
  Revision: number;
  Impact: Impact;
  Votes: {
    Actor: string;
    Role: string;
    At: number;
    Choice: string;
    Plan: string;
    Reason: string;
  }[];
};
type OrganizationInfo = {
  id: number;
  name: string;
  role: string;
  providers?: string[];
  cloud?: boolean;
  worker?: boolean;
  lab: boolean;
};
type Membership = { orgId: number; name: string; role: string };
function OrganizationCenter({
  org,
  t,
}: {
  org: OrganizationInfo;
  t: Translator;
}) {
  const [memberships, setMemberships] = React.useState<Membership[]>([]);
  const [counts, setCounts] = React.useState<Record<string, number>>();
  const [busy, wait] = React.useState(false);
  const [error, fail] = React.useState(false);
  const labels: Labels = {
    Admin: t("Administrator", "Yönetici"),
    Viewer: t("Viewer", "İzleyici"),
    Editor: t("Editor", "Editör"),
  };
  React.useEffect(() => {
    let active = true;
    async function load() {
      try {
        const list = await getBackendSrv().get<Membership[]>("/api/user/orgs");
        if (
          !Array.isArray(list) ||
          !list.some((m) => m.orgId === org.id && m.role === org.role)
        )
          throw Error();
        if (active)
          setMemberships(
            list.filter(
              (m) =>
                Number.isSafeInteger(m.orgId) &&
                m.orgId > 0 &&
                Object.hasOwnProperty.call(labels, m.role),
            ),
          );
        if (org.role === "Admin") {
          const users =
            await getBackendSrv().get<{ role: string; orgId: number }[]>(
              "/api/org/users",
            );
          if (!Array.isArray(users) || users.some((u) => u.orgId !== org.id))
            throw Error();
          if (active)
            setCounts(
              Object.fromEntries(
                Object.keys(labels).map((k) => [
                  k,
                  users.filter((u) => u.role === k).length,
                ]),
              ),
            );
        }
      } catch {
        if (active) fail(true);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [org.id, org.role]);
  async function select(m: Membership) {
    if (busy || m.orgId === org.id || !memberships.includes(m)) return;
    if (
      !await askOperator(
        t(
          "Switch organization and reload Katvero? Unsaved edits will be lost.",
          "Organizasyon değiştirilip Katvero yeniden yüklensin mi? Kaydedilmemiş değişiklikler kaybolur.",
        ),
      )
    )
      return;
    wait(true);
    try {
      await getBackendSrv().post("/api/user/using/" + m.orgId, {});
      const target = new URL(window.location.href);
      target.search = "";
      target.hash = "";
      target.searchParams.set("orgId", String(m.orgId));
      window.location.replace(target.toString());
    } catch {
      fail(true);
      wait(false);
    }
  }
  return (
    <>
      <article>
        <div className="line">
          <h3>
            {org.name || t("Organization", "Organizasyon")} · #{org.id}
          </h3>
          <strong>{labels[org.role]}</strong>
        </div>
        <p>
          {t(
            "Grafana determines your permissions in each organization. Switching reloads the workspace.",
            "Grafana yetkilerinizi her organizasyon için ayrı belirler. Geçişte çalışma alanı yeniden yüklenir.",
          )}
        </p>
        {org.role === "Admin" && (
          <div className="flow">
            <section>
              <h4>{t("AI providers", "AI sağlayıcıları")}</h4>
              <p>{org.providers?.join(" → ") || "—"}</p>
              <small>
                {org.cloud
                  ? t("Cloud consent enabled", "Bulut izni açık")
                  : t("Cloud consent disabled", "Bulut izni kapalı")}
              </small>
            </section>
            <section>
              <h4>{t("Automation and backups", "Otomasyon ve yedekler")}</h4>
              <p>
                {org.worker
                  ? t("Lab enabled", "Laboratuvar etkin")
                  : t("Disabled", "Kapalı")}
              </p>
            </section>
            <section>
              <h4>{t("Organization roles", "Organizasyon rolleri")}</h4>
              {counts
                ? Object.entries(counts).map(([k, n]) => (
                    <div key={k}>
                      {labels[k]} · {n}
                    </div>
                  ))
                : "—"}
            </section>
          </div>
        )}
      </article>
      <article>
        <h3>{t("My organizations", "Organizasyonlarım")}</h3>
        {memberships.map((m) => (
          <div className="line" key={m.orgId}>
            <p>
              {m.name} · #{m.orgId} · {labels[m.role]}
            </p>
            {m.orgId === org.id ? (
              <strong>{t("Current", "Etkin")}</strong>
            ) : (
              <button disabled={busy} onClick={() => select(m)}>
                {t("Switch to ", "Geçiş yap · ") + m.name}
              </button>
            )}
          </div>
        ))}
        {error && (
          <p role="alert">
            {t(
              "Could not confirm Grafana access. Refresh the page.",
              "Grafana erişimi doğrulanamadı. Sayfayı yenileyin.",
            )}
          </p>
        )}
      </article>
    </>
  );
}

type ManagedCustomer = {
  Insight?: {
    Risk: number | null;
    Brand: string;
    Package: string;
    Until: number;
    Factors: { Code: string; Points: number }[] | null;
    Checks: string[] | null;
  };
  Org: number;
  Name: string;
  SLA: number;
  Status: "critical" | "attention" | "unknown" | "healthy";
  Stats: null | {
    Critical: Record<string, number>;
    Week?: { Met: number; Missed: number; Hits: number; Reviews: number };
    Oldest: number;
    OldestUnanswered: number;
    OldestPlan: number;
    Paused: boolean;
    Pending: number;
    Approved: number;
    Expired: number;
    Running: number;
    Queue: number;
    Hits: number;
    Reviews: number;
    Met: number;
    Missed: number;
    Awaiting: number;
  };
  Health: null | {
    Org: number;
    Model: boolean;
    Ansible: boolean;
    Memory: boolean;
    Age: number;
    RPO: number;
    RTO: number;
    Duration: number;
    LastDrill: number;
    Drilling: boolean;
    WeekHits: number;
    WeekReviews: number;
    Capacity?: {
      Used: number;
      Daily: number;
      Samples: number;
      Days: number | null;
    };
    RPOExceeded: boolean;
    RTOExceeded: boolean;
    Alerts: number;
    Hits: number;
    Reviews: number;
  };
};
type Portfolio = {
  inventoryOnly?: boolean;
  at: number;
  customers: ManagedCustomer[];
};
type DeviceCase = {
  Alert: string;
  State: string;
  Created: number;
  Decision: number;
  Critical: boolean;
};
type DeviceRecord = {
  OS?: string;
  Site?: string;
  Address?: string;
  Service?: string;
  Name: string;
  Metrics: Record<string, { At: number; Value: number }[]>;
  Logs: { At: number; Code: string }[];
  Cases: { Open: DeviceCase[] | null; History: DeviceCase[] | null };
};
type FleetFlow = {
  Org: number;
  From: string;
  To: string;
  Protocol: string;
  Port: number;
  Bytes: number;
};
type DeviceView = {
  SampleFlows?: FleetFlow[];
  Org: number;
  At: number;
  InventoryOK: boolean;
  LogsOK: boolean;
  MetricsOK: boolean;
  CasesOK: boolean;
  Devices: DeviceRecord[];
};

function eventLabels(t: Translator): Labels {
  return {
    channels: t("Security excluded", "Security kanalı kapsam dışı"),
    alloy: t("Alloy service stopped", "Alloy servisi durdu"),
    monitor: t("Stale monitoring route", "İzleme rotası güncel değil"),
    drift: t("Polling interval changed", "Ölçüm aralığı değişti"),
  };
}
type HealthTrial = {
  Org: number;
  Stamp: number;
  At: number;
  Profile: string;
  Mode: string;
  Before: string;
  After: string;
  Restored: string;
  Outcome: string;
  Model: string;
  Next: string;
};
function TrialHistory({
  paused,
  items,
  t,
}: {
  paused: boolean;
  items?: HealthTrial[] | null;
  t: Translator;
}) {
  const labels: Labels = {
    healthy: t("Healthy", "Sağlıklı"),
    missing_security: t("Security missing", "Security eksik"),
    stopped: t("Alloy stopped", "Alloy durmuş"),
    no_heartbeat: t("No heartbeat", "Yaşam sinyali yok"),
    low_space: t("Free space below 20%", "Boş alan %20 altında"),
    wrong_route: t("Stale route", "Eski rota"),
    not_ready: t("Target unavailable", "Hedef hazır değil"),
    drifted: t("Interval off baseline", "Ölçüm aralığı farklı"),
    reload_failed: t("Reload failed", "Yeniden yükleme başarısız"),
    unknown: t("Unknown", "Bilinmiyor"),
    observe: t("Watch for recurrence.", "Tekrarını izle."),
    repeat: t("Repeat the lab trial.", "Laboratuvar provasını tekrarla."),
    investigate: t(
      "Inspect the failed probe before retrying.",
      "Tekrar denemeden önce başarısız kontrolü incele.",
    ),
    compare: t(
      "Compare with earlier failures.",
      "Önceki hatalarla karşılaştır.",
    ),
    inspect: t(
      "Review the snapshot and probe results.",
      "Anlık görüntüyü ve ölçümleri incele.",
    ),
  };
  if (!items)
    return <p>{t("Trial history unavailable", "Prova geçmişi alınamadı")}</p>;
  if (!items.length) return null;
  return (
    <section>
      <h3>
        {t(
          "Case memory · Latest lab trials",
          "Vaka hafızası · Son laboratuvar provaları",
        )}
      </h3>
      {items.map((h, i) => (
        <details
          key={i + "-" + h.At}
          open={i === 0}
          style={{ padding: "10px 0", borderTop: "1px solid #324458" }}
        >
          <summary style={{ cursor: "pointer" }}>
            {new Date(h.At * 1000).toLocaleString()} ·{" "}
            {h.Mode === "fault"
              ? t("Fault injection", "Hata testi")
              : t("Normal trial", "Normal prova")}{" "}
            ·{" "}
            <strong>
              {h.Outcome === "healthy"
                ? t("Health verified", "Sağlık doğrulandı")
                : h.Outcome === "restored"
                  ? t(
                      "Rollback verified · Original issue remains",
                      "Geri dönüş doğrulandı · İlk sorun sürüyor",
                    )
                  : t("Unverified result", "Sonuç doğrulanamadı")}
            </strong>
          </summary>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 24,
              margin: "12px 0",
            }}
          >
            {[
              [t("Before", "Önce"), h.Before],
              [t("After", "Sonra"), h.After],
              [t("After rollback", "Geri dönüş sonrası"), h.Restored],
            ].map(
              ([title, value]) =>
                value && (
                  <div key={title}>
                    <small>{title}</small>
                    <div>{labels[value] || labels.unknown}</div>
                  </div>
                ),
            )}
          </div>
          <div>
            {h.Model ? (
              <>
                <b>{t("Local AI", "Yerel AI")} · </b>
                {paused && h.Next === "repeat"
                  ? t(
                      "Previous retry advice suspended.",
                      "Önceki tekrarlama önerisi askıya alındı.",
                    )
                  : labels[h.Next]}
              </>
            ) : (
              t(
                "AI unavailable. Probe results saved.",
                "AI kullanılamıyor. Ölçümler kaydedildi.",
              )
            )}
          </div>
        </details>
      ))}
    </section>
  );
}
type Confidence = {
  Score: number;
  Total: number;
  Success: number;
  FailuresInRow: number;
  Held: boolean;
};
type OperatorFeedback = {
  approve: number;
  risk: number;
  mismatch: number;
  evidence: number;
  timing: number;
  Last: string;
};
type Variant = {
  Feedback?: OperatorFeedback;
  Method: string;
  Score: number;
  Success: number;
  Total: number;
  LastSuccess: number;
};
type PlanProbe = {
  A: number;
  B: number;
  Health: "pass" | "fail" | "error";
  Rollback: "pass" | "fail" | "error";
};
type Comparison = {
  Pair?: {
    ID?: string;
    ApprovedAt?: number;
    Original: PlanProbe;
    Suggested: PlanProbe;
    Sequence: string;
    At: number;
  };
  Operator?: { A: number; B: number; Outcome: string; Sequence: string } | null;
  Learned?: { A: number; B: number; Cases: number; Approvals?: number } | null;
  Parent?: string;
  PreviousMethod?: string;
  PreviousReason?: string;
  Checks?: number;
  Reason?: string;
  Org: number;
  Profile: string;
  Stamp: number;
  At: number;
  Decided: number;
  ID: string;
  State: string;
  Winner: string;
  Next: string;
  Results: Array<{
    Feedback?: OperatorFeedback;
    Method: string;
    Risk: string;
    Score: number;
    Outcome: string;
    Total: number;
    Success: number;
  }>;
};
type Diagnosis = {
  Previous?: Comparison | null;
  Review?: Comparison | null;
  AutoCompare?: boolean;
  CanDecide?: boolean;
  CanPropose?: boolean;
  Alternatives?: Variant[] | null;
  CanTryAlternative?: boolean;
  Confidence?: Confidence | null;
  Trials?: HealthTrial[] | null;
  Org: number;
  Alert: string;
  Created: number;
  Finding: string;
  Model: string;
  Next: string;
  CanCheck: boolean;
  Evidence: {
    Profile: string;
    Signal: number;
    Prerequisite: number;
    Confirmed: boolean;
    Stable: boolean;
    CPU: number;
    Memory: number;
    Disk: number;
    FirstDisk: number;
    Samples: number;
    Events: number;
    Warning: boolean;
    ChannelRecovered: boolean;
    Similar: number;
    Verified: number;
    MetricsOK: boolean;
    LogsOK: boolean;
  };
};
function planFields(t: Translator, profile: string) {
  const plans: Record<string, [string, string, string, number, number]> = {
    disk: [
      t("Cache reclaimed", "Önbellekten kazanılacak alan"),
      t("Temporary files reclaimed", "Geçici dosyalardan kazanılacak alan"),
      t(
        "Reclaim at least 15 units in total to reach 20% free space.",
        "%20 boş alana ulaşmak için toplam en az 15 birim kazanın.",
      ),
      8,
      7,
    ],
    channels: [
      t("Events per batch", "Paket başına olay"),
      t("Batches to replay", "Yeniden iletilecek paket"),
      t(
        "Replay at least 24 synthetic Security events.",
        "En az 24 sentetik Security olayını yeniden iletin.",
      ),
      6,
      4,
    ],
    alloy: [
      t("Restart attempts", "Başlatma denemesi"),
      t("Wait per attempt (s)", "Deneme başına bekleme (sn)"),
      t(
        "Allow at least 30 seconds in total for heartbeat recovery.",
        "Kalp atışı sinyali için toplam en az 30 saniye ayırın.",
      ),
      3,
      10,
    ],
    monitor: [
      t("Required probes", "Gerekli kontrol sayısı"),
      t("Timeout (s)", "Zaman aşımı (sn)"),
      t(
        "Verify the primary route with at least three probes and a timeout of at least four seconds.",
        "Birincil yolu en az üç kontrol ve en az dört saniye zaman aşımıyla doğrulayın.",
      ),
      3,
      4,
    ],
    drift: [
      t("Ticks per sample", "Örnek başına çevrim"),
      t("Seconds per tick", "Çevrim süresi (sn)"),
      t(
        "Set the sampling period to 60 seconds in total.",
        "Örnekleme süresini toplam 60 saniyeye ayarlayın.",
      ),
      6,
      10,
    ],
  };
  return plans[profile];
}
function PriorityPlan({ r, t }: { r: Comparison; t: Translator }) {
  const prior = r.Learned;
  if (!prior?.Approvals) return null;
  const [first, second] = planFields(t, r.Profile);
  return (
    <div
      style={{
        borderLeft: "3px solid #53cfaa",
        paddingLeft: 12,
        margin: "12px 0",
      }}
    >
      <strong>
        {t(
          "Preferred solution from similar cases",
          "Benzer vakalardan öncelikli çözüm",
        )}
      </strong>
      <p>
        {first} {prior.A} · {second} {prior.B} · {prior.Approvals}{" "}
        {t("operator approvals", "operatör onayı")}
      </p>
      <small>
        {t(
          "Requires a new simulation for this case.",
          "Bu vaka için yeniden simülasyon gerekir.",
        )}
      </small>
    </div>
  );
}
function OperatorPlan({
  suffix,
  r,
  t,
  enabled,
  busy,
  submit,
}: {
  suffix: string;
  r: Comparison;
  t: Translator;
  enabled: boolean;
  busy: boolean;
  submit: (action: string) => Promise<void>;
}) {
  const [first, second, hint, d1, d2] = planFields(t, r.Profile);
  const o = r.Operator,
    prior = r.Learned;
  const [values, setValues] = React.useState([
    o?.A ?? prior?.A ?? d1,
    o?.B ?? prior?.B ?? d2,
  ]);
  const examples: Labels = {
    disk: t(
      "Reclaim 9 units from cache and 7 units from temporary files.",
      "Önbellekten 9 birim ve geçici dosyalardan 7 birim temizle.",
    ),
    channels: t(
      "Replay 6 events and 4 batches.",
      "6 olay ve 4 paket yeniden ilet.",
    ),
    alloy: t(
      "Retry 3 times and wait 10 seconds.",
      "3 kez dene ve 10 saniye bekle.",
    ),
    monitor: t(
      "Use 3 probes and a timeout of 4 seconds.",
      "3 kontrol yap ve zaman aşımını 4 saniye ayarla.",
    ),
    drift: t("Set 6 ticks and 10 seconds.", "On saniye ve altı çevrim kullan."),
  };
  const [idea, writeIdea] = React.useState("");
  const [drafting, setDrafting] = React.useState(false);
  const [draftError, setDraftError] = React.useState("");
  const messages: Labels = {
    first:
      t("Add a value for", "Şu alan için bir değer ekleyin") + " · " + first,
    second:
      t("Add a value for", "Şu alan için bir değer ekleyin") + " · " + second,
    range: t(
      "Use whole numbers from 1 to 10.",
      "1 ile 10 arasında tam sayılar kullanın.",
    ),
    format: t(
      "Use whole numbers and separate the two requests with ‘and’.",
      "Tam sayı kullanın ve iki isteği ‘ve’ ile ayırın.",
    ),
    duplicate: t(
      "Mention each field only once.",
      "Her alanı yalnız bir kez yazın.",
    ),
    labels: t(
      "Name both fields as shown in the example.",
      "Örnekteki gibi iki alanı da adlandırın.",
    ),
    amounts: t(
      "Give exactly one number for each field.",
      "Her alan için birer sayı yazın.",
    ),
    ambiguous: t(
      "Put each number next to its field and separate the two parts with ‘and’.",
      "Her sayıyı kendi alanının yanına yazın ve iki bölümü ‘ve’ ile ayırın.",
    ),
    unsupported: t(
      "Use only terms from this scenario. Remove other instructions or commands.",
      "Yalnız bu senaryoya ait ifadeleri kullanın. Ek talimat ve komutları kaldırın.",
    ),
    stale: t(
      "The case changed or is busy. Analyze the alarm again.",
      "Vaka değişti veya işlem sürüyor. Alarmı yeniden analiz edin.",
    ),
    denied: t(
      "Check your simulation permission for this customer.",
      "Bu müşteri için simülasyon yetkinizi kontrol edin.",
    ),
    offline: t(
      "The planning service is unavailable. Retry later.",
      "Planlama servisine ulaşılamıyor. Daha sonra tekrar deneyin.",
    ),
    invalid: t(
      "No verified plan. Check both values against the example.",
      "Plan doğrulanamadı. İki değeri de örnekle karşılaştırın.",
    ),
  };
  const [x, y] = values;
  function estimateFor(x: number, y: number) {
    const impact: Record<string, [string, boolean]> = {
      disk: [
        t("Expected free space", "Beklenen boş alan") +
          " · " +
          (5 + x + y) +
          "% / " +
          t("target", "hedef") +
          " 20%",
        x + y >= 15,
      ],
      channels: [
        t("Events to replay", "Yeniden iletilecek olay") +
          " · " +
          x * y +
          " / 24",
        x * y >= 24,
      ],
      alloy: [
        t("Total wait", "Toplam bekleme") +
          " · " +
          x * y +
          " / 30 " +
          t("seconds", "saniye"),
        x * y >= 30,
      ],
      monitor: [
        t("Probe count", "Kontrol sayısı") +
          " · " +
          x +
          " / 3 · " +
          t("Timeout", "Zaman aşımı") +
          " · " +
          y +
          " / 4 " +
          t("seconds", "saniye"),
        x >= 3 && y >= 4,
      ],
      drift: [
        t("Sampling interval", "Örnekleme aralığı") +
          " · " +
          x * y +
          " " +
          t("seconds", "saniye") +
          " · " +
          t("target", "hedef") +
          " 60",
        x * y === 60,
      ],
    };
    return impact[r.Profile];
  }
  const [estimate, meetsTarget] = estimateFor(x, y);

  const [sequence, setSequence] = React.useState("");
  const changeIdea = (value: string) => {
    writeIdea(value);
    setSequence("");
    setDraftError("");
  };
  async function prepare() {
    setDrafting(true);
    setDraftError("");
    setSequence("");
    try {
      const result = (await getBackendSrv().post(
        base + "msp/trial-draft-" + r.ID + "/" + suffix,
        { text: idea },
      )) as { A: number; B: number; Profile: string; Sequence: string };
      if (
        result.Profile !== r.Profile ||
        !["normal", "fault"].includes(result.Sequence) ||
        ![result.A, result.B].every(
          (v) => Number.isInteger(v) && v >= 1 && v <= 10,
        )
      )
        throw Error();
      setValues([result.A, result.B]);
      setSequence(result.Sequence);
    } catch (error) {
      const failure = error as
        | { status?: number; data?: { Issue?: string } }
        | undefined;
      const code = failure?.data?.Issue;
      const status = failure?.status;
      setDraftError(
        status === 422 &&
          typeof code === "string" &&
          Object.prototype.hasOwnProperty.call(messages, code)
          ? code
          : status === 503
            ? "offline"
            : status === 409
              ? "stale"
              : status === 403
                ? "denied"
                : "invalid",
      );
    } finally {
      setDrafting(false);
    }
  }
  const [saving, setSaving] = React.useState(false);
  const learned = o?.Outcome === "learned";
  const pair = r.Pair;
  const verified =
    pair?.Suggested.Health === "pass" && pair.Suggested.Rollback === "pass";
  const comparing = !meetsTarget && (!idea || !!sequence);
  function comparisonResult(p: PlanProbe, title: string) {
    const [forecast] = estimateFor(p.A, p.B);
    const label = (value: string) =>
      value === "pass"
        ? t("Passed", "Geçti")
        : value === "fail"
          ? t("Failed", "Başarısız")
          : t("Unavailable", "Ölçülemedi");
    return (
      <div
        style={{
          flex: "1 1 238px",
          padding: 14,
          borderRadius: 8,
          background: "#0b1d2a",
          border: "1px solid #365266",
        }}
      >
        <strong>{title}</strong>
        <p>
          {first} · {p.A}
          <br />
          {second} · {p.B}
        </p>
        <small>
          {t("Estimate", "Tahmin")} · {forecast}
        </small>
        {(
          [
            [t("Service health", "Servis sağlığı"), p.Health],
            [t("Fault rollback", "Arızada geri dönüş"), p.Rollback],
          ] as const
        ).map(([name, status]) => (
          <div key={name} className="line" style={{ marginTop: 9 }}>
            <span>{name}</span>
            <b style={{ color: status === "pass" ? "#8ce6c8" : "#ffcf8c" }}>
              {label(status)}
            </b>
          </div>
        ))}
      </div>
    );
  }
  if (!enabled && !learned) return null;
  return (
    <section
      style={{
        padding: 16,
        border: "1px solid #365266",
        borderRadius: 10,
        background: "#102737",
        margin: "16px 0",
      }}
    >
      <div className="line">
        <h3>{t("Operator solution", "Operatör çözümü")}</h3>
        <small>{t("Lab only", "Yalnız laboratuvar")}</small>
      </div>
      {pair?.ApprovedAt && learned ? (
        <p role="status">
          {t(
            "AI alternative approved and saved to case memory",
            "AI alternatifi onaylandı ve vaka hafızasına kaydedildi",
          )}{" "}
          · {new Date(pair.ApprovedAt * 1000).toLocaleString()}
        </p>
      ) : null}
      {!learned && <PriorityPlan r={r} t={t} />}
      {prior && !prior.Approvals && (
        <p>
          {t("Suggested from similar cases", "Benzer vakalardan öneri")} ·{" "}
          {prior.Cases} {t("verified cases", "doğrulanmış vaka")} · {first}{" "}
          {prior.A} · {second} {prior.B}
        </p>
      )}
      {!learned && (
        <>
          <label style={{ display: "block", marginTop: 12 }}>
            <strong>{t("Describe your solution", "Çözümünüzü yazın")}</strong>
            <textarea
              rows={3}
              maxLength={320}
              disabled={busy || drafting}
              value={idea}
              aria-label={t("Describe your solution", "Çözümünüzü yazın")}
              placeholder={examples[r.Profile]}
              onChange={(e) => changeIdea(e.target.value)}
              style={{
                display: "block",
                width: "100%",
                boxSizing: "border-box",
                margin: "8px 0",
                borderRadius: 6,
                padding: 12,
                border: "1px solid #527084",
                color: "#e4eef5",
                background: "#0a1c29",
                resize: "vertical",
              }}
            />
          </label>
          <small>
            {t(
              "Give both values from 1 to 10 in English or Turkish. Leave out names, credentials and commands.",
              "İki değeri de 1–10 arasında Türkçe veya İngilizce yazın. Ad, gizli bilgi veya komut girmeyin.",
            )}
          </small>
          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              margin: "12px 0",
            }}
          >
            <button
              disabled={busy || drafting || !idea.trim() || !!sequence}
              onClick={prepare}
            >
              {drafting
                ? t("Preparing…", "Hazırlanıyor…")
                : t("Create AI plan", "AI planı oluştur")}
            </button>
            <button
              disabled={busy || drafting}
              onClick={() => changeIdea(examples[r.Profile])}
            >
              {t("Use example", "Örneği kullan")}
            </button>
            {!!idea && (
              <button
                disabled={busy || drafting}
                onClick={() => {
                  changeIdea("");
                  setValues([prior?.A ?? d1, prior?.B ?? d2]);
                }}
              >
                {t("Clear and enter manually", "Temizle ve elle gir")}
              </button>
            )}
          </div>
          {draftError && (
            <div
              role="alert"
              style={{ borderLeft: "3px solid #f7bc62", padding: "8px 12px" }}
            >
              <strong>{messages[draftError]}</strong>
              <small>{t("No simulation ran.", "Prova çalışmadı.")}</small>
              {!["denied", "stale", "offline"].includes(draftError) && (
                <p>{examples[r.Profile]}</p>
              )}
            </div>
          )}
        </>
      )}
      {sequence && (
        <div
          role="status"
          style={{
            background: "#143745",
            borderLeft: "3px solid #55d5c5",
            padding: 12,
            marginBottom: 12,
          }}
        >
          <strong>{t("Ansible plan", "Ansible planı")} · localhost</strong>
          <p>
            {first} · {values[0]}
            <br />
            {second} · {values[1]}
          </p>
          <small>
            {sequence === "fault"
              ? t(
                  "1. Rollback test · 2. Health check",
                  "1. Geri dönüş testi · 2. Sağlık kontrolü",
                )
              : t(
                  "1. Health check · 2. Rollback test",
                  "1. Sağlık kontrolü · 2. Geri dönüş testi",
                )}
          </small>
          <p style={{ color: meetsTarget ? "#8ce6c8" : "#ffcf8c" }}>
            {estimate}
            <br />
            {meetsTarget
              ? t(
                  "Estimated to meet the lab target.",
                  "Tahmine göre laboratuvar hedefi karşılanıyor.",
                )
              : t(
                  "Outside the lab target. Adjust the values or rehearse the failure.",
                  "Laboratuvar hedefi karşılanmıyor. Değerleri değiştirin veya başarısızlık provasını çalıştırın.",
                )}
          </p>
          {!o && !busy && (
            <small>
              {t(
                "Preview only. Review the plan before starting the simulation.",
                "Önizleme hazır. Simülasyonu başlatmadan önce planı inceleyin.",
              )}
            </small>
          )}
        </div>
      )}
      <p>{hint}</p>
      <div
        style={{ display: idea ? "none" : "flex", flexWrap: "wrap", gap: 18 }}
      >
        {[first, second].map((label, i) => (
          <label key={i}>
            {label}{" "}
            <select
              aria-label={label}
              disabled={busy || learned || drafting || !!idea}
              value={learned ? (i === 0 ? o.A : o.B) : values[i]}
              onChange={(e) =>
                setValues(
                  values.map((v, j) => (i === j ? Number(e.target.value) : v)),
                )
              }
            >
              {Array.from({ length: 10 }, (_, n) => (
                <option key={n} value={n + 1}>
                  {n + 1}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <p>
        <small>
          {t(
            "AI orders the Ansible checks. Only service recovery and a verified rollback together qualify for case memory.",
            "AI, Ansible kontrollerinin sırasını belirler. Yalnızca servis sağlığı ve geri dönüş birlikte doğrulanırsa çözüm vaka hafızasına eklenir.",
          )}
        </small>
      </p>
      <p>
        {t(
          "You choose the parameters. A successful rehearsal does not predict production success or authorize deployment.",
          "Değerleri siz belirlersiniz. Başarılı prova, canlıda başarı garantisi veya uygulama yetkisi vermez.",
        )}
      </p>
      {o &&
        (learned ||
          !pair ||
          o.A !== pair.Original.A ||
          o.B !== pair.Original.B) && (
          <div role="status">
            <strong>
              {learned
                ? t(
                    "Both checks passed · Saved to case memory",
                    "İki kontrol geçti · Vaka hafızasına kaydedildi",
                  )
                : o.Outcome === "error"
                  ? t(
                      "Simulation unavailable. Nothing learned.",
                      "Simülasyon tamamlanamadı. Çözüm öğrenilmedi.",
                    )
                  : t(
                      "Health or rollback check failed. Adjust the parameters and retry. Nothing learned.",
                      "Sağlık veya geri dönüş kontrolü başarısız. Değerleri değiştirip tekrar deneyin. Çözüm öğrenilmedi.",
                    )}
            </strong>
            <p>
              {o.Sequence === "fault"
                ? t(
                    "Rollback first, then health",
                    "Önce geri dönüş, ardından sağlık kontrolü",
                  )
                : t(
                    "Health first, then rollback",
                    "Önce sağlık kontrolü, ardından geri dönüş",
                  )}
            </p>
          </div>
        )}
      {!learned && (
        <button
          disabled={busy || drafting || (!!idea && !sequence)}
          onClick={() =>
            submit(
              "custom-" +
                (sequence ? sequence + "-" : "") +
                values.join("-") +
                "-" +
                r.ID,
            )
          }
        >
          {saving
            ? t("Simulation complete", "Simülasyon tamamlandı")
            : comparing
              ? busy
                ? t(
                    "Running four Ansible checks…",
                    "Dört Ansible kontrolü çalışıyor…",
                  )
                : t(
                    "Suggest an alternative and simulate both",
                    "Alternatif öner ve iki planı simüle et",
                  )
              : busy
                ? t("Simulating…", "Simülasyon sürüyor…")
                : t(
                    "Simulate my solution with Ansible",
                    "Çözümümü Ansible ile simüle et",
                  )}
        </button>
      )}
      {pair && (
        <section aria-live="polite" style={{ marginTop: 16 }}>
          <div className="line">
            <h4>
              {t("Last Ansible comparison", "Son Ansible karşılaştırması")}
            </h4>
            <small>{new Date(pair.At * 1000).toLocaleString()}</small>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            {comparisonResult(
              pair.Original,
              t("Operator plan", "Operatör planı"),
            )}
            {comparisonResult(
              pair.Suggested,
              t("AI alternative", "AI alternatifi"),
            )}
          </div>
          <p>
            {t(
              "The AI chose among plans that reach the target with the smallest total parameter change.",
              "AI, hedefi karşılayan ve iki değerde toplam değişikliği en az olan planlar arasından seçim yaptı.",
            )}
          </p>
          <p>
            {verified
              ? t(
                  "Both checks passed for the alternative.",
                  "Alternatif iki kontrolden de geçti.",
                )
              : t(
                  "The alternative could not be verified. Do not adopt it.",
                  "Alternatif doğrulanamadı. Bu planı kullanmayın.",
                )}
          </p>
          {!learned && verified && (
            <>
              {pair.ID && Date.now() < (pair.At + 900) * 1000 ? (
                <>
                  <p>
                    {t(
                      "Save the tested AI values for similar cases. No rerun or live change.",
                      "Denenen AI değerlerini benzer vakalarda öncelikli öneri olarak kaydeder. Simülasyon tekrarlanmaz ve canlıya uygulanmaz.",
                    )}
                  </p>
                  <button
                    disabled={busy || drafting}
                    onClick={async () => {
                      setSaving(true);
                      try {
                        await submit("adopt-" + pair.ID);
                      } finally {
                        setSaving(false);
                      }
                    }}
                  >
                    {saving
                      ? t("Saving…", "Kaydediliyor…")
                      : t(
                          "Approve and save to case memory",
                          "Onayla ve vaka hafızasına kaydet",
                        )}
                  </button>
                </>
              ) : (
                <small>
                  {t(
                    "Run a new comparison to approve.",
                    "Onay için karşılaştırmayı yenileyin.",
                  )}
                </small>
              )}
              <button
                disabled={
                  busy ||
                  drafting ||
                  (!idea && x === pair.Suggested.A && y === pair.Suggested.B)
                }
                onClick={() => {
                  changeIdea("");
                  setValues([pair.Suggested.A, pair.Suggested.B]);
                }}
              >
                {t("Use AI values", "AI değerlerini forma al")}
              </button>
            </>
          )}
        </section>
      )}
    </section>
  );
}
function AlarmAnalysis({
  org,
  alarm,
  t,
}: {
  org: number;
  alarm: DeviceCase;
  t: Translator;
}) {
  const [answer, setAnswer] = React.useState<Diagnosis>();
  const [error, fail] = React.useState(false);
  const [run, setRun] = React.useState("");
  const [revision, retry] = React.useState(0);
  const [rejectReason, setRejectReason] = React.useState("");
  const suffix = org + "/" + alarm.Alert + "/" + alarm.Created;
  async function compare(a: Diagnosis, action: string, active: () => boolean) {
    if (!active()) return;
    setRun("busy");
    try {
      const result = (await getBackendSrv().post(
        base + "msp/trial-" + action + "/" + suffix,
        {},
      )) as {
        Review: Comparison;
        Previous?: Comparison | null;
        Alternatives: Variant[] | null;
      };
      const r = result.Review;
      if (
        r.Org !== org ||
        r.Profile !== a.Evidence.Profile ||
        r.Stamp !== alarm.Created ||
        !r.ID
      )
        throw Error();
      if (!active()) return;
      setRejectReason("");
      setAnswer({
        ...a,
        Previous: result.Previous,
        Review: r,
        Alternatives: result.Alternatives,
        CanDecide: r.State === "pending",
        CanPropose:
          r.State === "exhausted" && r.Operator?.Outcome !== "learned",
        CanTryAlternative: false,
        AutoCompare: false,
      });
      setRun("");
    } catch {
      if (active()) setRun("blocked");
    }
  }
  React.useEffect(() => {
    let active = true;
    setAnswer(undefined);
    setRejectReason("");
    fail(false);
    setRun("");
    async function load() {
      try {
        const a = await getBackendSrv().get<Diagnosis>(
          base + "msp/diagnose/" + suffix,
        );
        if (
          a.Org !== org ||
          a.Alert !== alarm.Alert ||
          a.Created !== alarm.Created ||
          !a.Evidence
        )
          throw Error();
        if (active) setAnswer(a);
        if (a.AutoCompare && a.CanTryAlternative && a.Confidence?.Held)
          await compare(a, "compare", () => active);
      } catch {
        if (active) fail(true);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [suffix, revision]);
  const variantNames: Labels = {
    archive: t(
      "Archive 20 units of inactive data",
      "20 birim etkin olmayan veriyi arşivle",
    ),
    compress: t(
      "Save 18 units by compression",
      "Sıkıştırmayla 18 birim alan kazan",
    ),
    standby: t(
      "Activate the standby collector",
      "Yedek toplayıcıyı etkinleştir",
    ),
    relay: t("Use the log relay", "Log aktarım servisini kullan"),
    forward: t("Forward Security events", "Security olaylarını yönlendir"),
    journal: t(
      "Read Security from the event journal",
      "Security kayıtlarını olay günlüğünden al",
    ),
    secondary: t("Use the secondary endpoint", "İkincil izleme hedefine geç"),
    mirror: t("Use the mirror endpoint", "İzleme için ayna hedefi kullan"),
    inherit: t("Inherit the 60 s policy", "60 sn aralığını üst politikadan al"),
    schedule: t(
      "Use an independent 60 s schedule",
      "Bağımsız 60 sn zamanlama kullan",
    ),
  };
  const risks: Labels = {
    archive: t(
      "Archived data may take longer to retrieve.",
      "Arşivden geri okuma gecikebilir.",
    ),
    compress: t("Temporary CPU load.", "Geçici CPU yükü."),
    standby: t(
      "Collector handover can briefly interrupt delivery.",
      "Toplayıcı geçişinde kısa kesinti olabilir.",
    ),
    relay: t("Adds a relay dependency.", "Aktarım servisine bağımlılık ekler."),
    journal: t(
      "Reading saved events may duplicate records.",
      "Günlükten okuma yinelenen kayıt üretebilir.",
    ),
    forward: t(
      "Requires a forwarding path.",
      "Olay yönlendirme bağlantısı gerektirir.",
    ),
    secondary: t(
      "The secondary target may have a different latency.",
      "İkincil hedef gecikmesi farklı olabilir.",
    ),
    mirror: t(
      "A mirror can lag behind its source.",
      "Ayna hedef geriden gelebilir.",
    ),
    inherit: t(
      "Changes to the parent policy affect sampling.",
      "Üst politika değişirse ölçüm aralığı etkilenir.",
    ),
    schedule: t("Schedules may overlap.", "Zamanlamalar çakışabilir."),
  };
  function comparisonPanel(a: Diagnosis, r: Comparison) {
    const reasons: Labels = {
      risk: t("Operational risk too high", "Operasyonel risk yüksek"),
      mismatch: t("Unsuitable for this environment", "Ortama uygun değil"),
      evidence: t("Insufficient evidence", "Kanıt yetersiz"),
      timing: t("Outside the maintenance window", "Bakım zamanı uygun değil"),
    };
    const impact: Labels = {
      risk: "−10",
      mismatch: "−12",
      evidence: "−6",
      timing: "0",
    };
    const updated = a.Alternatives?.find((v) => v.Method === r.Winner);
    const oldScore = a.Previous?.Results.find(
      (v) => v.Method === r.PreviousMethod,
    )?.Score;
    const newScore = a.Alternatives?.find(
      (v) => v.Method === r.PreviousMethod,
    )?.Score;
    const original = r.Results.find((v) => v.Method === r.Winner);
    const policies: Labels = {
      risk: t(
        "Only a lower-risk alternative qualifies.",
        "Yalnızca daha düşük riskli bir alternatif seçilebilir.",
      ),
      mismatch: t(
        "A different method is required for this environment.",
        "Bu ortam için farklı bir yöntem gerekiyor.",
      ),
      evidence: t(
        "Two consecutive successful Ansible trials are required.",
        "Art arda iki başarılı Ansible provası gerekiyor.",
      ),
      timing: t(
        "Consider only for the next maintenance window. Nothing is scheduled.",
        "Yalnız sonraki bakım penceresi için değerlendirin. Zamanlama yapılmadı.",
      ),
    };
    const state: Labels = {
      exhausted: t(
        "No eligible alternative remains",
        "Uygun alternatif kalmadı",
      ),
      pending: t("Awaiting operator approval", "Operatör onayı bekliyor"),
      approved: t("Approved for the lab", "Laboratuvar için onaylandı"),
      rejected: t("Rejected by operator", "Operatör reddetti"),
      failed: t("No healthy alternative", "Sağlıklı alternatif bulunamadı"),
      offline: t(
        "AI unavailable. Reanalyze to review saved results.",
        "AI kullanılamıyor. Kayıtlı sonuçlar için analizi yenileyin.",
      ),
      assessing: t("Review in progress", "Değerlendirme sürüyor"),
    };
    return (
      <section style={{ padding: "14px 0" }}>
        <div className="line">
          <h3>
            {t("Ansible trial comparison", "Ansible prova karşılaştırması")}
          </h3>
          <strong>{state[r.State]}</strong>
        </div>
        <small>
          {t(
            "Only healthy results qualify. Lower risk first, then higher confidence.",
            "Yalnızca sağlıklı sonuçlar seçilir. Önce düşük risk, ardından yüksek güven puanı dikkate alınır.",
          )}
        </small>
        {r.Parent && r.PreviousMethod && r.PreviousReason && (
          <div
            style={{
              padding: 12,
              borderLeft: "3px solid #f4b861",
              margin: "12px 0",
              background: "#142338",
            }}
          >
            <strong>
              {t("Rejected recommendation", "Reddedilen öneri")} ·{" "}
              {variantNames[r.PreviousMethod]}
            </strong>
            <p>
              {reasons[r.PreviousReason]} · {policies[r.PreviousReason]}
            </p>
            {oldScore !== undefined && newScore !== undefined && (
              <p>
                {t("Confidence after decision", "Karar sonrası güven")} ·{" "}
                {oldScore} → {newScore}/100
              </p>
            )}
            {r.Operator?.Outcome === "learned" ? null : r.State ===
              "exhausted" ? (
              <b>
                {t(
                  "Manual review required. No further automatic trials.",
                  "Operatör incelemesi gerekiyor. Otomatik provalar durdu.",
                )}
              </b>
            ) : (
              !!r.Checks && (
                <b>
                  {t("Successful new trials", "Başarılı yeni prova sayısı")} ·{" "}
                  {r.Checks}
                </b>
              )
            )}
          </div>
        )}
        {r.State === "exhausted" && (
          <OperatorPlan
            key={r.ID + (r.Pair?.ApprovedAt || "")}
            suffix={suffix}
            r={r}
            t={t}
            enabled={!!a.CanPropose}
            busy={!!run}
            submit={(action) => compare(a, action, () => true)}
          />
        )}
        {r.Results.map((v) => (
          <div
            key={v.Method}
            style={{
              padding: "10px 12px",
              marginTop: 8,
              borderLeft:
                v.Method === r.Winner
                  ? "3px solid #54e0bf"
                  : "3px solid #45546b",
              background: "#142338",
            }}
          >
            <div className="line">
              <strong>{variantNames[v.Method]}</strong>
              <b>{v.Score}/100</b>
            </div>
            <div>
              {v.Outcome === "healthy"
                ? t("Healthy", "Sağlıklı")
                : t("Failed · excluded", "Başarısız · elendi")}{" "}
              ·{" "}
              {v.Risk === "low"
                ? t("Low risk", "Düşük risk")
                : t("Medium risk", "Orta risk")}{" "}
              · {v.Success}/{v.Total} {t("successful trials", "başarılı prova")}
            </div>
            <small>{risks[v.Method]}</small>
            {v.Feedback && (
              <div style={{ marginTop: 6 }}>
                {t("Trial score", "Prova puanı")}{" "}
                {Math.floor((100 * v.Success) / (v.Total + 2))} ·{" "}
                {t("Operator adjustment", "Operatör etkisi")}{" "}
                {v.Score > Math.floor((100 * v.Success) / (v.Total + 2))
                  ? "+"
                  : ""}
                {v.Score - Math.floor((100 * v.Success) / (v.Total + 2))}
                {v.Feedback.Last && (
                  <details>
                    <summary style={{ cursor: "pointer" }}>
                      {v.Feedback.approve} {t("approvals", "onay")} ·{" "}
                      {v.Feedback.risk +
                        v.Feedback.mismatch +
                        v.Feedback.evidence +
                        v.Feedback.timing}{" "}
                      {t("rejections", "ret")}
                    </summary>
                    {Object.entries(reasons).map(([code, label]) => {
                      const count =
                        v.Feedback?.[code as keyof OperatorFeedback];
                      return count ? (
                        <div key={code}>
                          {label} · {count}
                        </div>
                      ) : null;
                    })}
                  </details>
                )}
              </div>
            )}
          </div>
        ))}
        {r.Winner && (
          <p>
            <b>
              {r.Parent
                ? t("New recommendation", "Yeni öneri")
                : t("AI selection", "AI seçimi")}{" "}
              · {variantNames[r.Winner]}
            </b>
            <br />
            {r.Next === "verify"
              ? t(
                  "Verify the result with an independent probe.",
                  "Sonucu bağımsız bir sağlık kontrolüyle doğrulayın.",
                )
              : t(
                  "Watch for recurrence.",
                  "Sorunun tekrarlanıp tekrarlanmadığını izleyin.",
                )}
          </p>
        )}
        <p>
          {t(
            "Decisions inform future recommendations. Trial counts, deployments and alarms stay unchanged.",
            "Kararlar sonraki önerileri etkiler. Prova sayıları değişmez, uygulama yapılmaz ve alarm kapanmaz.",
          )}
        </p>
        {r.State === "pending" && a.CanDecide && (
          <>
            <label>
              {t("Rejection reason", "Ret gerekçesi")}{" "}
              <select
                value={rejectReason}
                disabled={!!run}
                onChange={(e) => setRejectReason(e.target.value)}
              >
                <option value="">
                  {t("Required to reject", "Ret için seçim yapın")}
                </option>
                {Object.entries(reasons).map(([code, label]) => (
                  <option key={code} value={code}>
                    {label} ({impact[code]})
                  </option>
                ))}
              </select>
            </label>
            <p>
              <small>
                {t(
                  "Approval +3 · Last 20 decisions per method · Adjustment limited to −20…+9",
                  "Onay +3 · Yöntem başına son 20 karar · Toplam etki −20 ile +9 arasında",
                )}
              </small>
            </p>
            <div className="line">
              <button
                disabled={!!run || !!rejectReason}
                onClick={() => compare(a, "approve-" + r.ID, () => true)}
              >
                {t(
                  "Approve lab recommendation",
                  "Laboratuvar önerisini onayla",
                )}
              </button>
              <button
                disabled={!!run || !rejectReason}
                onClick={() =>
                  compare(a, "reject-" + rejectReason + "-" + r.ID, () => true)
                }
              >
                {t("Reject recommendation", "Öneriyi reddet")}
              </button>
            </div>
          </>
        )}
        {r.Reason && (
          <p>
            {t("Rejection reason", "Ret gerekçesi")} · {reasons[r.Reason]}
          </p>
        )}
        {r.Decided > 0 && updated && original && (
          <p>
            <strong>
              {t("Confidence after decision", "Karar sonrası güven")} ·{" "}
              {original.Score} → {updated.Score}/100
            </strong>
          </p>
        )}
        {r.Decided > 0 && (
          <small>{new Date(r.Decided * 1000).toLocaleString()}</small>
        )}
      </section>
    );
  }
  async function alternative(method: string) {
    if (run || !answer?.CanTryAlternative || !answer.Confidence?.Held) return;
    setRun("busy");
    try {
      const result = (await getBackendSrv().post(
        base + "msp/trial-alt-" + method + "/" + suffix,
        {},
      )) as {
        Org: number;
        Stamp: number;
        Profile: string;
        Method: string;
        Outcome: string;
        Choices: Variant[] | null;
      };
      if (
        result.Org !== org ||
        result.Stamp !== alarm.Created ||
        result.Profile !== answer.Evidence.Profile ||
        result.Method !== method
      )
        throw Error();
      setAnswer({
        ...answer,
        Review: null,
        CanDecide: false,
        Alternatives: result.Choices,
        CanTryAlternative: false,
      });
      setRun((result.Outcome === "healthy" ? "ok/" : "failed/") + method);
    } catch {
      setRun("blocked");
    }
  }
  async function trial(mode: "normal" | "fault") {
    if (!answer?.CanCheck || run) return;
    setRun("busy");
    try {
      const h = (await getBackendSrv().post(
        base + "msp/trial-" + mode + "/" + suffix,
        {},
      )) as HealthTrial & { Confidence: Confidence | null };
      if (
        h.Org !== org ||
        h.Stamp !== alarm.Created ||
        h.Profile !== answer.Evidence.Profile ||
        h.Mode !== mode
      )
        throw Error();
      setAnswer({
        ...answer,
        Confidence: h.Confidence,
        CanCheck: !!h.Confidence && !h.Confidence.Held,
        Trials: [h, ...(answer.Trials || [])].slice(0, 5),
      });
      setRun("recorded");
      if (h.Confidence?.Held) retry(revision + 1);
    } catch {
      setRun("blocked");
    }
  }
  async function simulate() {
    if (!answer?.CanCheck || run) return;
    setRun("busy");
    try {
      const status = (await getBackendSrv().post(
        base + "msp/rehearse/" + suffix,
        {},
      )) as Record<string, string>;
      setRun(status[org] === "checked" ? "checked" : "blocked");
    } catch {
      setRun("blocked");
    }
  }
  const reasons: Labels = {
    channel_gap: t(
      "Security is excluded while Application and System are still collected.",
      "Application ve System toplanırken Security kanalı kapsam dışında.",
    ),
    stopped: t(
      "Alloy is installed but stopped. The service event supports a local collection outage.",
      "Alloy kurulu ancak çalışmıyor. Servis kaydı yerel log iletiminin durduğunu destekliyor.",
    ),
    routing: t(
      "The configured monitoring route is stale while the primary endpoint is ready.",
      "Birincil uç nokta hazır, izleme rotası ise eski hedefi gösteriyor.",
    ),
    interval: t(
      "The polling interval is 300 seconds instead of the approved 60 seconds.",
      "Ölçüm aralığı onaylı 60 saniye yerine 300 saniye.",
    ),
    conflict: t(
      "The warning conflicts with the latest measured state. Verify the target and event time.",
      "Uyarı son ölçümle çelişiyor. Hedefi ve olay zamanını doğrulayın.",
    ),
    pressure: t(
      "Disk use reached the 80% lab threshold. The warning supports capacity pressure. The growing file or process is still unknown.",
      "Disk kullanımı %80 laboratuvar eşiğine ulaştı. Alan uyarısı kapasite sorununu destekliyor. Hangi dosya veya sürecin büyüdüğü henüz bilinmiyor.",
    ),
    mismatch: t(
      "The warning conflicts with usage below 80%. A different volume or threshold may have triggered the alert.",
      "Alan uyarısı ile %80 altındaki kullanım çelişiyor. Alarm başka bir birime veya farklı bir eşiğe bağlı olabilir.",
    ),
    recovery: t(
      "The channel resumed logging. A temporary interruption is possible.",
      "Kanal tekrar log gönderdi. Geçici bir kesinti yaşanmış olabilir.",
    ),
    insufficient: t(
      "Evidence does not identify the cause.",
      "Nedeni belirlemek için yeterli kanıt yok.",
    ),
  };
  const actions: Labels = {
    channel_gap: t(
      "Check the collector's event log permissions. Simulate adding Security and verify that all three channels deliver events.",
      "Toplayıcının olay günlüğü izinlerini kontrol edin. Security kanalını eklemeyi simüle edin ve üç kanalın da olay ilettiğini doğrulayın.",
    ),
    stopped: t(
      "Check the service exit reason and configuration. Simulate starting the installed agent and verify its heartbeat.",
      "Servisin durma nedenini ve yapılandırmasını inceleyin. Kurulu ajanı başlatmayı simüle edin ve yaşam sinyalini doğrulayın.",
    ),
    routing: t(
      "Confirm the intended destination. Simulate switching the monitoring route to the ready primary endpoint and retest the probe.",
      "Hedefi doğrulayın. İzleme rotasını hazır birincil uç noktaya almayı simüle edin ve erişim kontrolünü tekrarlayın.",
    ),
    interval: t(
      "Check the last configuration revision. Simulate restoring the approved interval and verify the sample cadence.",
      "Son yapılandırma sürümünü kontrol edin. Onaylı aralığa dönüşü simüle edin ve ölçüm sıklığını doğrulayın.",
    ),
    conflict: t(
      "Compare the alert and the latest probe before planning a change.",
      "Değişiklik planlamadan önce alarm ile son kontrol sonucunu karşılaştırın.",
    ),
    pressure: t(
      "Identify the fastest growing files and verify the latest backup. If growth continues, test a 25% capacity increase and recheck free space.",
      "En hızlı büyüyen dosyaları belirleyin ve son yedeği doğrulayın. Büyüme sürüyorsa %25 kapasite artışını deneyip boş alanı tekrar kontrol edin.",
    ),
    mismatch: t(
      "Compare the rule's volume, threshold and timestamp with the same metric before changing capacity.",
      "Kapasiteyi değiştirmeden önce kuraldaki disk birimini, eşiği ve zamanı aynı metrikle karşılaştırın.",
    ),
    recovery: t(
      "Check the event timestamps and collector health before restarting anything.",
      "Yeniden başlatmadan önce olay zamanlarını ve toplayıcı sağlığını kontrol edin.",
    ),
    insufficient: t(
      "Verify the alert target and restore missing telemetry before another review.",
      "Alarmın hedefini ve eksik verilerin iletimini doğrulayıp analizi tekrarlayın.",
    ),
  };
  const next: Labels = {
    scope: t("Review channel selection", "Kanal seçimini inceleyin"),
    service: t("Inspect service state", "Servis durumunu inceleyin"),
    route: t("Verify the monitoring route", "İzleme rotasını doğrulayın"),
    baseline: t(
      "Compare the approved interval",
      "Onaylı aralıkla karşılaştırın",
    ),
    growth: t("Inspect file growth", "Dosya büyümesini inceleyin"),
    threshold: t("Verify the threshold", "Eşiği doğrulayın"),
    collector: t("Check collector health", "Toplayıcı sağlığını inceleyin"),
    compare: t(
      "Compare with the last healthy configuration",
      "Son sağlıklı yapılandırmayla karşılaştırın",
    ),
  };
  const a = answer,
    e = a?.Evidence;
  const testPlans: Labels = {
    channels: t(
      "Event channels · Application + System → add Security",
      "Olay kanalları · Application ve System kapsamına Security ekleme",
    ),
    alloy: t(
      "Installed Alloy service · stopped → running",
      "Kurulu Alloy servisi · durmuş → çalışıyor",
    ),
    monitor: t(
      "Monitoring route · stale → primary",
      "İzleme rotası · eski hedef → birincil hedef",
    ),
    drift: t(
      "Polling interval · 300 s → 60 s",
      "Ölçüm aralığı · 300 sn → 60 sn",
    ),
    disk: t(
      "Test disk · 95 units used, capacity 100 → 125 units",
      "Test diski · 95 birim kullanım, kapasite 100 → 125 birim",
    ),
  };
  const status = (value: number, yes: string, no: string) =>
    value === 1 ? yes : value === 0 ? no : "—";
  const signals: Labels = e
    ? {
        channels:
          "Security · " +
          status(
            e.Signal,
            t("Included", "Kapsamda"),
            t("Excluded", "Kapsam dışı"),
          ) +
          " · " +
          t("Other channels", "Diğer kanallar") +
          " " +
          (e.Prerequisite >= 0 ? e.Prerequisite + "/2" : "—"),
        alloy:
          status(
            e.Prerequisite,
            t("Installed", "Kurulu"),
            t("Absent", "Kurulu değil"),
          ) +
          " · " +
          status(e.Signal, t("Running", "Çalışıyor"), t("Stopped", "Durmuş")),
        monitor:
          status(
            e.Signal,
            t("Primary route", "Birincil rota"),
            t("Stale route", "Eski rota"),
          ) +
          " · " +
          status(
            e.Prerequisite,
            t("Primary ready", "Birincil hedef hazır"),
            t("Primary unavailable", "Birincil hedef hazır değil"),
          ),
        drift:
          t("Current / approved", "Mevcut / onaylı") +
          " · " +
          (e.Signal >= 0 && e.Prerequisite >= 0
            ? e.Signal + " / " + e.Prerequisite + t(" s", " sn")
            : "—"),
      }
    : {};
  const percent = (n: number) => (n >= 0 ? n + "%" : "—");
  return (
    <article
      style={{
        margin: "12px 0",
        borderLeft: "3px solid #54e0bf",
        background: "#0c1928",
      }}
      aria-live="polite"
    >
      <div className="line">
        <h3>
          {t("Root cause analysis", "Kök neden analizi")} · {alarm.Alert}
        </h3>
        {(error || a) && (
          <button disabled={run === "busy"} onClick={() => retry(revision + 1)}>
            {t("Analyze again", "Yeniden analiz et")}
          </button>
        )}
      </div>
      {error ? (
        <p role="alert">
          {t(
            "Check access and refresh the alert. Analysis unavailable.",
            "Analiz alınamadı. Erişimi kontrol edin ve alarmı yenileyin.",
          )}
        </p>
      ) : !a || !e ? (
        <p>
          {t(
            "Reviewing metrics, logs and history locally…",
            "Metrikler, loglar ve geçmiş vakalar yerel modelle inceleniyor…",
          )}
        </p>
      ) : (
        <>
          <strong className={a.Model === a.Finding ? "low" : "medium"}>
            {!a.Model
              ? t(
                  "Local AI unavailable · Evidence only",
                  "Yerel AI kullanılamıyor · Yalnızca kanıtlar",
                )
              : a.Model !== a.Finding
                ? t(
                    "Model and evidence disagree · Review required",
                    "Model ve kanıtlar uyuşmuyor · İnceleme gerekli",
                  )
                : t("Local AI · Likely cause", "Yerel AI · Olası neden")}
          </strong>
          {a.Model && a.Model !== a.Finding && (
            <p>
              {t("AI hypothesis", "AI varsayımı")} ·{" "}
              {
                (
                  {
                    channel_gap: t(
                      "Missing Security channel",
                      "Security kanalı eksik",
                    ),
                    stopped: t("Service stopped", "Servis durmuş"),
                    routing: t("Stale route", "Eski rota"),
                    interval: t("Interval drift", "Aralık değişmiş"),
                    conflict: t("Conflicting evidence", "Çelişkili kanıt"),
                    pressure: t("Capacity pressure", "Kapasite sorunu"),
                    mismatch: t("Signal mismatch", "Ölçüm uyuşmazlığı"),
                    recovery: t("Recovery", "Toparlanma"),
                    insufficient: t("Insufficient evidence", "Yetersiz veri"),
                  } as Labels
                )[a.Model]
              }
            </p>
          )}
          {a.Model === a.Finding &&
            a.Finding !== "insufficient" &&
            !signals[e.Profile] && (
              <p>
                {a.Next === "growth"
                  ? t(
                      "File growth may be reducing free space. Compare file sizes over time.",
                      "Dosya büyümesi boş alanı azaltıyor olabilir. Dosya boyutlarını zaman içinde karşılaştırın.",
                    )
                  : a.Next === "threshold"
                    ? t(
                        "The configured threshold may not match the expected threshold.",
                        "Kuraldaki eşik beklenen değerden farklı olabilir.",
                      )
                    : a.Next === "collector"
                      ? t(
                          "A temporary collection issue is possible.",
                          "Toplayıcıda geçici kesinti yaşanmış olabilir.",
                        )
                      : a.Finding === "mismatch"
                        ? t(
                            "The alert and usage may refer to different volumes.",
                            "Alarm ve ölçüm farklı disk birimlerine ait olabilir.",
                          )
                        : e.Similar
                          ? t(
                              "The issue may be recurring. Compare current conditions with the previous case.",
                              "Sorun tekrarlıyor olabilir. Güncel koşulları önceki vakayla karşılaştırın.",
                            )
                          : t(
                              "Verify the monitored baseline.",
                              "İzlenen başlangıç değerini doğrulayın.",
                            )}
              </p>
            )}
          <small>{t("Evidence assessment", "Kanıt değerlendirmesi")}</small>
          <p>{reasons[a.Finding]}</p>
          <div className="flow" style={{ margin: "10px 0" }}>
            <div>
              <small>
                VictoriaMetrics · {e.Samples} {t("samples", "ölçüm")}
              </small>
              {signals[e.Profile] || (
                <>
                  Disk {percent(e.FirstDisk)} → {percent(e.Disk)}
                </>
              )}
              <small>
                CPU {percent(e.CPU)} · {t("Memory", "Bellek")}{" "}
                {percent(e.Memory)}
              </small>
            </div>
            <div>
              <small>
                Loki · {e.Events} {t("events", "olay")}
              </small>
              {!e.LogsOK
                ? t("Unavailable", "Veri alınamadı")
                : e.Confirmed
                  ? eventLabels(t)[e.Profile] +
                    (e.ChannelRecovered
                      ? t(" · Recovered", " · Toparlandı")
                      : "")
                  : e.Warning
                    ? t("Disk space warning", "Disk alanı uyarısı")
                    : e.ChannelRecovered
                      ? t("Channel recovered", "Kanal düzeldi")
                      : t("No related warning", "İlgili uyarı yok")}
            </div>
            <div>
              <small>
                {t(
                  "Prior cases on this device",
                  "Cihazdaki önceki benzer vakalar",
                )}
              </small>
              {e.Similar
                ? e.Verified +
                  " / " +
                  e.Similar +
                  t(" verified healthy", " vakada sağlık doğrulandı")
                : t("No comparable cases", "Benzer vaka yok")}
            </div>
          </div>
          <small>
            {signals[e.Profile]
              ? t(
                  "Incident window · Profile signals and events −15/+5 min. A check requires three consecutive fault readings.",
                  "Alarm çevresinde senaryo ölçümleri ve olaylar −15/+5 dk. Simülasyon için art arda üç sorunlu ölçüm gerekir.",
                )
              : t(
                  "Incident window · Metrics −60/+5 min, logs −15/+5 min",
                  "Alarm çevresinde metrikler −60/+5 dk, loglar −15/+5 dk",
                )}
          </small>
          <h3>{t("Recommendation", "Çözüm önerisi")}</h3>
          {a.Confidence && (
            <div style={{ marginBottom: 12 }}>
              <strong>
                {t("Intervention confidence", "Müdahale güveni")} ·{" "}
                {a.Confidence.Total
                  ? a.Confidence.Score + "/100"
                  : t("No history", "Geçmiş yok")}
              </strong>
              {a.Confidence.Total > 0 && (
                <div>
                  {t("Success", "Başarı")} · {a.Confidence.Success}/
                  {a.Confidence.Total} (
                  {Math.round(
                    (100 * a.Confidence.Success) / a.Confidence.Total,
                  )}
                  %) · {t("Consecutive failures", "Ardışık başarısızlık")}{" "}
                  {a.Confidence.FailuresInRow}
                </div>
              )}
              <small>
                {t(
                  "Last 20 normal outcomes for this customer and intervention. Confidence discounts small samples. Fault tests excluded.",
                  "Bu müşteri ve müdahale için son 20 normal sonuç. Az örnek güveni düşürür. Kasıtlı hata testleri hariç.",
                )}
              </small>
            </div>
          )}
          {!a.Confidence ? (
            <p role="alert">
              {t(
                "History unavailable. Recommendations paused.",
                "Geçmiş alınamadı. Öneriler durduruldu.",
              )}
            </p>
          ) : a.Confidence.Held ? (
            <div role="alert">
              <strong>
                {t(
                  "Repeated failures · Recommendation paused",
                  "Tekrarlayan başarısızlık · Öneri durduruldu",
                )}
              </strong>
              <p>
                {a.Next === "logs"
                  ? t(
                      "Inspect failed health probes and logs.",
                      "Başarısız sağlık kontrollerini ve logları inceleyin.",
                    )
                  : t(
                      "Refer the incident to an operator for review.",
                      "Vakayı operatör incelemesine iletin.",
                    )}{" "}
                {t(
                  "Only an independent successful normal run can restore this recommendation.",
                  "Öneri için bağımsız bir normal müdahalenin başarılı olması gerekir.",
                )}
              </p>
            </div>
          ) : (
            <>
              {a.Model === a.Finding && a.Next && (
                <strong>{next[a.Next]}</strong>
              )}
              <p>{actions[a.Finding]}</p>
            </>
          )}
          {a.CanCheck && a.Confidence && !a.Confidence.Held ? (
            <>
              <small>
                {testPlans[e.Profile || "disk"]} ·{" "}
                {t(
                  "Choose one check or disposable lab trial within five minutes.",
                  "Beş dakika içinde bir plan kontrolü veya geçici laboratuvar provası seçin.",
                )}
              </small>
              <button
                style={{ marginTop: 10 }}
                disabled={!!run}
                onClick={simulate}
              >
                {run === "busy"
                  ? t("Checking…", "Kontrol ediliyor…")
                  : t("Simulate with Ansible", "Ansible ile simüle et")}
              </button>
              <button disabled={!!run} onClick={() => trial("normal")}>
                {t("Test recovery", "İyileşmeyi test et")}
              </button>
              <button disabled={!!run} onClick={() => trial("fault")}>
                {t("Test failure and rollback", "Hata ve geri dönüşü test et")}
              </button>
              {run === "checked" && (
                <p className="low">
                  {t(
                    "Plan verified. No changes applied.",
                    "Plan doğrulandı. Değişiklik uygulanmadı.",
                  )}
                </p>
              )}
              {run === "blocked" && (
                <p role="alert">
                  {t(
                    "Check unavailable. Refresh the analysis and permissions.",
                    "Plan doğrulanamadı. Analizi ve yetkileri yenileyin.",
                  )}
                </p>
              )}
            </>
          ) : a.Confidence?.Held ? null : (
            <small>
              {t(
                "Simulation unavailable for this evidence or role.",
                "Bu kanıtlar veya yetki düzeyi için simülasyon kapalı.",
              )}
            </small>
          )}
          {a.Confidence?.Held && (
            <section>
              <h3>
                {t(
                  "Alternatives from case history",
                  "Vaka geçmişinden alternatifler",
                )}
              </h3>
              <small>
                {t(
                  "Lab only · Risks are catalog estimates. The original plan remains paused.",
                  "Yalnız laboratuvar · Riskler katalog tahminidir. İlk plan durdurulmuş kalır.",
                )}
              </small>
              {run === "busy" && a.AutoCompare && (
                <p role="status">
                  {t(
                    "Testing all eligible alternatives with Ansible…",
                    "Uygun alternatiflerin tümü Ansible ile sınanıyor…",
                  )}
                </p>
              )}
              {a.Review && a.Review.State !== "exhausted" && (
                <PriorityPlan r={a.Review} t={t} />
              )}
              {a.Review && a.Review.State !== "none" ? (
                comparisonPanel(a, a.Review)
              ) : a.Alternatives?.length ? (
                a.Alternatives.map((v, i) => (
                  <div
                    key={v.Method}
                    style={{
                      padding: "12px 0",
                      borderBottom: "1px solid #324458",
                    }}
                  >
                    <div className="line">
                      <strong>
                        {i + 1}. {variantNames[v.Method]}
                      </strong>
                      <b>{v.Score}/100</b>
                    </div>
                    <div>
                      {v.Success}/{v.Total}{" "}
                      {t(
                        "successful trials · Last success",
                        "başarılı prova · Son başarı",
                      )}{" "}
                      {new Date(v.LastSuccess * 1000).toLocaleString()}
                    </div>
                    {a.CanTryAlternative && !a.AutoCompare && (
                      <button
                        disabled={!!run}
                        onClick={() => alternative(v.Method)}
                      >
                        {t("Simulate with Ansible", "Ansible ile simüle et")} ·{" "}
                        {variantNames[v.Method]}
                      </button>
                    )}
                  </div>
                ))
              ) : (
                <p>
                  {t(
                    "No verified alternative available.",
                    "Doğrulanmış alternatif bulunamadı.",
                  )}
                </p>
              )}
              {run === "busy" && !a.AutoCompare && (
                <p>
                  {a.CanDecide
                    ? rejectReason
                      ? t(
                          "Looking for a different solution and testing it locally…",
                          "Farklı bir çözüm aranıyor ve yerel ortamda sınanıyor…",
                        )
                      : t("Recording decision…", "Karar kaydediliyor…")
                    : t("Running local checks…", "Yerel kontroller çalışıyor…")}
                </p>
              )}
              {run.includes("/") && (
                <p role="status">
                  {variantNames[run.split("/")[1]]} ·{" "}
                  {run.startsWith("ok/")
                    ? t(
                        "Health verified. Result saved.",
                        "Sağlık doğrulandı. Sonuç kaydedildi.",
                      )
                    : t(
                        "Trial failed. Result saved.",
                        "Prova başarısız. Sonuç kaydedildi.",
                      )}
                </p>
              )}
              {run === "blocked" && (
                <p>
                  {t(
                    "Refresh the analysis before retrying.",
                    "Tekrar denemeden önce analizi yenileyin.",
                  )}
                </p>
              )}
            </section>
          )}
          <TrialHistory
            paused={!a.Confidence || a.Confidence.Held}
            items={a.Trials}
            t={t}
          />
        </>
      )}
    </article>
  );
}

type VaultObservation = {
  Target: "node" | "loki" | "postgres" | "ssh" | "snmpv3" | "winrm" | "sql";
  Available: boolean;
  Enabled: boolean;
  Bound: boolean;
  State: string;
  At: number;
  LastTry: number;
  Version: number;
  Value: number;
};
type VaultBoard = { Org: number; Editable: boolean; Items: VaultObservation[] };
function VaultMonitoring({
  t,
  org,
  path,
}: {
  t: Translator;
  org: number;
  path: string;
}) {
  const [data, set] = React.useState<VaultBoard>();
  const [error, fail] = React.useState(false);
  const [busy, lock] = React.useState("");
  const seq = React.useRef(0);
  function accept(v: VaultBoard) {
    if (
      v.Org !== org ||
      !Array.isArray(v.Items) ||
      v.Items.slice(7).some(
        (item) => !/^(docker|server|switch)-[a-f0-9]{24}$/.test(item.Target),
      ) ||
      v.Items.slice(0, 7)
        .map((item) => item.Target)
        .join(",") !== "node,loki,postgres,ssh,snmpv3,winrm,sql"
    )
      throw Error();
    set(v);
    fail(false);
  }
  React.useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      const current = ++seq.current;
      try {
        const v = await getBackendSrv().get<VaultBoard>(path + "/watch");
        if (alive && current === seq.current) accept(v);
      } catch {
        if (alive && current === seq.current) {
          fail(true);
          set(undefined);
        }
      }
      if (alive) timer = setTimeout(read, 15000);
    }
    if (!busy) void read();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [path, busy]);
  async function run(v: VaultObservation, Action: string) {
    if (busy || !data?.Editable) return;
    seq.current++;
    lock(v.Target);
    try {
      accept(
        (await getBackendSrv().post(path + "/watch", {
          Version: v.Version,
          Target: v.Target,
          Action,
        })) as VaultBoard,
      );
    } catch {
      fail(true);
      set(undefined);
    } finally {
      lock("");
    }
  }
  const labels: Labels = {
    idle: t("Not tested", "Test edilmedi"),
    verified: t("Verified", "Doğrulandı"),
    denied: t("Access denied", "Erişim reddedildi"),
    storage: t("Metric not confirmed", "Ölçüm doğrulanamadı"),
    unbound: t("Missing vault binding", "Kasa bağlantısı yok"),
    unavailable: t("Connection unavailable", "Bağlantı sağlanamadı"),
    stopped: t("Stopped", "Durduruldu"),
  };
  return (
    <article aria-label={t("Vault monitoring", "Kasa ile izleme")}>
      <h3>{t("Vault-backed profiles", "Kasaya bağlı profiller")}</h3>
      <small>
        {t(
          "Grafana encrypted settings · Lab HTTPS adapter · Each test writes a sample to VictoriaMetrics and reads it back. Monitoring repeats every 30 seconds.",
          "Grafana şifreli ayarları · Laboratuvar HTTPS bağdaştırıcısı · Her test VictoriaMetrics’e bir örnek yazar ve geri okur. İzleme 30 saniyede bir tekrarlanır.",
        )}
      </small>
      {error ? (
        <p role="alert">
          {t("Monitoring status unavailable.", "İzleme durumu alınamadı.")}
        </p>
      ) : !data ? (
        <p>{t("Loading…", "Yükleniyor…")}</p>
      ) : (
        <div className="kvcols">
          {data.Items.map((v) => {
            const fresh = v.At > 0 && Math.abs(Date.now() / 1000 - v.At) < 90;

            const ok = v.Bound && v.State === "verified" && fresh;
            const [name, metric, unit] = v.Target.startsWith("server-")
              ? [
                  t("HTTP server", "HTTP sunucusu") +
                    " · " +
                    v.Target.slice(7, 13),
                  t("HTTP requests", "HTTP istekleri"),
                  "",
                ]
              : v.Target.startsWith("switch-")
                ? [
                    t("Virtual switch", "Sanal anahtar") +
                      " · " +
                      v.Target.slice(7, 13),
                    t(
                      "Forwarded Ethernet frames",
                      "İletilen Ethernet çerçeveleri",
                    ),
                    "",
                  ]
                : v.Target.startsWith("docker-")
                  ? [
                      "Docker · " + v.Target.slice(7, 15),
                      t("Signed health check", "İmzalı sağlık kontrolü"),
                      "",
                    ]
                  : {
                      node: [
                        t("Linux agent", "Linux ajanı"),
                        "Linux · RSS",
                        "MiB",
                      ],
                      loki: [
                        t("Loki readiness", "Loki hazırlık kontrolü"),
                        "Loki · /ready",
                        "ms",
                      ],
                      postgres: [
                        "PostgreSQL",
                        t("Database size", "Veritabanı boyutu"),
                        "MiB",
                      ],
                      ssh: [
                        "SSH",
                        t("System uptime", "Sistem çalışma süresi"),
                        t("h", "sa"),
                      ],
                      snmpv3: [
                        "SNMPv3",
                        t("Agent uptime", "Ajan çalışma süresi"),
                        t("s", "sn"),
                      ],
                      winrm: ["Windows", "WinRM", ""],
                      sql: ["Microsoft SQL Server", "TDS", ""],
                    }[v.Target];
            return (
              <div className="kvrevision" key={v.Target}>
                <small>
                  {metric} ·{" "}
                  {v.Bound
                    ? v.Available
                      ? t("Vault linked", "Kasa bağlı")
                      : t("Vault slot reserved", "Kasa alanı ayrıldı")
                    : labels.unbound}
                </small>
                <h3>{name}</h3>
                <span className={ok ? "low" : "waiting"}>
                  {v.Enabled
                    ? t("Monitoring enabled", "İzleme açık")
                    : t("Monitoring off", "İzleme kapalı")}{" "}
                  ·{" "}
                  {!v.Available
                    ? t(
                        "No compatible lab target",
                        "Uygun laboratuvar hedefi yok",
                      )
                    : busy === v.Target
                      ? t("Checking…", "Kontrol ediliyor…")
                      : v.State === "verified" && !fresh
                        ? t("Stale sample", "Eski ölçüm")
                        : labels[v.State]}
                </span>
                {v.At > 0 && (
                  <>
                    <b>
                      {v.Value.toFixed(2)} {unit}
                    </b>
                    <small>
                      {t("Last verified sample", "Son doğrulanmış ölçüm")} ·{" "}
                      {new Date(v.At * 1000).toLocaleString(
                        t("en-GB", "tr-TR"),
                      )}
                    </small>
                  </>
                )}
                {data.Editable && v.Available && (
                  <div className="tools">
                    <button
                      aria-label={
                        name +
                        " · " +
                        t("Test connection", "Bağlantıyı test et")
                      }
                      disabled={!!busy || !v.Bound}
                      onClick={() => run(v, "test")}
                    >
                      {t("Test connection", "Bağlantıyı test et")}
                    </button>
                    <button
                      className={v.Enabled ? "" : "active"}
                      disabled={!!busy || (!v.Enabled && !v.Bound)}
                      aria-label={
                        name +
                        " · " +
                        (v.Enabled
                          ? t("Stop monitoring", "İzlemeyi durdur")
                          : t("Verify and monitor", "Doğrula ve izle"))
                      }
                      onClick={() => run(v, v.Enabled ? "stop" : "enable")}
                    >
                      {v.Enabled
                        ? t("Stop monitoring", "İzlemeyi durdur")
                        : t("Verify and monitor", "Doğrula ve izle")}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </article>
  );
}

type LabProfile = { Name: string; Site: string; Kind: string };
type LabInventory = {
  Prefix: string;
  FeedError?: boolean;
  NativePrefix?: string;
  NativeError?: boolean;
  Items: (VaultObservation & {
    Device: string;
    Address: string;
    Ports?: string[];
    Health?: string;
  })[];
};
type LabNetwork = { Site: string; Prefix: string };
type LabPlan = {
  Version: number;
  Profiles: LabProfile[];
  Networks: LabNetwork[];
};
const methods: Labels = {
  winrm: "WinRM",
  ssh: "SSH",
  sql: "SQL Server",
  postgres: "PostgreSQL",
  https: "HTTPS API",
  snmpv3: "SNMPv3",
};
const emptyPlan: LabPlan = { Version: 0, Profiles: [], Networks: [] };
function monitorKind(s: ServerSpec) {
  const kinds: Labels = {
    windows: "winrm",
    linux: "ssh",
    storage: "https",
    switch: "snmpv3",
    firewall: "snmpv3",
    mssql: "sql",
    postgresql: "postgres",
    iis: "https",
    http: "https",
    vcenter: "https",
  };
  return kinds[s.Service || s.OS] || "";
}
// BEGIN PHYSICAL REPLAY
// Synthetic evidence only. This code never resolves a vault reference or opens a connection.
type TrialRole = "linux" | "windows" | "switch";
type TrialMode =
  | "baseline"
  | "conflict"
  | "expired"
  | "missing"
  | "failed"
  | "stopped";
type Lease = {
  org: number;
  address: string;
  identity: string;
  source: "DHCP" | "LLDP";
  age: number;
};
type TrialAsset = {
  org: number;
  identity: string;
  name: string;
  role: TrialRole;
  profile: string;
  stopped: boolean;
};
type TrialBinding = {
  org: number;
  identity: string;
  profile: string;
  kind: string;
  enabled: boolean;
};
type TrialEvidence = {
  org: number;
  identity: string;
  address: string;
  profile: string;
  age: number;
  success: boolean;
  readback: boolean;
};
type TrialSnapshot = {
  leases: Lease[];
  assets: TrialAsset[];
  bindings: TrialBinding[];
  claims: TrialAsset[];
  metrics: TrialEvidence[];
  retries: TrialEvidence[];
};

function trialNetwork(org: number) {
  return org === 1 ? "192.0.2" : org === 2 ? "198.51.100" : "";
}
function trialRange(org: number, prefix: string) {
  const network = trialNetwork(org);
  if (!network || !prefix.startsWith(network + ".")) return;
  const match = /^(0|[1-9][0-9]{0,2})\/(2[4-9]|3[0-2])$/.exec(
    prefix.slice(network.length + 1),
  );
  if (!match) return;
  const start = Number(match[1]),
    size = 2 ** (32 - Number(match[2]));
  if (start > 255 || start % size !== 0) return;
  return { start, end: start + size };
}
function trialFixture(org: number, mode: TrialMode): TrialSnapshot {
  const s: TrialSnapshot = {
    leases: [],
    assets: [],
    bindings: [],
    claims: [],
    metrics: [],
    retries: [],
  };
  const network = trialNetwork(org);
  function add(host: number, name: string, role: TrialRole, kind: string) {
    const address = network + "." + host,
      identity = "asset-" + org + "-" + host,
      profile = "fixture-" + org + "-" + host;
    s.leases.push({
      org,
      address,
      identity,
      source: role === "switch" ? "LLDP" : "DHCP",
      age: 60,
    });
    s.assets.push({ org, identity, name, role, profile, stopped: false });
    s.bindings.push({ org, identity, profile, kind, enabled: true });
    s.metrics.push({
      org,
      identity,
      address,
      profile,
      age: 20,
      success: true,
      readback: true,
    });
  }
  add(40, "web-01", "linux", "ssh");
  add(41, "app-01", "windows", "winrm");
  add(42, "access-01", "switch", "snmpv3");
  add(43, "access-02", "switch", "snmpv3");
  s.metrics[3].readback = false;
  s.leases.push({
    org,
    address: network + ".44",
    identity: "sample-" + org + "-44",
    source: "DHCP",
    age: 30,
  });
  if (mode === "conflict")
    s.leases.push({ ...s.leases[0], identity: "replacement" });
  if (mode === "expired") s.metrics[1].age = 900;
  if (mode === "missing") s.bindings[2].enabled = false;
  if (mode === "failed") s.metrics[0].success = false;
  if (mode === "stopped") s.assets[0].stopped = true;
  // Independent, synthetic follow-up measurements. A profile change never
  // changes the outcome of a real storage or authentication check.
  for (const [i, m] of s.metrics.entries()) {
    const backup = m.profile + "-backup";
    s.bindings.push({ ...s.bindings[i], enabled: true, profile: backup });
    s.retries.push(
      { ...m, age: 5 },
      { ...m, profile: backup, age: 5, success: true, readback: true },
    );
  }
  // A separate mock handover register. The operator cannot create proof by choosing a customer.
  const handover =
    org === 1
      ? {
          org: 1,
          identity: "sample-1-44",
          name: "edge-01",
          role: "linux" as const,
          profile: "atlas-edge",
          kind: "ssh",
          address: "192.0.2.44",
        }
      : {
          org: 2,
          identity: "sample-2-44",
          name: "access-03",
          role: "switch" as const,
          profile: "orion-access",
          kind: "snmpv3",
          address: "198.51.100.44",
        };
  const { kind, address, ...claim } = handover;
  s.claims.push({ ...claim, stopped: false });
  s.bindings.push({
    org: claim.org,
    identity: claim.identity,
    profile: claim.profile,
    kind,
    enabled: true,
  });
  s.metrics.push({
    org: claim.org,
    identity: claim.identity,
    address,
    profile: claim.profile,
    age: 5,
    success: true,
    readback: true,
  });
  return s;
}
function trialDecisions(org: number, prefix: string, s: TrialSnapshot) {
  const range = trialRange(org, prefix);
  if (!range) return [];
  const net = trialNetwork(org) + ".";
  const fresh = (age: number, limit: number) =>
    Number.isFinite(age) && age >= 0 && age <= limit;
  const leases = s.leases.filter(
    (l) =>
      l.org === org &&
      l.address.startsWith(net) &&
      /^(?:[1-9][0-9]{0,2})$/.test(l.address.slice(net.length)) &&
      Number(l.address.slice(net.length)) < 255,
  );
  return [...new Set(leases.map((x) => x.address))]
    .filter((address) => {
      const host = Number(address.slice(net.length));
      return range.start <= host && host < range.end;
    })
    .sort((a, b) => Number(a.slice(net.length)) - Number(b.slice(net.length)))
    .map((address) => {
      const matches = leases.filter((l) => l.address === address);
      const { identity, source } = matches[0];
      const base = { address, identity, source, name: "", kind: "" };
      if (
        !identity ||
        matches.some((x) => x.identity !== identity) ||
        leases.some((l) => l.identity === identity && l.address !== address)
      )
        return { ...base, state: "conflict" };
      if (!matches.some((l) => fresh(l.age, 300)))
        return { ...base, state: "stale" };
      const assets = s.assets.filter(
        (a) => a.org === org && a.identity === identity,
      );
      if (assets.length !== 1)
        return { ...base, state: assets.length ? "conflict" : "unknown" };
      const asset = assets[0];
      const device = { ...base, name: asset.name };
      if (asset.stopped) return { ...device, state: "stopped" };
      const kind = { linux: "ssh", windows: "winrm", switch: "snmpv3" }[
        asset.role
      ];
      const bindings = s.bindings.filter(
        (b) => b.org === org && b.profile === asset.profile,
      );
      if (
        !kind ||
        !asset.profile ||
        bindings.length !== 1 ||
        !bindings[0].enabled ||
        bindings[0].identity !== identity ||
        bindings[0].kind !== kind
      )
        return { ...device, state: "missing" };
      const row = { ...device, kind };
      const evidence = s.metrics.filter(
        (m) =>
          m.org === org &&
          m.identity === identity &&
          m.profile === asset.profile &&
          m.address === address,
      );
      if (evidence.length !== 1) return { ...row, state: "evidence" };
      const m = evidence[0];
      return {
        ...row,
        state: !fresh(m.age, 90)
          ? "stale"
          : !m.success
            ? "failed"
            : !m.readback
              ? "readback"
              : "eligible",
      };
    });
}
type TrialRow = ReturnType<typeof trialDecisions>[number];
function trialChoices(org: number, s: TrialSnapshot, row: TrialRow) {
  if (
    !row.name ||
    !["failed", "missing", "stale", "readback", "evidence"].includes(row.state)
  )
    return [];
  const asset = s.assets.find(
    (a) => a.org === org && a.identity === row.identity,
  );
  return asset ? trialProfiles(org, s, asset) : [];
}
function trialProfiles(org: number, s: TrialSnapshot, asset: TrialAsset) {
  if (asset.org !== org || asset.stopped) return [];
  const kind = { linux: "ssh", windows: "winrm", switch: "snmpv3" }[asset.role];
  return s.bindings.filter(
    (b) =>
      b.org === org &&
      b.identity === asset.identity &&
      b.enabled &&
      b.kind === kind &&
      b.profile &&
      s.bindings.filter((x) => x.org === org && x.profile === b.profile)
        .length === 1,
  );
}
function trialRetry(
  org: number,
  prefix: string,
  s: TrialSnapshot,
  address: string,
  profile: string,
) {
  const row = trialDecisions(org, prefix, s).find((r) => r.address === address);
  if (!row || !trialChoices(org, s, row).some((b) => b.profile === profile))
    return;
  const matches = (m: TrialEvidence) =>
    m.org === org &&
    m.address === address &&
    m.identity === row.identity &&
    m.profile === profile;
  const samples = s.retries.filter(matches);
  if (samples.length !== 1) return;
  const next = {
    ...s,
    assets: s.assets.map((a) =>
      a.org === org && a.identity === row.identity ? { ...a, profile } : a,
    ),
    metrics: [...s.metrics.filter((m) => !matches(m)), ...samples],
  };
  const result = trialDecisions(org, prefix, next).find(
    (r) => r.address === address,
  );
  if (!result) return;
  return { snapshot: result.state === "eligible" ? next : s, result };
}
function trialOwner(org: number, s: TrialSnapshot, row: TrialRow) {
  const matches = s.claims.filter(
    (c) => c.org === org && c.identity === row.identity,
  );
  if (row.state !== "unknown" || matches.length !== 1 || matches[0].stopped)
    return;
  return matches[0];
}
function trialAssign(
  org: number,
  prefix: string,
  s: TrialSnapshot,
  address: string,
  identity: string,
  customer: number,
  role: string,
  profile: string,
) {
  const row = trialDecisions(org, prefix, s).find(
    (r) => r.address === address && r.identity === identity,
  );
  if (!row || customer !== org) return;
  const claim = trialOwner(org, s, row);
  if (!claim || claim.role !== role || !profile || profile !== claim.profile)
    return;
  const next = { ...s, assets: [...s.assets, claim] };
  const result = trialDecisions(org, prefix, next).find(
    (r) => r.address === address,
  );
  if (!result) return;
  return { snapshot: result.state === "eligible" ? next : s, result };
}
function TrialOwnership({
  org,
  prefix,
  snapshot,
  row,
  t,
  finish,
}: {
  org: number;
  prefix: string;
  snapshot: TrialSnapshot;
  row: TrialRow;
  t: Translator;
  finish: (next: TrialSnapshot, result: TrialRow) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [customer, setCustomer] = React.useState(0);
  const [role, setRole] = React.useState("");
  const [profile, setProfile] = React.useState("");
  const claim = trialOwner(org, snapshot, row);
  if (!claim) return null;
  if (!open)
    return (
      <div className="prreview">
        <button type="button" onClick={() => setOpen(true)}>
          {t("Review ownership", "Sahipliği incele")}
        </button>
      </div>
    );
  const roles: Record<TrialRole, string> = {
    linux: t("Linux server", "Linux sunucu"),
    windows: t("Windows server", "Windows sunucu"),
    switch: t("Network switch", "Ağ anahtarı"),
  };
  const customerName = org === 1 ? "Atlas Lab" : "Orion Lab";
  const profiles =
    customer === org && role === claim.role
      ? trialProfiles(org, snapshot, claim).filter(
          (p) => p.profile === claim.profile,
        )
      : [];
  return (
    <div className="prreview">
      <div style={{ width: "100%" }}>
        <b>{t("Sample handover record", "Örnek teslim kaydı")}</b> ·{" "}
        {row.identity} · {claim.name} · {customerName} · {roles[claim.role]}
      </div>
      <select
        aria-label={t("Customer", "Müşteri")}
        value={customer}
        onChange={(e) => {
          setCustomer(Number(e.target.value));
          setRole("");
          setProfile("");
        }}
      >
        <option value={0}>{t("Select customer", "Müşteri seçin")}</option>
        <option value={org}>{customerName}</option>
      </select>
      <select
        disabled={!customer}
        aria-label={t("Device type", "Cihaz türü")}
        value={role}
        onChange={(e) => {
          setRole(e.target.value);
          setProfile("");
        }}
      >
        <option value="">{t("Select device type", "Cihaz türü seçin")}</option>
        {Object.entries(roles).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      <select
        disabled={!profiles.length}
        aria-label={t("Vault profile", "Kasa profili")}
        value={profile}
        onChange={(e) => setProfile(e.target.value)}
      >
        <option value="">
          {t("Select vault profile", "Kasa profili seçin")}
        </option>
        {profiles.map((p) => (
          <option key={p.profile} value={p.profile}>
            {claim.name} · {p.kind.toUpperCase()} · {t("Primary", "Birincil")}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={!profiles.some((p) => p.profile === profile)}
        onClick={() => {
          const attempt = trialAssign(
            org,
            prefix,
            snapshot,
            row.address,
            row.identity,
            customer,
            role,
            profile,
          );
          if (attempt) finish(attempt.snapshot, attempt.result);
        }}
      >
        {t("Verify and monitor", "Doğrula ve izlemeye al")}
      </button>
      <button
        type="button"
        onClick={() => {
          setOpen(false);
          setCustomer(0);
          setRole("");
          setProfile("");
        }}
      >
        {t("Cancel", "Vazgeç")}
      </button>
      {role && !profiles.length && (
        <small role="status">
          {role !== claim.role
            ? t(
                "Device type does not match the handover record.",
                "Cihaz türü teslim kaydıyla eşleşmiyor.",
              )
            : t("No eligible profile.", "Uygun profil yok.")}
        </small>
      )}
    </div>
  );
}
type TrialEvent = {
  org: number;
  mode: TrialMode;
  address: string;
  profile: string;
  at: number;
};
type VerifiedTrial = TrialEvent & { row: TrialRow; asset: TrialAsset };
type TrialBook = {
  syncedAt?: number;
  stale?: boolean;
  events: VerifiedTrial[];
  error: boolean;
  revision: number;
  editable: boolean;
  shared: boolean;
};
type PhysicalView = {
  AgentLab?:boolean;
  Management?:boolean;
  VaultProbe?:number;
  Drill?:{Org:number;Revision:number;Count:number;At:number;Bytes:number;DurationMS:number}|null;
  Telemetry?: boolean;
  FlowLab?: boolean;
  IncidentEnabled?: boolean;
  ReviewEnabled?: boolean;
  Assets?: DiscoveredAsset[];
  SourceAt?: number;
  SourceStale?: boolean;
  SyncedAt?: number;
  Stale?: boolean;
  Org: number;
  Revision: number;
  Editable: boolean;
  Events: (TrialEvent & { state: string })[];
};
function parseTrialView(org: number, v: PhysicalView): TrialBook {
  if (
    v.Org !== org ||
    !Array.isArray(v.Events) ||
    v.Events.length > 500 ||
    typeof v.Editable !== "boolean" ||
    !Number.isSafeInteger(v.Revision) ||
    v.Revision < 0
  )
    throw Error();
  const events = v.Events.map((e) => {
    const decision = replayEvent(org, e);
    if (decision.row.state !== e.state) throw Error();
    return decision;
  });
  return {
    events,
    error: false,
    revision: v.Revision,
    syncedAt: v.SyncedAt,
    stale: v.Stale,
    editable: v.Editable,
    shared: true,
  };
}
function trialPath(org: number) {
  return base + "msp/servers/" + org + "/physical";
}
function emptyTrial(): TrialBook {
  return {
    events: [],
    error: false,
    revision: 0,
    editable: false,
    shared: true,
  };
}
// Reconstruct every decision from the bundled samples, never trust stored status or device labels.
function replayEvent(org: number, event: TrialEvent): VerifiedTrial {
  const { mode, address, profile, at } = event;
  if (
    event.org !== org ||
    !trialNetwork(org) ||
    ![
      "baseline",
      "failed",
      "missing",
      "conflict",
      "expired",
      "stopped",
    ].includes(mode) ||
    !Number.isSafeInteger(at) ||
    at < 1 ||
    at > 8640000000000000
  )
    throw Error();
  const prefix = trialNetwork(org) + ".0/24";
  const s = trialFixture(org, mode);
  const row = trialDecisions(org, prefix, s).find((r) => r.address === address);
  if (!row) throw Error();
  const claim = trialOwner(org, s, row);
  const asset = claim ?? s.assets.find((a) => a.identity === row.identity);
  if (!asset) throw Error();
  const result = claim
    ? trialAssign(
        org,
        prefix,
        s,
        address,
        row.identity,
        org,
        claim.role,
        profile,
      )?.result
    : row.state === "eligible" &&
        profile === asset.profile &&
        mode === "baseline"
      ? row
      : trialRetry(org, prefix, s, address, profile)?.result;
  if (!result) throw Error();
  return {
    org,
    mode,
    address,
    profile,
    at,
    row: result,
    asset: { ...asset, profile },
  };
}
function enrolledTrials(book: TrialBook) {
  const devices = new Map<string, VerifiedTrial>();
  for (const e of book.events)
    if (e.row.state === "eligible") devices.set(e.row.identity, e);
  return [...devices.values()];
}
function restoreTrial(org: number, book: TrialBook) {
  const s = trialFixture(org, "baseline");
  for (const e of enrolledTrials(book)) {
    const id = e.row.identity;
    if (!s.assets.some((a) => a.identity === id)) s.assets.push(e.asset);
    else if (e.profile.endsWith("-backup")) {
      const sample = s.retries.find(
        (m) => m.identity === id && m.profile === e.profile,
      );
      if (sample) {
        s.assets = s.assets.map((a) => (a.identity === id ? e.asset : a));
        s.metrics.push(sample);
      }
    }
  }
  return s;
}
function TrialInventory({
  org,
  t,
  book,
  prefix,
}: {
  org: number;
  t: Translator;
  book: TrialBook;
  prefix?: string;
}) {
  const [selected, pick] = React.useState("");
  const range = trialRange(org, prefix ?? trialNetwork(org) + ".0/24");
  if (!range) return null;
  const devices = enrolledTrials(book).filter((e) => {
    const host = Number(e.address.split(".")[3]);
    return host >= range.start && host < range.end;
  });
  const active =
    devices.find((e) => e.row.identity === selected) ??
    devices[devices.length - 1];
  const checks = book.events
    .filter((e) => e.row.identity === active?.row.identity)
    .reverse();
  const protocol = (e: VerifiedTrial) =>
    ({ ssh: "SSH", winrm: "WinRM", snmpv3: "SNMPv3" })[e.row.kind];
  const profileLabel = (e: VerifiedTrial) =>
    e.profile.endsWith("-backup")
      ? t("Backup", "Yedek")
      : t("Primary", "Birincil");
  return (
    <section
      style={{
        margin: "18px 0",
        padding: 16,
        border: "1px solid #365267",
        borderRadius: 12,
      }}
      data-testid="offline-inventory"
    >
      <h3>
        {t("Offline customer inventory", "Çevrimdışı müşteri envanteri")} ·{" "}
        {org === 1 ? "Atlas Lab" : "Orion Lab"} ({devices.length})
      </h3>
      {book.syncedAt && (
        <p
          role={book.stale ? "alert" : "status"}
          style={{ color: book.stale ? "#ffca79" : "#64e9c6" }}
        >
          {book.stale
            ? t(
                "Sync delayed · Last verified data",
                "Eşitleme gecikti · Son doğrulanan veri",
              )
            : t("Synced · Source checked", "Eşitlendi · Kaynak kontrolü")}{" "}
          · {new Date(book.syncedAt * 1000).toLocaleString(t("en-GB", "tr-TR"))}
        </p>
      )}
      {book.error ? (
        <p role="alert">
          {t(
            "SQLite unavailable or inventory changed. Refresh before retrying.",
            "SQLite erişimi başarısız veya envanter değişti. Yenileyip tekrar deneyin.",
          )}
        </p>
      ) : (
        <small>
          {book.shared
            ? t(
                "Katvero SQLite · Simulation only",
                "Katvero SQLite · Yalnız simülasyon",
              )
            : t(
                "Temporary preview · Not saved",
                "Geçici önizleme · Kaydedilmez",
              )}
        </small>
      )}
      <div
        style={{ display: "flex", flexWrap: "wrap", gap: 6, margin: "12px 0" }}
      >
        {devices.map((e) => (
          <button
            type="button"
            key={e.row.identity}
            aria-pressed={active === e}
            onClick={() => pick(e.row.identity)}
          >
            {e.row.name}
          </button>
        ))}
      </div>
      {active && (
        <div key={active.row.identity} data-testid="offline-device">
          <strong>
            {active.row.name} · {active.address} ·{" "}
            {active.asset.role === "switch"
              ? t("Network switch", "Ağ anahtarı")
              : active.asset.role === "linux"
                ? "Linux"
                : "Windows"}
          </strong>
          <p>
            {t("Linked vault profile", "Bağlı kasa profili")} · {active.profile}{" "}
            · {protocol(active)} · {profileLabel(active)}
          </p>
          <p>
            {t("Monitoring", "İzleme")} ·{" "}
            {checks[0].row.state === "eligible"
              ? t("Verified in simulation", "Simülasyonda doğrulandı")
              : t(
                  "Review latest failed check",
                  "Son başarısız kontrolü inceleyin",
                )}
          </p>
          <details open>
            <summary>
              {t("Verification history", "Doğrulama geçmişi")} ({checks.length})
            </summary>
            {checks.map((e, i) => (
              <div
                key={i}
                style={{ padding: "7px 0", borderBottom: "1px solid #365267" }}
              >
                {new Date(e.at).toLocaleString(t("en-GB", "tr-TR"))} ·{" "}
                {protocol(e)} · {profileLabel(e)} ·{" "}
                {e.row.state === "eligible"
                  ? t("Verified", "Doğrulandı")
                  : e.row.state === "readback"
                    ? t("Readback failed", "Geri okuma başarısız")
                    : t("Check failed", "Kontrol başarısız")}
              </div>
            ))}
          </details>
        </div>
      )}
    </section>
  );
}

function legacyEvents(org: number, raw: string): TrialEvent[] {
  if (raw.length > 128 * 1024) throw Error();
  const list = JSON.parse(raw);
  if (!Array.isArray(list) || list.length > 500) throw Error();
  return list.map((e) => {
    if (
      !e ||
      Object.keys(e).sort().join(",") !== "address,at,mode,org,profile" ||
      e.at > Date.now()
    )
      throw Error();
    const { address, at, mode, profile } = replayEvent(org, e);
    return { org, address, at, mode, profile };
  });
}
function TrialMigration({
  org,
  shared,
  book,
  t,
  lock,
  complete,
}: {
  org: number;
  shared: boolean;
  book: TrialBook;
  t: Translator;
  lock: (b: boolean) => void;
  complete: (v: TrialBook) => void;
}) {
  const [message, notify] = React.useState("");
  const [items, load] = React.useState<TrialEvent[]>([]);
  const [invalid, fail] = React.useState(false);
  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(
        "katvero.offline.inventory.v1." + org,
      );
      load(legacyEvents(org, raw ?? "[]"));
      fail(false);
    } catch {
      fail(true);
    }
  }, [org]);
  function download() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(items)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "Katvero-v1-" + org + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function migrate() {
    lock(true);
    try {
      const res = (await getBackendSrv().post(trialPath(org), {
        Revision: book.revision,
        Mode: "import",
        Legacy: items,
      })) as PhysicalView & { Imported: number; Skipped: number };
      const next = parseTrialView(org, res);
      if (res.Imported + res.Skipped !== items.length) throw Error();
      complete(next);
      notify(
        t("Added", "Eklenen") +
          " " +
          res.Imported +
          " · " +
          t("Duplicates skipped", "Atlanan mükerrer") +
          " " +
          res.Skipped,
      );
    } catch {
      notify(
        t(
          "Import could not be confirmed. Refresh SQLite and retry.",
          "Aktarım doğrulanamadı. SQLite’tan yenileyip tekrar deneyin.",
        ),
      );
    } finally {
      lock(false);
    }
  }
  return (
    <details open={items.length > 0} style={{ margin: "14px 0" }}>
      <summary>
        {t("Legacy browser records", "Eski tarayıcı kayıtları")} ·{" "}
        {invalid ? t("Unavailable", "Okunamadı") : items.length}
      </summary>
      <p>
        {shared
          ? t(
              "Use records from this origin or choose a Katvero v1 JSON export. The source is preserved.",
              "Bu adresteki kayıtları kullanın veya Katvero v1 JSON dosyasını seçin. Kaynak korunur.",
            )
          : t(
              "Open the original file in the original browser to export its saved checks.",
              "Kayıtları dışa aktarmak için bu dosyayı ilk kullandığınız tarayıcıda ve aynı konumda açın.",
            )}
      </p>
      {shared && (
        <input
          type="file"
          aria-label={t("Legacy JSON", "Eski JSON")}
          accept=".json,application/json"
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0];
            if (!file) return;
            load([]);
            notify("");
            try {
              if (file.size > 131072) throw Error();
              const data = legacyEvents(org, await file.text());
              load(data);
              fail(false);
            } catch {
              fail(true);
            }
          }}
        />
      )}
      {invalid && (
        <p role="alert">
          {t(
            "Storage unavailable or invalid customer records.",
            "Depoya erişilemedi veya müşteri kayıtları geçersiz.",
          )}
        </p>
      )}
      {items.length > 0 && (
        <button type="button" onClick={shared ? migrate : download}>
          {shared
            ? t("Import into SQLite", "SQLite’a aktar")
            : t("Export JSON", "JSON dışa aktar")}
        </button>
      )}
      <div role="status">{message}</div>
    </details>
  );
}

function PhysicalReplay(props: { org: number; prefix: string; t: Translator }) {
  return <TrialReview key={props.org + "-" + props.prefix} {...props} />;
}
function TrialReview({
  org,
  prefix,
  t,
}: {
  org: number;
  prefix: string;
  t: Translator;
}) {
  const [mode, select] = React.useState<TrialMode>("baseline");
  const [onlyHeld, filter] = React.useState(false);
  const shared = typeof getBackendSrv === "function";
  const [book, setBook] = React.useState(emptyTrial);
  const [busy, lock] = React.useState(true);
  const [reload, refresh] = React.useState(0);
  const [snapshot, setSnapshot] = React.useState(() =>
    trialFixture(org, "baseline"),
  );
  React.useEffect(() => {
    let active = true;
    lock(true);
    const initial = trialFixture(org, "baseline");
    const seeds = trialDecisions(org, prefix, initial).filter(
      (r) => r.state === "eligible",
    );
    async function load() {
      let value: TrialBook;
      if (shared) {
        const path = trialPath(org);
        value = parseTrialView(org, await getBackendSrv().get(path));
        if (
          active &&
          value.editable &&
          seeds.some(
            (r) =>
              !value.events.some(
                (e) => e.address === r.address && e.row.state === "eligible",
              ),
          )
        ) {
          value = parseTrialView(
            org,
            (await getBackendSrv().post(path, {
              Mode: "seed",
              Prefix: prefix,
              Revision: value.revision,
            })) as PhysicalView,
          );
        }
      } else {
        const events = seeds.map((r) =>
          replayEvent(org, {
            org,
            mode: "baseline",
            address: r.address,
            profile: initial.assets.find((a) => a.identity === r.identity)!
              .profile,
            at: Date.now(),
          }),
        );
        value = { ...emptyTrial(), events, editable: true, shared: false };
      }
      if (active) {
        setBook(value);
        setSnapshot(restoreTrial(org, value));
        select("baseline");
        choose({});
        record([]);
        bump((n) => n + 1);
        lock(false);
      }
    }
    load().catch(() => {
      if (active) {
        setBook({ ...emptyTrial(), error: true });
        lock(false);
      }
    });
    return () => {
      active = false;
    };
  }, [org, prefix, reload, shared]);
  function remember(result: TrialRow, profile: string, done: () => void) {
    if (busy || !book.editable || book.error) return;
    if (!shared) {
      const event = replayEvent(org, {
        org,
        address: result.address,
        mode,
        profile,
        at: Date.now(),
      });
      setBook({ ...book, events: [...book.events, event] });
      done();
      return;
    }
    lock(true);
    getBackendSrv()
      .post(trialPath(org), {
        Revision: book.revision,
        Mode: mode,
        Address: result.address,
        Profile: profile,
      })
      .then((v) => {
        const next = parseTrialView(org, v as PhysicalView);
        const last = next.events[next.events.length - 1];
        if (
          next.revision <= book.revision ||
          last.address !== result.address ||
          last.profile !== profile ||
          last.mode !== mode ||
          last.row.state !== result.state
        )
          throw Error();
        setBook(next);
        done();
      })
      .catch(() => setBook({ ...book, error: true }))
      .finally(() => lock(false));
  }
  const [chosen, choose] = React.useState<Record<string, string>>({});
  const [history, record] = React.useState<(TrialRow & { backup: boolean })[]>(
    [],
  );
  const rows = trialDecisions(org, prefix, snapshot);
  const [revision, bump] = React.useState(0);
  function reset(key: TrialMode) {
    bump((n) => n + 1);
    select(key);
    setSnapshot(trialFixture(org, key));
    choose({});
    record([]);
  }
  function retry(address: string) {
    const attempt = trialRetry(org, prefix, snapshot, address, chosen[address]);
    if (!attempt) return;
    remember(attempt.result, chosen[address], () => {
      setSnapshot(attempt.snapshot);
      record((previous) =>
        [
          { ...attempt.result, backup: chosen[address].endsWith("-backup") },
          ...previous,
        ].slice(0, 10),
      );
    });
  }
  const subscriptions = rows.filter((r) => r.state === "eligible");
  const ready = subscriptions.length;
  const options: Record<TrialMode, string> = {
    baseline: t("Baseline", "Normal akış"),
    conflict: t("Reused IP", "IP çakışması"),
    expired: t("Old sample", "Eski ölçüm"),
    missing: t("Inactive profile", "Kapalı profil"),
    failed: t("Check failed", "Kontrol hatası"),
    stopped: t("Operator stop", "Operatör durdurdu"),
  };
  const reason: Record<string, string> = {
    eligible: t("Monitored in simulation", "Simülasyonda izleniyor"),
    conflict: t("Resolve conflicting identities", "Kimlik çakışmasını giderin"),
    unknown: t(
      "Confirm ownership in inventory",
      "Envanterde sahipliği doğrulayın",
    ),
    stale: t("Obtain fresh evidence", "Güncel kayıt alın"),
    missing: t("Check the assigned profile", "Atanmış profili kontrol edin"),
    stopped: t("Operator stop preserved", "Durdurma kararı korundu"),
    evidence: t("Check the measurement source", "Ölçüm kaynağını kontrol edin"),
    failed: t("Review failed check", "Başarısız kontrolü inceleyin"),
    readback: t("Confirm storage readback", "Depodan geri okumayı doğrulayın"),
  };
  return (
    <section className="physical-replay">
      <style>{`
 .physical-replay{border:1px solid #324652;border-radius:14px;background:#101e2b;padding:clamp(15px,2.5vw,30px);margin:18px 0;color:#eff7fb}
 .physical-replay .prbar{display:flex;align-items:center;flex-wrap:wrap;gap:10px;justify-content:space-between}
 .physical-replay .prtag{font-size:12px;background:#243b48;border-radius:14px;padding:4px 12px;color:#96f3dc}
 .physical-replay p{color:#b5c6d4;max-width:86ch;margin:10px 0 18px}
 .physical-replay .prgrid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:20px 0}
 .physical-replay .prstat{background:#162a39;border-radius:8px;padding:14px;display:grid;gap:5px}
 .physical-replay .prstat strong{font-size:26px;line-height:1.1;font-variant-numeric:tabular-nums}
 .physical-replay .prcases{display:flex;gap:6px;flex-wrap:wrap}
 .physical-replay .prcases button[aria-pressed=true]{background:#58e2c1;color:#05231e;border-color:#58e2c1;font-weight:600}
 .physical-replay .prrow{display:grid;grid-template-columns:1.2fr .8fr 1.65fr;gap:12px;align-items:center;border-top:1px solid #283c49;padding:13px 0}
 .physical-replay .prreview{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:10px;align-items:center}
 .physical-replay .prreview select{border-radius:6px;border:1px solid #577088;color:#eff7fb;background:#13293c;padding:9px;max-width:100%}
 .physical-replay button:disabled{opacity:.55;cursor:default}
 .physical-replay .prrow small{display:block}
 @media(max-width:620px){.physical-replay .prrow{grid-template-columns:1fr 1fr}.physical-replay .prrow>span:last-child{grid-column:1/-1}.physical-replay .prstat{padding:10px}}
 `}</style>
      <div className="prbar">
        <h2>{t("Agentless device rehearsal", "Ajansız cihaz provası")}</h2>
        <span className="prtag">
          {t("Offline", "Çevrimdışı")} · {prefix}
        </span>
      </div>
      <p>
        {t(
          "Synthetic DHCP and LLDP records are compared with inventory, profile assignments and sample monitoring results. No connection, vault access or real enrollment.",
          "Örnek DHCP ve LLDP kayıtları envanter, profil atamaları ve örnek ölçüm sonuçlarıyla karşılaştırılır. Cihaza veya kasaya bağlanılmaz. İzleme başlatılmaz.",
        )}
      </p>
      {shared && (
        <button
          type="button"
          disabled={busy}
          onClick={() => refresh((n) => n + 1)}
        >
          {busy
            ? t("Syncing…", "Eşitleniyor…")
            : t("Refresh from SQLite", "SQLite’tan yenile")}
        </button>
      )}
      <fieldset
        disabled={busy || book.error || !book.editable}
        style={{ border: 0, padding: 0, minWidth: 0 }}
      >
        {book.editable && (
          <TrialMigration
            org={org}
            shared={shared}
            book={book}
            t={t}
            lock={lock}
            complete={(next) => {
              setBook(next);
              setSnapshot(restoreTrial(org, next));
              select("baseline");
              choose({});
              record([]);
              bump((n) => n + 1);
            }}
          />
        )}
        <div className="prcases">
          {(Object.keys(options) as TrialMode[]).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={mode === key}
              onClick={() => key !== mode && reset(key)}
            >
              {options[key]}
            </button>
          ))}
        </div>
        <div className="prgrid" role="status">
          {[
            [rows.length, t("Candidates", "Aday")],
            [ready, t("Monitored in simulation", "Simülasyonda izleniyor")],
            [rows.length - ready, t("Held", "Bekleyen")],
          ].map(([number, label], i) => (
            <div key={label} className="prstat">
              <strong style={{ color: ["#eff7fb", "#64e9c6", "#ffca79"][i] }}>
                {number}
              </strong>
              <small>{label}</small>
            </div>
          ))}
        </div>
      </fieldset>
      {!busy && <TrialInventory org={org} prefix={prefix} book={book} t={t} />}
      <fieldset
        disabled={busy || book.error || !book.editable}
        style={{ border: 0, padding: 0, minWidth: 0 }}
      >
        {ready > 0 && (
          <details>
            <summary>
              {t("Simulated monitoring list", "Simülasyondaki izleme listesi")}{" "}
              ({ready})
            </summary>
            <ul>
              {subscriptions.map((row) => (
                <li key={row.address}>
                  {row.name} · {row.address} · {row.kind.toUpperCase()}
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="prbar">
          <h3>{t("Device review", "Cihaz inceleme")}</h3>
          <button type="button" onClick={() => reset(mode)}>
            {t("Reset rehearsal", "Provayı sıfırla")}
          </button>
          <button type="button" onClick={() => filter(!onlyHeld)}>
            {onlyHeld
              ? t("Show all", "Tümünü göster")
              : t("Show held only", "Yalnız bekleyenler")}
          </button>
        </div>
        <p>
          {t(
            "Choose a device-bound vault profile to replay a sample check and storage readback. Resetting the rehearsal keeps saved inventory.",
            "Örnek kontrolü ve depodan geri okumayı tekrarlamak için cihaza atanmış bir kasa profili seçin. Prova sıfırlanınca kayıtlı envanter korunur.",
          )}
        </p>
        <div role="status" aria-live="polite">
          {history.length > 0 && (
            <>
              <strong>
                {history[0].name} · {reason[history[0].state]}
              </strong>
              <details>
                <summary>
                  {t("Recent checks", "Son kontroller")} ({history.length})
                </summary>
                {history.map((item, i) => (
                  <div key={i}>
                    {item.name} · {item.kind.toUpperCase()} ·{" "}
                    {item.backup
                      ? t("Backup", "Yedek")
                      : t("Primary", "Birincil")}{" "}
                    · {reason[item.state]}
                  </div>
                ))}
              </details>
            </>
          )}
        </div>
        {rows
          .filter((r) => !onlyHeld || r.state !== "eligible")
          .map((row) => {
            const choices = trialChoices(org, snapshot, row);
            return (
              <div key={row.address} className="prrow">
                <div>
                  <b>{row.name || t("Unknown", "Bilinmeyen")}</b>
                  <small>
                    {row.address} · {row.source}
                  </small>
                </div>
                <span>
                  {(
                    { ssh: "SSH", snmpv3: "SNMPv3", winrm: "WinRM" } as Record<
                      string,
                      string
                    >
                  )[row.kind] || "—"}
                </span>
                <span
                  style={{
                    color: row.state === "eligible" ? "#64e9c6" : "#ffca79",
                  }}
                >
                  {reason[row.state]}
                </span>
                {row.state === "unknown" && (
                  <TrialOwnership
                    key={mode + row.identity + revision}
                    org={org}
                    prefix={prefix}
                    snapshot={snapshot}
                    row={row}
                    t={t}
                    finish={(next, result) => {
                      remember(
                        result,
                        snapshot.claims.find(
                          (c) => c.identity === result.identity,
                        )!.profile,
                        () => {
                          setSnapshot(next);
                          record((previous) =>
                            [{ ...result, backup: false }, ...previous].slice(
                              0,
                              10,
                            ),
                          );
                        },
                      );
                    }}
                  />
                )}
                {choices.length > 0 && (
                  <div className="prreview">
                    <select
                      aria-label={
                        row.name + " · " + t("Vault profile", "Kasa profili")
                      }
                      value={chosen[row.address] || ""}
                      onChange={(e) =>
                        choose({ ...chosen, [row.address]: e.target.value })
                      }
                    >
                      <option value="">
                        {t("Select vault profile", "Kasa profili seçin")}
                      </option>
                      {choices.map((c) => (
                        <option key={c.profile} value={c.profile}>
                          {row.name} · {c.kind.toUpperCase()} ·{" "}
                          {c.profile.endsWith("-backup")
                            ? t("Backup", "Yedek")
                            : t("Primary", "Birincil")}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!chosen[row.address]}
                      onClick={() => retry(row.address)}
                    >
                      {t("Retry verification", "Yeniden doğrula")}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        {onlyHeld && ready > 0 && ready === rows.length && (
          <p role="status">
            {t(
              "All sample devices are monitored. No pending reviews.",
              "Tüm örnek cihazlar simülasyonda izleniyor. Bekleyen inceleme yok.",
            )}
          </p>
        )}
        {!rows.length && (
          <p>
            {t(
              "No sample records in this subnet.",
              "Bu alt ağda örnek kayıt yok.",
            )}
          </p>
        )}
      </fieldset>
    </section>
  );
}
// END PHYSICAL REPLAY

function PlanEditor({
  t,
  state,
  update,
  section,
  path,
}: {
  t: Translator;
  state: ServerResponse;
  update: (v: ServerResponse) => void;
  section: string;
  path: string;
}) {
  const [site, setSite] = React.useState("primary");
  const [name, setName] = React.useState("");
  const [kind, setKind] = React.useState("winrm");
  const [network, setNetwork] = React.useState("");
  const [pending, lock] = React.useState(false);
  const [error, warn] = React.useState("");
  const [notice, show] = React.useState("");
  const plan = state.Plan || emptyPlan;
  const profiles = section === "profiles";
  const editable = state.Editable;
  const inventory = state.Discovery;
  async function discover(p: LabNetwork) {
    if (!editable || pending) return;
    lock(true);
    warn("");
    show("");
    try {
      const result = (await getBackendSrv().post(path + "/plan", {
        Action: "discover",
        Version: plan.Version,
        ...p,
      })) as LabInventory;
      if (!Array.isArray(result.Items)) throw Error();
      update({ ...state, Discovery: result });
      show(
        t(
          "Discovery complete. Review current coverage below.",
          "Keşif tamamlandı. Güncel izleme kapsamı aşağıda.",
        ),
      );
    } catch {
      warn(
        t(
          "Discovery incomplete. Refresh to check individual results.",
          "Keşif tamamlanamadı. Her sonucu kontrol etmek için yenileyin.",
        ),
      );
    } finally {
      lock(false);
    }
  }
  async function apply(action: string, item: LabNetwork | LabProfile) {
    if (!editable || pending) return;
    lock(true);
    show("");
    warn("");
    try {
      const result = (await getBackendSrv().post(path + "/plan", {
        Version: plan.Version,
        Action: action,
        ...item,
      })) as ServerResponse;
      if (result.Org !== state.Org || result.Plan?.Version !== plan.Version + 1)
        throw Error();
      if (!profiles) {
        const latest = await getBackendSrv().get<ServerResponse>(path);
        if (latest.Org !== state.Org) throw Error();
        update(latest);
      } else update({ ...result, Discovery: state.Discovery });
      setName("");
      setNetwork("");
      show(
        action.startsWith("remove")
          ? t("Removed", "Kaldırıldı")
          : t("Saved", "Kaydedildi"),
      );
    } catch (e) {
      const status = (e as { status?: number })?.status;
      warn(
        status === 409
          ? t(
              "Already in use, duplicate, overlapping or outdated. Refresh inventory and check the list.",
              "Kayıt kullanımda, yineleniyor, çakışıyor veya değişmiş. Envanteri yenileyip kontrol edin.",
            )
          : status === 400
            ? t(
                "Check the site, alias or canonical CIDR.",
                "Lokasyonu, takma adı veya CIDR ağ adresini kontrol edin.",
              )
            : t(
                "Change could not be confirmed. Refresh inventory.",
                "Değişiklik doğrulanamadı. Envanteri yenileyin.",
              ),
      );
    } finally {
      lock(false);
    }
  }
  return (
    <article>
      <div className="line">
        <h3>
          {profiles
            ? t("Offline profile aliases", "Çevrimdışı profil takma adları")
            : t("Subnet plan", "Alt ağ planı")}
        </h3>
        <small>
          v{plan.Version} · {t("Lab only", "Yalnız laboratuvar")}
        </small>
      </div>
      <p>
        {profiles
          ? t(
              "Manage lab profile aliases by site and protocol. Never enter a password, key or username. No secret is retrieved.",
              "Laboratuvar profillerini lokasyon ve protokole göre yönetin. Parola, anahtar veya kullanıcı adı girmeyin. Kasadan gizli bilgi okunmaz.",
            )
          : t(
              "Discovery uses signed server, switch and Docker reports within the selected lab subnet. Verification starts monitoring. Removing a subnet prevents future discovery. Stop existing checks in Credential management.",
              "Keşif, seçilen alt ağdaki imzalı sunucu, anahtar ve Docker kayıtlarını kullanır. Doğrulanan kontroller izlemeye alınır. Alt ağı kaldırmak sonraki keşifleri önler. Mevcut izlemeyi Kimlik bilgisi yönetiminden durdurabilirsiniz.",
            )}
      </p>
      {editable && (
        <>
          <div className="kvcols">
            <label className="kvfield">
              {t("Site", "Lokasyon")}
              <input
                value={site}
                maxLength={32}
                onChange={(e) => setSite(e.target.value)}
              />
            </label>
            {profiles ? (
              <>
                <label className="kvfield">
                  {t("Profile alias", "Profil takma adı")}
                  <input
                    maxLength={63}
                    autoComplete="off"
                    placeholder="primary-read"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label className="kvfield">
                  {t("Profile type", "Profil türü")}
                  <select
                    value={kind}
                    onChange={(e) => setKind(e.target.value)}
                  >
                    {Object.entries(methods).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            ) : (
              <label className="kvfield">
                {t("Network (CIDR)", "Ağ (CIDR)")}
                <input
                  value={network}
                  maxLength={48}
                  placeholder="192.0.2.0/24"
                  onChange={(e) => setNetwork(e.target.value)}
                />
              </label>
            )}
          </div>
          <button
            className="active"
            disabled={
              pending ||
              !tagPattern.test(keyTag(site)) ||
              (profiles
                ? !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(keyTag(name))
                : !network.includes("/"))
            }
            onClick={() =>
              profiles
                ? apply("add-profile", {
                    Name: keyTag(name),
                    Kind: kind,
                    Site: keyTag(site),
                  })
                : apply("add-network", {
                    Prefix: network.trim(),
                    Site: keyTag(site),
                  })
            }
          >
            {profiles
              ? t("Add profile", "Profil ekle")
              : t("Add subnet", "Alt ağ ekle")}
          </button>
        </>
      )}
      {error && (
        <p className="high" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="low">
          {notice}
        </p>
      )}
      {profiles ? (
        <>
          {!plan.Profiles.length && (
            <p>{t("No profiles yet", "Henüz profil yok")}</p>
          )}
          {plan.Profiles.map((p) => {
            const used = state.Servers.filter((s) => s.Profile === p.Name);
            return (
              <div className="kvrow" key={p.Name}>
                <div>
                  <strong>{p.Name}</strong>
                  <small>
                    {p.Site} · {methods[p.Kind]} · {used.length}{" "}
                    {t("linked records", "bağlı kayıt")}
                  </small>
                  <small>{used.map((x) => x.Name).join(", ")}</small>
                </div>
                {editable && (
                  <button
                    disabled={pending || !!used.length}
                    onClick={() => apply("remove-profile", p)}
                  >
                    {t("Remove profile", "Profili kaldır")}
                  </button>
                )}
              </div>
            );
          })}
        </>
      ) : (
        <>
          {inventory && !plan.Networks.some((x) => x.Site === "lab") && (
            <div className="kvrow">
              <strong>Docker · {inventory.Prefix}</strong>
              {editable && (
                <button
                  disabled={pending}
                  onClick={() =>
                    apply("add-network", {
                      Site: "lab",
                      Prefix: inventory.Prefix,
                    })
                  }
                >
                  {t("Add lab subnet", "Laboratuvar ağını ekle")}
                </button>
              )}
            </div>
          )}
          {inventory?.NativePrefix &&
            !plan.Networks.some((x) => x.Site === "native") && (
              <div className="kvrow">
                <strong>
                  {t("Virtual network", "Sanal ağ")} · {inventory.NativePrefix}
                </strong>
                {editable && (
                  <button
                    disabled={pending}
                    onClick={() =>
                      apply("add-network", {
                        Site: "native",
                        Prefix: inventory.NativePrefix!,
                      })
                    }
                  >
                    {t("Add virtual network", "Sanal ağı ekle")}
                  </button>
                )}
              </div>
            )}
          {!plan.Networks.length && (
            <p>{t("No subnets planned", "Planlanmış alt ağ yok")}</p>
          )}
          {plan.Networks.map((p) => (
            <div className="kvrow" key={p.Site + p.Prefix}>
              <strong>
                {p.Site} · {p.Prefix}
              </strong>
              {editable && ["native", "lab"].includes(p.Site) && (
                <button
                  className="active"
                  disabled={pending}
                  aria-label={
                    p.Site === "native"
                      ? t("Discover virtual network", "Sanal ağı keşfet")
                      : undefined
                  }
                  onClick={() => discover(p)}
                >
                  {pending
                    ? t("Checking…", "Kontrol ediliyor…")
                    : t("Discover and monitor", "Keşfet ve izle")}
                </button>
              )}
              {editable && (
                <button
                  disabled={pending}
                  onClick={() => apply("remove-network", p)}
                >
                  {t("Remove subnet", "Alt ağı kaldır")}
                </button>
              )}
            </div>
          ))}
          {plan.Networks.filter(
            (p) => p.Site === "native" && trialRange(state.Org, p.Prefix),
          ).map((p) => (
            <details key={"trial" + p.Prefix}>
              <summary style={{ cursor: "pointer", padding: "12px 0" }}>
                {t(
                  "Offline physical device rehearsal",
                  "Çevrimdışı fiziksel cihaz provası",
                )}{" "}
                · {p.Prefix}
              </summary>
              <PhysicalReplay org={state.Org} prefix={p.Prefix} t={t} />
            </details>
          ))}
          {inventory && (
            <article>
              <div className="line">
                <h3>
                  {t(
                    "Discovered devices and services",
                    "Bulunan cihaz ve servisler",
                  )}
                </h3>
                <small>
                  {new Set(inventory.Items.map((x) => x.Device)).size}{" "}
                  {t("devices", "cihaz")} ·{" "}
                  {
                    inventory.Items.filter(
                      (x) =>
                        x.Enabled &&
                        x.State === "verified" &&
                        Math.abs(Date.now() / 1000 - x.At) < 90,
                    ).length
                  }
                  /{inventory.Items.length}{" "}
                  {t("checks verified", "kontrol doğrulandı")}
                </small>
              </div>
              {inventory.NativeError && (
                <p role="alert">
                  {t(
                    "Virtual network reports are missing or stale.",
                    "Sanal ağ kayıtları eksik veya güncel değil.",
                  )}
                </p>
              )}
              {inventory.FeedError && (
                <p role="alert">
                  {t(
                    "Runtime inventory unavailable or stale. New enrollments paused.",
                    "Docker kayıtları alınamadı veya güncelliğini yitirdi. Yeni servis kaydı duraklatıldı.",
                  )}
                </p>
              )}
              {inventory.Items.some((x) => x.Health) && (
                <p>
                  {t(
                    "The server and switch run on an isolated virtual network outside Docker. A declared port alone cannot enable monitoring.",
                    "Sunucu ve anahtar Docker dışında, yalıtılmış bir sanal ağda çalışır. Yalnızca port bilgisi bulunanlar incelemeye ayrılır.",
                  )}
                </p>
              )}
              {!inventory.Items.length && (
                <p>
                  {t(
                    "No services found in scope.",
                    "Kapsamda servis bulunamadı.",
                  )}
                </p>
              )}
              <div className="kvcols">
                {Array.from(new Set(inventory.Items.map((x) => x.Device))).map(
                  (device) => {
                    const rows = inventory.Items.filter(
                      (x) => x.Device === device,
                    );
                    return (
                      <div className="kvrevision" key={device}>
                        <small>
                          {rows[0].Target.startsWith("server-")
                            ? t("Virtual server · HTTP", "Sanal sunucu · HTTP")
                            : rows[0].Target.startsWith("switch-")
                              ? t(
                                  "Virtual Ethernet switch",
                                  "Sanal Ethernet anahtarı",
                                )
                              : rows[0].Health
                                ? t(
                                    "Discovered via Docker",
                                    "Docker üzerinden bulundu",
                                  ) +
                                  " · " +
                                  (rows[0].Ports || []).join(", ")
                                : device === "runner"
                                  ? t(
                                      "Linux agent · local services",
                                      "Linux ajanı · yerel servisler",
                                    )
                                  : "Loki · HTTP"}
                        </small>
                        <h3>
                          {device} · {rows[0].Address}
                        </h3>
                        {rows.map((x) => {
                          const ok =
                            x.Enabled &&
                            x.State === "verified" &&
                            Math.abs(Date.now() / 1000 - x.At) < 90;
                          return (
                            <div className="kvrow" key={x.Target}>
                              <strong>
                                {x.Target.startsWith("server-")
                                  ? x.Value +
                                    " " +
                                    t("HTTP requests", "HTTP isteği")
                                  : x.Target.startsWith("switch-")
                                    ? x.Value + " " + t("frames", "çerçeve")
                                    : x.Health
                                      ? "Docker · " + x.Target.slice(7, 15)
                                      : methods[x.Target] ||
                                        (x.Target === "node"
                                          ? "Linux RSS"
                                          : "Loki")}
                              </strong>
                              <span className={ok ? "low" : "waiting"}>
                                {x.Health === "none"
                                  ? t(
                                      "Review · no health check",
                                      "İncele · sağlık kontrolü yok",
                                    )
                                  : x.Health === "starting"
                                    ? t("Starting", "Başlatılıyor")
                                    : x.Health === "unhealthy"
                                      ? t("Unhealthy", "Sağlıksız")
                                      : ok
                                        ? t(
                                            "Verified · monitored",
                                            "Doğrulandı · izleniyor",
                                          )
                                        : !x.Bound
                                          ? t(
                                              "No vault binding",
                                              "Kasa bağlantısı yok",
                                            )
                                          : x.State === "stopped"
                                            ? t("Stopped", "Durduruldu")
                                            : x.State === "idle"
                                              ? t(
                                                  "Ready to verify",
                                                  "Doğrulama bekliyor",
                                                )
                                              : x.Enabled
                                                ? t(
                                                    "Check sample",
                                                    "Ölçümü kontrol edin",
                                                  )
                                                : t(
                                                    "Not monitored",
                                                    "İzlenmiyor",
                                                  )}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  },
                )}
              </div>
              <small>
                {t(
                  "Snapshot · Each check uses its assigned vault profile. Refresh inventory for the latest status.",
                  "Anlık görünüm · Her kontrol kendi kasa profilini kullanır. Güncel durum için envanteri yenileyin.",
                )}
              </small>
            </article>
          )}
          <h3>{t("Suggestions from inventory", "Envanterden öneriler")}</h3>
          {!state.Suggestions?.length && (
            <small>
              {t(
                "No uncovered IP records. DNS names are never resolved.",
                "Kapsam dışında IP kaydı yok. DNS adları çözümlenmez.",
              )}
            </small>
          )}
          {state.Suggestions?.map((p) => (
            <div className="kvrow" key={p.Site + p.Prefix}>
              <span>
                {p.Site} · {p.Prefix}
              </span>
              {editable && (
                <button
                  disabled={pending}
                  onClick={() => apply("add-network", p)}
                >
                  {t("Add to plan", "Plana ekle")}
                </button>
              )}
            </div>
          ))}
        </>
      )}
    </article>
  );
}

type ServerSpec = {
  Profile?: string;
  Service?: string;
  ID: number;
  Revision: number;
  Name: string;
  Address: string;
  OS: string;
  Environment: string;
  Site: string;
  Role: string;
  Tags: string[];
  Archived: boolean;
  Updated?: number;
};
type ServerResponse = {
  Discovery?: LabInventory;
  Plan?: LabPlan;
  Suggestions?: LabNetwork[];
  Org: number;
  Editable: boolean;
  Servers: ServerSpec[];
};
const emptyServer: ServerSpec = {
  ID: 0,
  Revision: 0,
  Name: "",
  Address: "",
  OS: "",
  Environment: "",
  Site: "",
  Role: "",
  Tags: [],
  Archived: false,
};
const tagPattern = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,31}$/u;
const keyTag = (v: string) =>
  v
    .trim()
    .toLowerCase()
    .replace(/\u0307/g, "");
const serverTags = (s: ServerSpec) =>
  Array.from(
    new Set(
      [s.Site, s.Environment, s.Role, s.OS, s.Service || "", ...s.Tags]
        .filter(Boolean)
        .map(keyTag),
    ),
  );
function ServerRegister({
  org,
  customer,
  t,
  devices,
  open,
  revision,
}: {
  org: number;
  customer: string;
  t: Translator;
  devices?: DeviceRecord[];
  open: (s: string) => void;
  revision: number;
}) {
  const path = base + "msp/servers/" + org;
  const [state, setState] = React.useState<ServerResponse>();
  const [issue, setIssue] = React.useState(false);
  const [reload, refresh] = React.useState(0);
  const [query, search] = React.useState("");
  const [filter, tags] = React.useState<string[]>([]);
  const [archive, archived] = React.useState(false);
  const [draft, edit] = React.useState<ServerSpec>();
  const [history, versions] = React.useState<ServerSpec[]>();
  const [step, go] = React.useState(0);
  const [raw, input] = React.useState("");
  const [error, warn] = React.useState("");
  const [busy, lock] = React.useState(false);
  const [notice, message] = React.useState("");
  const dialog = React.useRef<HTMLDialogElement>(null);
  const [section, setSection] = React.useState("registry");
  const [verified, verify] = React.useState("");
  const [alias, setAlias] = React.useState("");
  async function addInline() {
    if (!draft || !state?.Editable || busy || !monitorKind(draft)) return;
    const Name = keyTag(alias);
    lock(true);
    warn("");
    try {
      const v = (await getBackendSrv().post(path + "/plan", {
        Version: plan.Version,
        Action: "add-profile",
        Name,
        Kind: monitorKind(draft),
        Site: draft.Site,
      })) as ServerResponse;
      if (
        v.Org !== org ||
        !v.Plan?.Profiles.some(
          (x) =>
            x.Name === Name &&
            x.Site === draft.Site &&
            x.Kind === monitorKind(draft),
        )
      )
        throw Error();
      setState(v);
      change({ Profile: Name });
      verify("");
      setAlias("");
    } catch {
      warn(
        t(
          "Check the alias or refresh inventory.",
          "Takma adı kontrol edin veya envanteri yenileyin.",
        ),
      );
    } finally {
      lock(false);
    }
  }
  const plan = state?.Plan || emptyPlan;
  const profileKey = (s: ServerSpec) =>
    JSON.stringify([
      s.Name,
      s.Address,
      s.Site,
      s.OS,
      s.Service,
      s.Profile,
      plan.Version,
    ]);
  const matching = (s: ServerSpec) =>
    plan.Profiles.filter((p) => p.Kind === monitorKind(s) && p.Site === s.Site);
  async function checkProfile() {
    if (!draft || busy || !draft.Profile) return;
    const { Updated, ...payload } = draft;
    lock(true);
    warn("");
    verify("");
    try {
      const v = (await getBackendSrv().post(path + "/check", payload)) as {
        org: number;
        compatible: boolean;
        kind: string;
      };
      if (v.org !== org || !v.compatible || v.kind !== monitorKind(draft))
        throw Error();
      verify(profileKey(draft));
    } catch {
      warn(
        t(
          "Profile mismatch or unavailable. Refresh inventory.",
          "Profil uyumsuz veya erişilemiyor. Envanteri yenileyin.",
        ),
      );
    } finally {
      lock(false);
    }
  }
  const env: Labels = {
    production: t("Production", "Üretim"),
    test: "Test",
    development: t("Development", "Geliştirme"),
    staging: t("Staging", "Ön üretim"),
  };
  const systems: Labels = {
    windows: "Windows",
    linux: "Linux",
    switch: t("Switch", "Anahtar"),
    firewall: t("Firewall", "Güvenlik duvarı"),
    storage: t("Storage", "Depolama"),
    other: t("Other", "Diğer"),
  };
  React.useEffect(() => {
    let active = true;
    getBackendSrv()
      .get<ServerResponse>(path)
      .then((v) => {
        if (v.Org !== org || !Array.isArray(v.Servers)) throw Error();
        if (active) {
          setIssue(false);
          setState(v);
        }
      })
      .catch(() => {
        if (active) {
          setIssue(true);
          setState(undefined);
        }
      });
    return () => {
      active = false;
    };
  }, [path, revision, reload]);
  React.useEffect(() => {
    if (!draft || !dialog.current) return;
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, [!!draft]);
  const all = state?.Servers || [];
  const active = all.filter((s) => !s.Archived);
  const list = all.filter((s) => s.Archived === archive);
  const options = Array.from(new Set(list.flatMap(serverTags))).sort();
  const matched = (s: ServerSpec) =>
    devices?.find((d) => keyTag(d.Name) === keyTag(s.Name));
  const rows = list.filter((s) => {
    const keys = serverTags(s);
    return (
      filter.every((x) => keys.includes(x)) &&
      keyTag(
        [s.Name, s.Address, systems[s.OS], env[s.Environment], ...keys].join(
          " ",
        ),
      ).includes(keyTag(query))
    );
  });
  function toggle(tag: string) {
    tags(
      filter.includes(tag) ? filter.filter((x) => x !== tag) : [...filter, tag],
    );
  }
  function start(s: ServerSpec) {
    setAlias("");
    verify("");
    edit({ ...s });
    go(0);
    input("");
    warn("");
    message("");
    versions(undefined);
  }
  function change(patch: Partial<ServerSpec>) {
    if (
      "OS" in patch ||
      "Service" in patch ||
      ("Site" in patch && draft && keyTag(patch.Site || "") !== draft.Site)
    )
      patch.Profile = "";
    if ("OS" in patch) patch.Service = "";
    edit((s) => s && { ...s, ...patch });
    warn("");
  }
  function changeStep(n: number) {
    go(n);
    warn("");
    if (dialog.current) dialog.current.scrollTop = 0;
  }
  function addTag() {
    if (!draft) return;
    const next = Array.from(
      new Set([
        ...draft.Tags,
        ...raw
          .split(/[,;\s]+/)
          .filter(Boolean)
          .map(keyTag),
      ]),
    );
    if (next.length > 12 || next.some((x) => !tagPattern.test(x))) {
      warn(
        t(
          "Use up to 12 tags of 1–32 letters, digits, dots, hyphens or underscores.",
          "En fazla 12 etiket ekleyin. Her etikette 1–32 harf, rakam, nokta, tire veya alt çizgi kullanın.",
        ),
      );
      return false;
    }
    change({ Tags: next });
    input("");
    return true;
  }
  function advance() {
    if (!draft) return;
    if (step === 0) {
      const Name = keyTag(draft.Name),
        Address = keyTag(draft.Address);
      const host = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
      const addressOk = Address.includes(":")
        ? /^[0-9a-f:.]+$/.test(Address)
        : /^[\d.]+$/.test(Address)
          ? Address.split(".").length === 4 &&
            Address.split(".").every(
              (x) => /^(0|[1-9][0-9]{0,2})$/.test(x) && Number(x) <= 255,
            )
          : Address.includes(".") &&
            Address.split(".").every((v) => host.test(v));
      if (!host.test(Name) || !addressOk || Address.length > 253 || !draft.OS) {
        warn(
          t(
            "Check the host name, IP or full DNS name and operating system.",
            "Sunucu adını, IP veya tam DNS adını ve işletim sistemini kontrol edin.",
          ),
        );
        return;
      }
      if (
        all.some(
          (x) =>
            x.ID !== draft.ID && (x.Name === Name || x.Address === Address),
        )
      ) {
        warn(
          t(
            "Name or address already exists. Check archived records too.",
            "Ad veya adres zaten kayıtlı. Arşivi de kontrol edin.",
          ),
        );
        return;
      }
      change({ Name, Address });
    }
    if (step === 1) {
      const Site = keyTag(draft.Site),
        Role = keyTag(draft.Role);
      if (
        !draft.Environment ||
        !tagPattern.test(Site) ||
        !tagPattern.test(Role)
      ) {
        warn(
          t(
            "Select an environment and enter a site and role without spaces.",
            "Ortamı seçin. Lokasyon ve rolü boşluksuz girin.",
          ),
        );
        return;
      }
      change({ Site, Role });
      if (!addTag()) return;
    }
    changeStep(step + 1);
  }
  async function save() {
    if (
      !draft ||
      busy ||
      !state?.Editable ||
      step !== 2 ||
      (!draft.Archived && draft.Profile && verified !== profileKey(draft))
    )
      return;
    const { Updated, ...payload } = draft;
    lock(true);
    warn("");
    try {
      const v = (await getBackendSrv().post(path, payload)) as ServerResponse;
      const saved = v.Servers[0];
      if (
        v.Org !== org ||
        saved?.Revision !== draft.Revision + 1 ||
        saved.Name !== draft.Name ||
        (draft.ID && draft.ID !== saved.ID)
      )
        throw Error();
      setState({
        ...state,
        Servers: [saved, ...all.filter((x) => x.ID !== saved.ID)],
      });
      edit(undefined);
      archived(saved.Archived);
      tags([]);
      search("");
      message(
        saved.Name +
          " · " +
          (saved.Archived
            ? t("Archived", "Arşivlendi")
            : t("Inventory saved", "Envantere kaydedildi")) +
          " · v" +
          saved.Revision,
      );
      refresh((x) => x + 1);
    } catch (e) {
      const status = (e as { status?: number })?.status;
      warn(
        status === 409
          ? t(
              "Duplicate or newer record. Refresh inventory before editing.",
              "Kayıt yineleniyor veya değişti. Düzenlemeden önce envanteri yenileyin.",
            )
          : status === 400
            ? t(
                "Invalid address or tags. Go back and check the fields.",
                "Adres veya etiketler geçersiz. Geri dönüp alanları kontrol edin.",
              )
            : t(
                "Could not confirm the save. Refresh inventory.",
                "Kayıt doğrulanamadı. Envanteri yenileyin.",
              ),
      );
    } finally {
      lock(false);
    }
  }
  async function view(s: ServerSpec) {
    start(s);
    go(3);
    lock(true);
    try {
      const v = await getBackendSrv().get<ServerResponse>(path + "/" + s.ID);
      if (
        v.Org !== org ||
        !v.Servers.length ||
        v.Servers.some((x) => x.ID !== s.ID)
      )
        throw Error();
      versions(v.Servers);
    } catch {
      warn(t("History unavailable", "Geçmiş alınamadı"));
    } finally {
      lock(false);
    }
  }
  function summary(s: ServerSpec) {
    return (
      <div className="kvsummary">
        <strong>{s.Name}</strong>
        <small>
          {s.Address} · {systems[s.OS]} · {env[s.Environment]}
          {s.Profile ? " · " + s.Profile + " / " + methods[monitorKind(s)] : ""}
        </small>
        <div className="kvtags">
          {serverTags(s).map((k) => (
            <span key={k}>{k}</span>
          ))}
        </div>
      </div>
    );
  }
  const steps = [
    t("Identity", "Kimlik"),
    t("Tags", "Etiketler"),
    t("Review", "Kontrol"),
  ];
  function field(
    k: "Name" | "Address" | "Role" | "Site",
    label: string,
    hint: string,
  ) {
    return (
      <label className="kvfield">
        {label}
        <input
          autoComplete="off"
          spellCheck={false}
          maxLength={k === "Address" ? 253 : k === "Name" ? 63 : 32}
          value={draft?.[k] || ""}
          placeholder={hint}
          onChange={(e) => change({ [k]: e.target.value })}
        />
      </label>
    );
  }
  function choice(k: "OS" | "Environment", label: string, values: Labels) {
    return (
      <label className="kvfield">
        {label}
        <select
          value={draft?.[k]}
          onChange={(e) => change({ [k]: e.target.value })}
        >
          <option value="">{t("Select…", "Seçin…")}</option>
          {Object.entries(values).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
      </label>
    );
  }
  if (issue)
    return (
      <p role="alert">
        {t(
          "Server records unavailable. Refresh inventory.",
          "Sunucu kayıtları alınamadı. Envanteri yenileyin.",
        )}
      </p>
    );
  if (!state)
    return (
      <small>
        {t("Loading server records…", "Sunucu kayıtları yükleniyor…")}
      </small>
    );
  return (
    <section className="kvservers">
      <div className="tools">
        {[
          ["registry", t("Records", "Kayıtlar")],
          ["found", t("Inventory candidates", "Envanter adayları")],
          ["profiles", t("Credential management", "Kimlik bilgisi yönetimi")],
          ["networks", t("Subnet plan", "Alt ağ planı")],
        ].map(([id, label]) => (
          <button
            key={id}
            className={section === id ? "active" : ""}
            aria-pressed={section === id}
            onClick={() => setSection(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {(section === "profiles" || section === "registry") && (
        <VaultMonitoring t={t} org={org} path={path} />
      )}
      {section === "found" ? (
        <article>
          <h3>{t("Devices and services", "Cihazlar ve servisler")}</h3>
          <small>
            {t(
              "Synthetic inventory from VictoriaMetrics. No active scan. Review each record before saving.",
              "VictoriaMetrics laboratuvar envanteri. Aktif tarama yapılmaz. Her kaydı eklemeden önce inceleyin.",
            )}
          </small>
          {!devices?.length && (
            <p>{t("No inventory data", "Envanter verisi yok")}</p>
          )}
          {devices?.map((d) => {
            const saved = all.find((s) => s.Name === keyTag(d.Name));
            const candidate = {
              ...emptyServer,
              Name: d.Name,
              Address: d.Address || "",
              OS: d.OS || "",
              Site: d.Site || "",
              Environment: "test",
              Role: d.Service || "server",
              Service: d.Service || "",
            };
            const ready = matching(candidate);
            return (
              <div className="kvrow" key={d.Name}>
                <div>
                  <strong>{d.Name}</strong>
                  <small>
                    {candidate.Address} · {candidate.Site} ·{" "}
                    {systems[candidate.OS]}{" "}
                    {d.Service ? " · " + d.Service.toUpperCase() : ""}
                  </small>
                  <small>
                    {saved
                      ? saved.Archived
                        ? t("Archived", "Arşivde")
                        : t("Registered", "Kayıtlı")
                      : t("Matching profiles", "Uygun profiller") +
                        " · " +
                        ready.length +
                        " · " +
                        (methods[monitorKind(candidate)] || "—")}
                  </small>
                </div>
                {state.Editable && !saved && (
                  <button
                    onClick={() => {
                      archived(false);
                      setSection("registry");
                      start(candidate);
                    }}
                  >
                    {t("Review and add", "İncele ve ekle")} →
                  </button>
                )}
              </div>
            );
          })}
        </article>
      ) : section !== "registry" ? (
        <PlanEditor
          key={section}
          section={section}
          t={t}
          path={path}
          state={state}
          update={setState}
        />
      ) : (
        <>
          <div className="line">
            <div>
              <h3>
                {t("Server registry", "Sunucu kayıtları")} · {active.length}
              </h3>
              <small>
                {devices
                  ? t("Matched by device name", "Cihaz adıyla eşleşen") +
                    " · " +
                    active.filter(matched).length +
                    " / " +
                    active.length
                  : t("Waiting for device data", "Cihaz verisi bekleniyor")}
              </small>
            </div>
            {state.Editable && (
              <button className="active" onClick={() => start(emptyServer)}>
                ＋ {t("Add server", "Sunucu ekle")}
              </button>
            )}
          </div>
          {notice && (
            <p className="low" role="status">
              {notice}
            </p>
          )}
          {!!all.length && (
            <>
              <div className="tools">
                <input
                  aria-label={t("Find a server", "Sunucu ara")}
                  placeholder={t(
                    "Name, address or tag",
                    "Ad, adres veya etiket",
                  )}
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                <button
                  aria-pressed={archive}
                  className={archive ? "active" : ""}
                  onClick={() => {
                    archived(!archive);
                    tags([]);
                    search("");
                    message("");
                  }}
                >
                  {archive
                    ? t("Active records", "Aktif kayıtlar")
                    : t("Archive", "Arşiv") +
                      " · " +
                      (all.length - active.length)}
                </button>
                {(query || filter.length > 0) && (
                  <button
                    onClick={() => {
                      tags([]);
                      search("");
                    }}
                  >
                    {t("Clear filters", "Filtreleri temizle")}
                  </button>
                )}
              </div>
              {options.length > 0 && (
                <div className="kvtags">
                  {options.map((k) => (
                    <button
                      key={k}
                      className={filter.includes(k) ? "active" : ""}
                      aria-pressed={filter.includes(k)}
                      onClick={() => toggle(k)}
                    >
                      {k}
                    </button>
                  ))}
                </div>
              )}
              {rows.map((s) => (
                <div key={s.ID} className="kvrow">
                  <div>{summary(s)}</div>
                  <div>
                    {!archive &&
                      (matched(s) ? (
                        <button onClick={() => open(matched(s)!.Name)}>
                          {t("View telemetry", "Ölçümleri aç")} →
                        </button>
                      ) : (
                        <small className="waiting">
                          {devices
                            ? t("No device match", "Cihaz eşleşmesi yok")
                            : t("Unknown", "Bilinmiyor")}
                        </small>
                      ))}
                    <button onClick={() => view(s)}>
                      {t("History", "Geçmiş")} · v{s.Revision}
                    </button>
                    {state.Editable && (
                      <button
                        onClick={() => {
                          start(s);
                          if (archive) {
                            change({ Archived: false });
                            go(2);
                          }
                        }}
                      >
                        {archive
                          ? t("Restore", "Geri al")
                          : t("Edit", "Düzenle")}
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {!rows.length && (
                <p>{t("No matching servers", "Eşleşen sunucu yok")}</p>
              )}
            </>
          )}
          {!all.length && (
            <p>
              {t(
                "Register a server or use a monitored device name to link its telemetry.",
                "Yeni bir sunucu kaydedin veya ölçümlerle eşleştirmek için izlenen cihazın adını kullanın.",
              )}
            </p>
          )}
        </>
      )}
      {draft && (
        <dialog
          className="kvmodal"
          aria-labelledby="kvserver-title"
          ref={dialog}
          onCancel={(e) => {
            e.preventDefault();
            if (!busy) edit(undefined);
          }}
        >
          <div className="line">
            <small>
              {customer} · {t("Lab only", "Yalnız laboratuvar")}
            </small>
            <button
              disabled={busy}
              aria-label={t("Close", "Kapat")}
              onClick={() => edit(undefined)}
            >
              ×
            </button>
          </div>
          <h2 id="kvserver-title">
            {step === 3
              ? t("Change history", "Değişiklik geçmişi")
              : draft.Archived
                ? t("Archive server", "Sunucuyu arşivle")
                : draft.ID
                  ? t("Update server", "Sunucuyu güncelle")
                  : t("Add server", "Sunucu ekle")}
          </h2>
          {step !== 3 && (
            <div className="kvsteps">
              {steps.map((label, i) => (
                <span
                  key={label}
                  aria-current={i === step ? "step" : undefined}
                >
                  {i + 1} · {label}
                </span>
              ))}
            </div>
          )}
          {step === 0 && (
            <>
              {field("Name", t("Server name", "Sunucu adı"), "web-01")}
              {devices?.length ? (
                <div className="kvtags">
                  {devices
                    .filter(
                      (d) => !active.some((a) => a.Name === keyTag(d.Name)),
                    )
                    .map((d) => (
                      <button
                        key={d.Name}
                        onClick={() => change({ Name: d.Name })}
                      >
                        {d.Name}
                      </button>
                    ))}
                </div>
              ) : null}
              {field(
                "Address",
                t("IP address or FQDN", "IP adresi veya tam DNS adı"),
                "web-01.example.test",
              )}
              {choice(
                "OS",
                t(
                  "Operating system or device type",
                  "İşletim sistemi veya cihaz türü",
                ),
                systems,
              )}
              <label className="kvfield">
                {t("Monitoring target", "İzleme hedefi")}
                <select
                  disabled={!draft.OS}
                  value={draft.Service || ""}
                  onChange={(e) => change({ Service: e.target.value })}
                >
                  <option value="">
                    {t("Device or OS", "Cihaz veya işletim sistemi")}
                  </option>
                  {["windows", "linux"].includes(draft.OS) && (
                    <>
                      <option value="mssql">SQL Server</option>
                      <option value="postgresql">PostgreSQL</option>
                    </>
                  )}
                  {draft.OS === "windows" && <option value="iis">IIS</option>}
                  {!["switch", "firewall"].includes(draft.OS) && (
                    <>
                      <option value="vcenter">vCenter</option>
                      <option value="http">HTTPS API</option>
                    </>
                  )}
                </select>
              </label>
              <small>
                {t(
                  "Inventory only. Do not enter credentials.",
                  "Yalnız envanter kaydı. Kimlik bilgisi girmeyin.",
                )}
              </small>
            </>
          )}
          {step === 1 && (
            <>
              <div className="kvcols">
                {field("Site", t("Site", "Lokasyon"), "primary")}
                {field("Role", t("Server role", "Sunucu rolü"), "iis")}
              </div>
              {choice("Environment", t("Environment", "Ortam"), env)}
              <small>{t("Automatic tags", "Otomatik etiketler")}</small>
              <div className="kvtags">
                {serverTags({ ...draft, Tags: [] }).map((x) => (
                  <span key={x}>{x}</span>
                ))}
              </div>
              <label className="kvfield">
                {t("Custom tags", "Ek etiketler")}
                <input
                  placeholder="erp, kritik, ekip-1"
                  value={raw}
                  maxLength={400}
                  onChange={(e) => input(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") {
                      e.preventDefault();
                      addTag();
                    }
                  }}
                />
              </label>
              <div className="kvtags">
                <button disabled={!raw.trim()} onClick={addTag}>
                  ＋ {t("Add tag", "Etiket ekle")}
                </button>
                {draft.Tags.map((x) => (
                  <button
                    key={x}
                    onClick={() =>
                      change({ Tags: draft.Tags.filter((y) => x !== y) })
                    }
                  >
                    {x} ×
                  </button>
                ))}
              </div>
              <div className="kvtags">
                {Array.from(new Set(active.flatMap((x) => x.Tags)))
                  .filter((x) => !serverTags(draft).includes(x))
                  .slice(0, 8)
                  .map((x) => (
                    <button
                      key={x}
                      onClick={() => change({ Tags: [...draft.Tags, x] })}
                      disabled={draft.Tags.length >= 12}
                    >
                      + {x}
                    </button>
                  ))}
              </div>
            </>
          )}
          {step === 2 && (
            <>
              {summary(draft)}
              {!draft.Archived && (
                <>
                  <label className="kvfield">
                    {t("Credential profile", "Kimlik profili")} ·{" "}
                    {methods[monitorKind(draft)] || "—"}
                    <select
                      disabled={busy}
                      value={draft.Profile || ""}
                      onChange={(e) => {
                        verify("");
                        change({ Profile: e.target.value });
                      }}
                    >
                      <option value="">
                        {t("Inventory only", "Yalnız envanter")}
                      </option>
                      {matching(draft).map((p) => (
                        <option key={p.Name} value={p.Name}>
                          {p.Name} · {methods[p.Kind]}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!matching(draft).length &&
                    (monitorKind(draft) ? (
                      <div className="kvrevision">
                        <small>
                          {t(
                            "No compatible profile. You can save a separate lab alias now. Do not enter a secret.",
                            "Uygun profil yok. Ayrı bir laboratuvar profili kaydedebilirsiniz. Gizli bilgi girmeyin.",
                          )}
                        </small>
                        <label className="kvfield">
                          {t("Profile alias", "Profil takma adı")}
                          <input
                            maxLength={63}
                            placeholder="lab-read"
                            value={alias}
                            onChange={(e) => setAlias(e.target.value)}
                          />
                        </label>
                        <button
                          disabled={
                            busy ||
                            !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(
                              keyTag(alias),
                            )
                          }
                          onClick={addInline}
                        >
                          {t(
                            "Save and select profile",
                            "Profili kaydet ve seç",
                          )}
                        </button>
                      </div>
                    ) : (
                      <small>
                        {t(
                          "Select a supported device type or service to link a profile.",
                          "Profil bağlamak için desteklenen cihaz türü veya servis seçin.",
                        )}
                      </small>
                    ))}
                  {draft.Profile && (
                    <>
                      <button disabled={busy} onClick={checkProfile}>
                        {t("Check compatibility", "Uyumluluğu test et")}
                      </button>
                      {verified === profileKey(draft) && (
                        <p className="low" role="status">
                          {t(
                            "Site and profile type match",
                            "Lokasyon ve profil türü uyumlu",
                          )}
                        </p>
                      )}
                      <small>
                        {t(
                          "Offline metadata only. No login or connectivity test.",
                          "Çevrimdışı kapsam kontrolü. Oturum açma ve bağlantı testi yapılmaz.",
                        )}
                      </small>
                    </>
                  )}
                </>
              )}
              <p>
                {draft.Archived
                  ? t(
                      "The record moves to the archive. Its name and address remain reserved.",
                      "Kayıt arşive taşınır. Adı ve adresi ayrılmış kalır.",
                    )
                  : matched(draft)
                    ? t(
                        "Matches an existing device by name only. Verify the address separately.",
                        "Mevcut cihazla yalnız ada göre eşleşiyor. Adresi ayrıca doğrulayın.",
                      )
                    : t(
                        "No verified monitoring connection.",
                        "Doğrulanmış izleme bağlantısı yok.",
                      )}
              </p>
              <small>
                {t(
                  "No network connection, agent installation or live changes.",
                  "Ağ bağlantısı kurulmaz. Ajan yüklenmez ve canlı sistem değişmez.",
                )}
              </small>
            </>
          )}
          {step === 3 && (
            <>
              {busy && <small>{t("Loading…", "Yükleniyor…")}</small>}
              {history?.map((x) => (
                <div key={x.Revision}>
                  <small>
                    v{x.Revision} ·{" "}
                    {new Date(x.Updated! * 1000).toLocaleString(
                      t("en-GB", "tr-TR"),
                    )}{" "}
                    ·{" "}
                    {x.Archived
                      ? t("Archived", "Arşivlendi")
                      : t("Active", "Aktif")}
                  </small>
                  {summary(x)}
                </div>
              ))}
            </>
          )}
          {error && (
            <p role="alert" className="high">
              {error}
            </p>
          )}
          {step !== 3 && (
            <div className="tools">
              <button
                disabled={busy}
                onClick={() =>
                  step === 0 || draft.Archived || (archive && draft.ID)
                    ? edit(undefined)
                    : changeStep(step - 1)
                }
              >
                {step === 0 || draft.Archived || (archive && draft.ID)
                  ? t("Cancel", "İptal")
                  : t("Back", "Geri")}
              </button>
              {step === 0 && !!draft.ID && (
                <button
                  className="high"
                  onClick={() => {
                    edit({
                      ...all.find((x) => x.ID === draft.ID)!,
                      Archived: true,
                    });
                    changeStep(2);
                  }}
                >
                  {t("Archive record", "Kaydı arşivle")}
                </button>
              )}
              <button
                className="active"
                disabled={
                  busy ||
                  !!(
                    step === 2 &&
                    !draft.Archived &&
                    draft.Profile &&
                    verified !== profileKey(draft)
                  )
                }
                onClick={step === 2 ? save : advance}
              >
                {busy
                  ? t("Working…", "İşleniyor…")
                  : step !== 2
                    ? t("Continue", "Devam")
                    : draft.Archived
                      ? t("Confirm archive", "Arşivi onayla")
                      : t("Save server", "Sunucuyu kaydet")}
              </button>
            </div>
          )}
        </dialog>
      )}
    </section>
  );
}
function OfflineCustomerRecords({ org, t }: { org: number; t: Translator }) {
  const [book, setBook] = React.useState(emptyTrial);
  React.useEffect(() => {
    if (!trialNetwork(org)) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const view = await getBackendSrv().get<PhysicalView>(trialPath(org));
        if (!active) return;
        const next = parseTrialView(org, view);
        setBook(next);
      } catch (e) {
        if (!active) return;
        const status = (e as { status?: number })?.status;
        setBook((previous) =>
          previous.syncedAt &&
          (status === 503 || status === 502 || status === 504 || status === 0)
            ? { ...previous, stale: true }
            : { ...emptyTrial(), error: true },
        );
      }
      if (active) timer = setTimeout(read, 5000);
    }
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [org]);
  return book.events.length || book.error || book.syncedAt ? (
    <TrialInventory org={org} t={t} book={book} />
  ) : null;
}
type FleetNode = {
  id: string;
  name: string;
  site: string;
  address: string;
  service: string;
  status: string;
  tone: string;
};
function FleetIcon({ kind = "server" }: { kind?: string }) {
  const paths: Labels = {
    site: "M3 21V4h12v17M15 10h6v11M1 21h22M7 8h4M7 12h4M7 16h4",
    server: "M3 3h18v7H3zM3 14h18v7H3zM6 6.5h1M6 17.5h1M11 6.5h6M11 17.5h6",
    service: "M3 5h18v14H3zM7 9l3 3-3 3M13 15h4",
    map: "M9 3h6v5H9zM2 16h7v5H2zM15 16h7v5h-7zM12 8v4M5 16v-4h14v4",
  };
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[kind]} />
    </svg>
  );
}
function FleetMap({
  nodes,
  t,
  open,
}: {
  nodes: FleetNode[];
  t: Translator;
  open: (id: string) => void;
}) {
  const [focus, select] = React.useState("");
  const [scale, zoom] = React.useState(1);
  const groups = Array.from(new Set(nodes.map((n) => n.site)));
  const chosen = nodes.find((n) => n.id === focus);
  return (
    <section
      className="kf-map"
      aria-label={t("Connection map", "Bağlantı haritası")}
    >
      <div className="kf-line">
        <div>
          <strong>{t("Inventory relationships", "Envanter ilişkileri")}</strong>
          <small>
            {t(
              "Site, device and registered service. Traffic is not measured here.",
              "Lokasyon, cihaz ve kayıtlı servis. Bu haritada trafik ölçülmez.",
            )}
          </small>
        </div>
        <div className="kf-line">
          <button
            aria-label={t("Zoom out", "Uzaklaştır")}
            disabled={scale <= 0.8}
            onClick={() => zoom(scale - 0.2)}
          >
            −
          </button>
          <button onClick={() => zoom(1)}>{Math.round(scale * 100)}%</button>
          <button
            aria-label={t("Zoom in", "Yakınlaştır")}
            disabled={scale >= 1.4}
            onClick={() => zoom(scale + 0.2)}
          >
            +
          </button>
        </div>
      </div>
      <div className="kf-line" aria-live="polite">
        {chosen ? (
          <>
            <div>
              <strong>{chosen.name}</strong>
              <small>
                {[chosen.site, chosen.address, chosen.service, chosen.status]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </div>
            <button className="kf-primary" onClick={() => open(chosen.id)}>
              {t("Open device", "Cihazı aç")} →
            </button>
          </>
        ) : (
          <small>
            {t(
              "Select a device to inspect its details.",
              "Ayrıntıları incelemek için bir cihaz seçin.",
            )}
          </small>
        )}
      </div>
      <div className="kf-canvas" tabIndex={0}>
        <div
          style={{
            width: scale * 100 + "%",
            minWidth: 660 * scale,
            fontSize: scale * 14,
          }}
        >
          {groups.map((site) => {
            const part = nodes.filter((n) => n.site === site);
            return (
              <div key={site} className="kf-group">
                <div className="kf-site">
                  <FleetIcon kind="site" />
                  <strong>{site}</strong>
                  <small>
                    {part.length} {t("devices", "cihaz")}
                  </small>
                </div>
                <div>
                  {part.map((n, i) => (
                    <div
                      key={n.id}
                      className="kf-branch"
                      data-focus={n === chosen}
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                      >
                        <path
                          d={
                            (i > 0 ? "M7 0V50" : "") +
                            (i < part.length - 1 ? "M7 50V100" : "") +
                            (i === 0 ? "M0 50H7" : "") +
                            "M7 50H14" +
                            (n.service ? "M61 50H73" : "")
                          }
                          fill="none"
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                      <button
                        className="kf-node"
                        aria-pressed={chosen === n}
                        onClick={() => select(n.id)}
                      >
                        <i data-tone={n.tone} />
                        <strong>{n.name}</strong>
                        <small>{n.address || n.status}</small>
                      </button>
                      {n.service && (
                        <div className="kf-service" title={n.service}>
                          <FleetIcon kind="service" />
                          <span>{n.service}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

type FlowRow = [
  string,
  string,
  string,
  string,
  string,
  string,
  number,
  number,
  number,
  number,
  number,
];
type FlowWindow = {
  minutes?: number;
  format: string;
  end: number;
  mapped: number;
  rows: FlowRow[];
};
const sensors = [
  ["FortiGate", "undefined", "NetFlow · FortiGate"],
  ["VMware", "ingress", "IPFIX · VMware ingress"],
  ["VMware", "egress", "IPFIX · VMware egress"],
];
function validWindow(v: FlowWindow) {
  const n = Number.isSafeInteger;
  return (
    v?.format === "katvero-akvorado-1" &&
    [5,15,60].includes(v.minutes ?? 60) &&
    n(v.end) &&
    v.end > 86400 &&
    v.end < 4102444800 &&
    n(v.mapped) &&
    v.mapped >= v.end - 86400 &&
    v.mapped <= v.end &&
    Array.isArray(v.rows) &&
    v.rows.length > 0 &&
    v.rows.length <= 30000 &&
    v.rows.every(
      (r) =>
        Array.isArray(r) &&
        r.length === 11 &&
        ["primary", "drc"].includes(r[0]) &&
        sensors.some(([s, d]) => s === r[1] && d === r[2]) &&
        [r[3], r[4]].every(
          (id) => typeof id === "string" && /^[PD]-[1-9][0-9]{0,5}$/.test(id),
        ) &&
        r[3] !== r[4] &&
        [r[3][0], r[4][0]].includes(r[0] === "primary" ? "P" : "D") &&
        ["TCP", "UDP"].includes(r[5]) &&
        [r[6], r[7]].every((p) => n(p) && p >= 1 && p <= 65535) &&
        [r[8], r[9]].every((a) => n(a) && a >= 0) &&
        r[9] > 0 &&
        n(r[10]) &&
        r[10] >= v.end - (v.minutes ?? 60)*60 &&
        r[10] < v.end,
    ) &&
    Number.isSafeInteger(v.rows.reduce((sum, r) => sum + r[8] + r[9], 0))
  );
}
function FlowLab({ t, initial }: { t: Translator; initial?: FlowWindow }) {
  const [snapshot, set] = React.useState<FlowWindow | undefined>(() =>
    initial && validWindow(initial) ? initial : undefined,
  );
  const [fail, warn] = React.useState(false);
  const [version, refresh] = React.useState(0);
  const sequence = React.useRef(0);
  return (
    <>
      {!initial && (
        <label className="kvfield">
          {t(
            "Open a local Akvorado snapshot. Data stays in this tab.",
            "Yerel Akvorado kaydını açın. Veri bu sekmede kalır.",
          )}
          <input
            type="file"
            accept=".json"
            aria-label={t("Flow snapshot", "Akış kaydı")}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const seq = ++sequence.current;
              set(undefined);
              warn(false);
              try {
                if (file.size > 8388608) throw Error();
                const v = JSON.parse(await file.text());
                if (!validWindow(v)) throw Error();
                if (seq === sequence.current) {
                  refresh(seq);
                  set(v);
                }
              } catch {
                if (seq === sequence.current) warn(true);
              }
            }}
          />
        </label>
      )}
      {(fail || (initial && !snapshot)) && (
        <p role="alert">{t("Invalid flow snapshot", "Akış kaydı geçersiz")}</p>
      )}
      {snapshot && <FlowExplorer key={version} t={t} data={snapshot} />}
    </>
  );
}
type CustomerFrame = {
  Org: number;
  Revision: number;
  Skipped: number;
  IDs: Record<string, string>;
  Window: FlowWindow;
};
type ReviewIdentity = {
  login: string;
  uid: number;
  role: "Viewer" | "Editor";
  org: number;
};
type ReviewEvent = {
  minutes?: number;
  advice?: "DEPENDENCY" | "SCOPE" | "DIRECTION" | "UNAVAILABLE";
  identity?: ReviewIdentity;
  proposer?: ReviewIdentity;
  id: number;
  version: number;
  at: number;
  actor: string;
  end: number;
  revision: number;
  scope: [string, string, string, string, string, string, number, string];
  state: "draft" | "pending" | "approved" | "rejected" | "failed";
  reason: string;
  result: CheckResult | null;
};
const ReviewOrg = React.createContext(0);
async function reviewRequest(org: number, payload: object) {
  if (org > 0)
    return (await getBackendSrv().post(
      base + "msp/servers/" + org + "/segment-check",
      payload,
    )) as ReviewEvent & { events: ReviewEvent[]; identity: ReviewIdentity };
  const response = await fetch(base + "segment-check", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw Error(String(response.status));
  return response.json();
}
function RuleReviews({
  t,
  assets,
  setEditor,
  revision,
}: {
  t: Translator;
  setEditor: (enabled: boolean) => void;
  assets: Map<string, DiscoveredAsset>;
  revision: number;
}) {
  const customer = React.useContext(ReviewOrg);
  const [identity, identify] = React.useState<ReviewIdentity>();
  React.useEffect(() => {
    if (!identity || typeof document === "undefined") return;
    const previous = document.title;
    document.title = "Katvero · " + identity.login;
    return () => {
      document.title = previous;
    };
  }, [identity?.login]);
  const [events, update] = React.useState<ReviewEvent[]>([]);
  const [selected, pick] = React.useState(0);
  const [filter, change] = React.useState("");
  const [reason, write] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, fail] = React.useState("");
  const [open, toggle] = React.useState(false);
  const [tick, refresh] = React.useState(0);
  const labels = {
    draft: t("Draft", "Taslak"),
    pending: t("Pending", "Onay bekliyor"),
    approved: t("Approved", "Onaylandı"),
    rejected: t("Rejected", "Reddedildi"),
    failed: t("Check failed", "Simülasyon başarısız"),
  };
  const date = (s: number) =>
    new Date(s * 1000).toLocaleString(t("en-GB", "tr-TR"), {
      timeZone: "Europe/Istanbul",
    });
  const load = React.useCallback(async () => {
    const history = await reviewRequest(customer, { op: "list" });
    if (
      !Array.isArray(history.events) ||
      !Number.isSafeInteger(history.identity?.org) ||
      history.identity.org < 1
    )
      throw Error();
    return history as { identity: ReviewIdentity; events: ReviewEvent[] };
  }, [customer]);
  React.useEffect(() => {
    let active = true;
    const read = () =>
      load()
        .then((data) => {
          if (active) {
            update(data.events);
            identify(data.identity);
            setEditor(data.identity.role === "Editor");
          }
        })
        .catch(() => {
          if (active) {
            identify(undefined);
            setEditor(false);
            update([]);
          }
          if (active)
            fail(
              t("Refresh the review list.", "İnceleme listesini yenileyin."),
            );
        });
    const focus = (e: Event) => {
      pick((e as CustomEvent<number>).detail);
      toggle(true);
      change("");
      write("");
      fail("");
      refresh((n) => n + 1);
    };
    window.addEventListener("kv-review", focus);
    void read();
    return () => {
      active = false;
      window.removeEventListener("kv-review", focus);
    };
  }, [load, tick, t, setEditor]);
  const latest = [
    ...new Map([...events].reverse().map((e) => [e.id, e])).values(),
  ].sort((a, b) => b.at - a.at || b.id - a.id);
  const visible = latest.filter((e) => !filter || e.state === filter);
  const item = visible.find((e) => e.id === selected) ?? visible[0];
  React.useEffect(() => write(""), [item?.id, item?.version]);
  const pending = latest.filter((e) => e.state === "pending").length;
  const action = async (op: string) => {
    if (!item || busy) return;
    setBusy(true);
    fail("");
    try {
      const next: ReviewEvent = await reviewRequest(customer, {
        op,
        id: item.id,
        version: item.version,
        reason: reason.trim(),
      });
      update((old) => [next, ...old]);
      write("");
      change("");
      pick(next.id);
    } catch {
      fail(
        t(
          "Review not updated. Check the latest version, traffic and reason.",
          "Kayıt güncellenmedi. Son sürümü, trafik verisini ve gerekçeyi kontrol edin.",
        ),
      );
    } finally {
      setBusy(false);
      refresh((n) => n + 1);
    }
  };
  const title = (e: ReviewEvent) => {
    const s = e.scope;
    return (
      "#" +
      e.id +
      " · " +
      (assets.get(s[3])?.Name || "?") +
      " → " +
      (assets.get(s[4])?.Name || "?") +
      " · " +
      s[5] +
      "/" +
      s[6] +
      " · " +
      (s[7] === "deny" ? t("Deny", "Engelle") : t("Allow", "İzin ver"))
    );
  };
  const history = item ? events.filter((e) => e.id === item.id) : [];
  const own =
    identity &&
    item?.proposer &&
    (item.proposer.uid === identity.uid ||
      item.proposer.login === identity.login);
  const editor = identity?.role === "Editor";
  const decide = editor && !!item?.proposer && !own;
  const needsCheck =
    item &&
    (item.state !== "pending" ||
      item.revision !== revision ||
      Date.now() / 1000 - item.end > 900);
  return (
    <div className="kt-reviews">
      <div className="kf-line">
        <button
          aria-expanded={open}
          onClick={() => {
            toggle(!open);
            refresh((n) => n + 1);
            fail("");
          }}
        >
          {t("Rule review", "Kural inceleme")} · {pending}{" "}
          {t("pending", "bekleyen")} {open ? "▴" : "▾"}
        </button>
        {identity && (
          <span className="kf-pill">
            Grafana · {identity.login} · {identity.role}
          </span>
        )}
        <small>
          {t(
            "Local SQLite · Decisions never deploy rules",
            "Yerel SQLite · Kararlar canlıya uygulanmaz",
          )}
        </small>
      </div>
      {error && <p role="alert">{error}</p>}
      {open && (
        <>
          <div className="tools">
            <select
              aria-label={t("Review status", "İnceleme durumu")}
              value={filter}
              disabled={busy}
              onChange={(e) => {
                change(e.target.value);
                pick(0);
                write("");
              }}
            >
              <option value="">{t("All states", "Tüm durumlar")}</option>
              {Object.entries(labels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
            <select
              aria-label={t("Saved rule", "Kayıtlı kural")}
              disabled={busy}
              value={item?.id || 0}
              onChange={(e) => {
                pick(Number(e.target.value));
                write("");
              }}
            >
              {visible.map((e) => (
                <option key={e.id} value={e.id}>
                  {title(e)} · {labels[e.state]}
                </option>
              ))}
            </select>
            <button
              disabled={busy}
              onClick={() => {
                refresh((n) => n + 1);
                fail("");
              }}
            >
              {t("Refresh history", "Geçmişi yenile")}
            </button>
          </div>
          {!item ? (
            <p>
              {t(
                "No saved rules in this view.",
                "Bu görünümde kayıtlı kural yok.",
              )}
            </p>
          ) : (
            <>
              <strong>{title(item)}</strong>
              <p>
                {item.scope
                  .slice(0, 3)
                  .filter((s) => s !== "undefined")
                  .join(" · ")}
                　{labels[item.state]} · v{item.version}
              </p>
              <p>
                {t("Proposed by", "Öneren")} ·{" "}
                {item.proposer?.login ||
                  t("Legacy session · read only", "Eski oturum · salt okunur")}
              </p>
              {own &&
                item.state !== "approved" &&
                item.state !== "rejected" && (
                  <small>
                    {t(
                      "Another authorized editor must review your proposal.",
                      "Öneriniz için başka bir yetkili Editor karar vermelidir.",
                    )}
                  </small>
                )}
              <h3>{t("Change history", "Değişiklik geçmişi")}</h3>
              <div className="kt-history">
                {history.map((e) => (
                  <article key={e.version}>
                    <strong>
                      v{e.version} · {labels[e.state]}
                    </strong>
                    　
                    <small>
                      {date(e.at)} TRT · {e.actor}{" "}
                      {e.identity && " · " + e.identity.role}
                    </small>
                    {e.reason && <p>{e.reason}</p>}
                    {e.advice && (
                      <p className="mint">
                        {t("Local AI", "Yerel AI")} ·{" "}
                        {
                          {
                            DEPENDENCY: t(
                              "Check service dependencies with the owner before any restriction.",
                              "Kısıtlama öncesi servis bağımlılıklarını sahibiyle doğrulayın.",
                            ),
                            DIRECTION: t(
                              "Check for return traffic and confirm the destination port.",
                              "Dönüş trafiğini kontrol edin ve hedef portu doğrulayın.",
                            ),
                            SCOPE: t(
                              "Review whether a narrower service scope is possible.",
                              "İzin kapsamının daraltılıp daraltılamayacağını kontrol edin.",
                            ),
                            UNAVAILABLE: t(
                              "Model unavailable. Only check-mode evidence is available.",
                              "Model erişilemiyor. Yalnız simülasyon kanıtı var.",
                            ),
                          }[e.advice]
                        }
                      </p>
                    )}
                    {e.result && (
                      <>
                        <p>
                          Ansible --check · {t("Window end", "Pencere sonu")}{" "}
                          {date(e.end)} TRT · {e.minutes ?? 60} {t("min","dk")}
                        </p>
                        <div className="kf-info">
                          {[
                            [t("Records", "Kayıt"), e.result.records],
                            [t("Source ports", "Kaynak portu"), e.result.ports],
                            [
                              t("Matched bytes", "Eşleşen bayt"),
                              e.result.bytes,
                            ],
                            [
                              t("Blocked bytes", "Engellenecek bayt"),
                              e.result.blocked,
                            ],
                            [t("Other bytes", "Diğer bayt"), e.result.other],
                            [
                              t("Possible replies", "Olası dönüş"),
                              e.result.replies,
                            ],
                          ].map(([k, v]) => (
                            <div key={k}>
                              <small>{k}</small>
                              <strong>
                                {v.toLocaleString(t("en-GB", "tr-TR"))}
                              </strong>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </article>
                ))}
              </div>
              {editor &&
                item.proposer &&
                item.state !== "approved" &&
                item.state !== "rejected" && (
                  <>
                    {needsCheck && (
                      <small>
                        {t(
                          "Approval requires a successful check from the current inventory within 15 minutes.",
                          "Onay için mevcut envanterle son 15 dakika içinde başarılı simülasyon gerekir.",
                        )}
                      </small>
                    )}
                    <div className="tools">
                      <button disabled={busy} onClick={() => action("repeat")}>
                        {t(
                          "Run Ansible check",
                          "Ansible ile yeniden simüle et",
                        )}
                      </button>
                      <input
                        aria-label={t("Decision reason", "Karar gerekçesi")}
                        placeholder={t(
                          "Reason · 3–300 characters",
                          "Gerekçe · 3–300 karakter",
                        )}
                        disabled={!decide || busy}
                        maxLength={300}
                        value={reason}
                        onChange={(e) => write(e.target.value)}
                      />
                      <button
                        className="kf-primary"
                        disabled={
                          !decide ||
                          busy ||
                          needsCheck ||
                          reason.trim().length < 3
                        }
                        onClick={() => action("approve")}
                      >
                        {t("Approve simulation", "Simülasyonu onayla")}
                      </button>
                      <button
                        disabled={!decide || busy || reason.trim().length < 3}
                        onClick={() => action("reject")}
                      >
                        {t("Reject", "Reddet")}
                      </button>
                    </div>
                  </>
                )}
            </>
          )}
        </>
      )}
    </div>
  );
}

type DispatchItem={ID:string;State:string;Revision:number;Attempts:number;Last:string;At:number;Receipt:boolean};
function NotificationQueue({url,t}:{url:string;t:Translator}){
  const [page,move]=React.useState(0);
  const [tick,reload]=React.useState(0);
  const [busy,lock]=React.useState(false);
  const [data,set]=React.useState<{items:DispatchItem[];editor:boolean;more:boolean}>();
  const [note,status]=React.useState("");
  const [offline,unavailable]=React.useState(false);
  React.useEffect(()=>{
    let active=true;
    let timer:ReturnType<typeof setTimeout>;
    const load=async()=>{
      try{
        const result=await getBackendSrv().get<NonNullable<typeof data>>(url+"outbox?page="+page);
        if(active){set(result);unavailable(false)}
      }catch{if(active){set(undefined);unavailable(true)}}
      if(active)timer=setTimeout(load,15000);
    };
    load();
    return ()=>{active=false;clearTimeout(timer)};
  },[url,page,tick]);
  const text:Record<string,string>={
    pending:t("Pending","Bekliyor"),held:t("On hold","Duraklatıldı"),retry:t("Queued for retry","Tekrar deneme kuyruğunda"),
    failed:t("Failed","Başarısız"),claimed:t("Claimed","İşçi aldı"),uncertain:t("Delivery uncertain","Teslimat belirsiz"),
    hold:t("Hold","Duraklat"),release:t("Return to queue","Kuyruğa geri bırak"),
    review:t("Flag for review","İncelemeye al"),verify:t("Confirm with receipt","Alıcı kaydıyla doğrula"),
  };
  const act=async(row:DispatchItem,Action:string)=>{
    const {ID,State,Revision,Attempts}=row;
    lock(true);
    try{
      await getBackendSrv().post(url+"outbox",{ID,Action,State,Revision,Attempts});
      status(Action==="verify"?t("Receipt confirmed. No resend.","Alıcı kaydı doğrulandı. Yeniden gönderilmedi."):t("Action recorded","İşlem kaydedildi"));
    }catch{status(t("Action failed. Check the refreshed state and permissions.","İşlem başarısız. Güncel durumu ve yetkileri kontrol edin."))}
    finally{set(undefined);reload(n=>n+1);lock(false)}
  };
  const change=(n:number)=>{set(undefined);move(n)};
  return <section style={{margin:"16px 0",padding:12,border:"1px solid #65778966",borderRadius:8}}>
    <strong>{t("Notification queue","Bildirim kuyruğu")}</strong>{" "}
    <button disabled={busy} onClick={()=>reload(n=>n+1)}>{t("Refresh","Yenile")}</button>
    <p role="status">{note}</p>
    {!data?<p>{offline?t("Queue data unavailable","Kuyruk verisi alınamadı"):t("Loading queue…","Kuyruk yükleniyor…")}</p>:
      <>
        {data.items.length>0&&<p>{t("Page","Sayfa")} {page+1} · {data.items.length} {t("notifications","bildirim")} · {data.items.filter(r=>r.State==="uncertain").length} {t("uncertain on this page","belirsiz teslimat")}</p>}
        {!data.items.length&&<p>{t("No outstanding notifications on this page","Bu sayfada bekleyen bildirim yok")}</p>}
        {data.items.map(row=>{
          const actions=row.State==="held"?["release"]:["pending","retry"].includes(row.State)?["hold"]:
            row.State==="uncertain"?(row.Receipt?["verify"]:row.Last==="review"?[]:["review"]):[];
          return <article key={row.ID} style={{padding:"10px 0",borderTop:"1px solid #65778944"}}>
            <code>{row.ID.slice(0,12)}</code> · <strong>{text[row.State]}</strong> · {t("Attempts","Deneme")} {row.Attempts}
            {row.State==="uncertain"&&<p>{row.Receipt?t("Receiver record found","Alıcı kaydı bulundu"):t("No receipt yet. Automatic resend blocked.","Alıcı kaydı bekleniyor. Otomatik tekrar engellendi.")}</p>}
            {row.At>0&&<p>{t("Last action","Son işlem")} · {text[row.Last]} · {new Date(row.At*1000).toLocaleString(t("en-GB","tr-TR"))}</p>}
            {data.editor&&actions.map(a=><button key={a} disabled={busy} onClick={()=>act(row,a)}>{text[a]}</button>)}
          </article>
        })}
        {data.more&&<button disabled={busy} onClick={()=>change(page+1)}>{t("Next","Sonraki")}</button>}
      </>}
    {page>0&&<button disabled={busy} onClick={()=>change(page-1)}>{t("Previous","Önceki")}</button>}
  </section>
}

function CustomerIncidents({org,t}:{org:number;t:Translator}) {
  const url=base+"msp/servers/"+org+"/";
  const [data,set]=React.useState<{smtp?:{At:number;Total:number;Deferred:number;Oldest:number;Bytes:number;Peak:number};cases:Incident[];actions:Record<string,string>;editor:boolean}>();
  const [error,fail]=React.useState(false);
  const [tick,reload]=React.useState(0);
  const [busy,lock]=React.useState(false);
  React.useEffect(()=>{
    let active=true;
    const load=async()=>{
      try {
        const result=await getBackendSrv().get<NonNullable<typeof data>>(url+"cases");
        if(active){set(result);fail(false)}
      } catch {if(active){set(undefined);fail(true)}}
    };
    load();
    const timer=setInterval(load,30000);
    return ()=>{active=false;clearInterval(timer)};
  },[url,tick]);
  const label=(code:string)=>t(data?.actions[code]||code,trAdvice[code]||code);
  const confirm=async(ID:string,Action:string)=>{
    lock(true);
    try {await getBackendSrv().post(url+"confirm",{ID,Action});reload(n=>n+1)}
    catch {fail(true)}
    finally {lock(false)}
  };
  return <details className="kt-edge">
    <summary>{t("Alarm analysis and case memory","Alarm analizi ve vaka hafızası")} · {data?.cases.length??"—"}</summary>
    <button onClick={()=>reload(n=>n+1)}>{t("Refresh","Yenile")}</button>
    {error&&<p role="alert">{t("Request failed. Refresh and check access.","İstek başarısız. Yenileyip erişimi kontrol edin.")}</p>}
    {data && <section aria-label={t("SMTP queue","SMTP kuyruğu")}>
      <strong>{t("SMTP queue","SMTP kuyruğu")}</strong>
      {data.smtp ? <p>
        {t("Queued","Bekleyen")} {data.smtp.Total} · {t("Deferred","Ertelenen")} {data.smtp.Deferred} · {t("Oldest","En eski")} {data.smtp.Oldest} s · {t("Peak","Zirve")} {data.smtp.Peak} · {Math.ceil(data.smtp.Bytes/1024)} KiB
        <br/>{t("Last sample","Son ölçüm")} {new Date(data.smtp.At*1000).toLocaleString(t("en-GB","tr-TR"))}
      </p> : <p>{t("No current sample","Güncel ölçüm yok")}</p>}
    </section>}
    <NotificationQueue url={url} t={t}/>
    {data?.cases.length===0&&<p>{t("No cases yet.","Henüz vaka yok.")}</p>}
    {data?.cases.map(c=><article key={c.ID} style={{borderTop:"1px solid #5675",padding:"12px 0"}}>
      <strong>{c.Site} · {c.Host} · {c.Status==="resolved"?t("Resolved","Düzeldi"):t("Firing event","Alarm olayı")}</strong>
      <p>{new Date(c.Created*1000).toLocaleString(t("en-GB","tr-TR"))} · {c.Signals.join(" + ")}</p>
      <ChainTimeline c={c} t={t} />
      <p>{c.Route==="local"?t("Local AI","Yerel AI"):t("Standard analysis","Standart analiz")} · {label(c.Action)}</p>
      <small>{t("Related verified cases","Benzer doğrulanmış vakalar")} · {c.History?.length??0}</small>
      {c.Verified?<p>{t("Operator confirmed","Operatör doğruladı")} · {c.Confirmed==="none"?t("None helped","Hiçbiri faydalı olmadı"):label(c.Confirmed)}</p>:
      data.editor&&c.Status==="firing"&&c.State==="preview"&&<details>
        <summary>{t("Record the useful check","Faydalı kontrolü kaydet")}</summary>
        {[...c.Options,"none"].map(code=><button disabled={busy} key={code} onClick={()=>confirm(c.ID,code)}>{code==="none"?t("None helped","Hiçbiri faydalı olmadı"):label(code)}</button>)}
      </details>}
    </article>)}
  </details>
}

function NamedTraffic({
  t,
  view,
  inspect,
}: {
  t: Translator;
  view: PhysicalView;
  inspect: (id: string) => void;
}) {
  const [editor, setEditor] = React.useState(false);
  const [frame, set] = React.useState<CustomerFrame>();
  const [lost, fail] = React.useState(false);
  const [tick, retry] = React.useState(0);
  const { Org, Revision } = view;
  React.useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await getBackendSrv().get<CustomerFrame>(
          base + "msp/servers/" + Org + "/flows",
        );
        if (
          next.Org !== Org ||
          next.Revision !== Revision ||
          !validWindow(next.Window) ||
          !next.IDs ||
          !Number.isSafeInteger(next.Skipped) ||
          next.Skipped < 0 ||
          next.Window.rows.some(
            (r) =>
              !Object.prototype.hasOwnProperty.call(next.IDs, r[3]) ||
              !Object.prototype.hasOwnProperty.call(next.IDs, r[4]),
          )
        )
          throw Error();
        if (active) {
          set(next);
          fail(false);
        }
      } catch {
        if (active) {
          set(undefined);
          fail(true);
        }
      }
      if (active) timer = setTimeout(poll, 30000);
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [Org, Revision, tick]);
  const now = Math.floor(Date.now() / 1000);
  const assets = new Map(view.Assets?.map((a) => [a.ID, a]));
  const devices = new Map<string, DiscoveredAsset>();
  const valid =
    frame &&
    frame.Org === Org &&
    frame.Revision === Revision &&
    !view.Stale &&
    !view.SourceStale &&
    frame.Window.end >= now - 150 &&
    frame.Window.end <= now + 10 &&
    frame.Window.mapped >= now - 86400 &&
    new Set(Object.values(frame.IDs)).size === Object.keys(frame.IDs).length &&
    Object.entries(frame.IDs).every(([alias, id]) => {
      const device = assets.get(id);
      if (
        !device ||
        device.Kind !== "VM" ||
        device.Site !== (alias.startsWith("P-") ? "primary" : "drc") ||
        !device.Sources.split(",").includes("vCenter")
      )
        return false;
      devices.set(alias, device);
      return true;
    });
  if (!valid || !frame)
    return (
      <div role="status">
        {!frame && !lost
          ? t("Loading Akvorado…", "Akvorado yükleniyor…")
          : t(
              "Feed or inventory unavailable. Retrying automatically.",
              "Akış veya envanter güncel değil. Otomatik yeniden denenecek.",
            )}{" "}
        <button onClick={() => retry((n) => n + 1)}>
          {t("Retry", "Tekrar dene")}
        </button>
      </div>
    );
  return (
    <>
      <div className="kf-line">
        <h3>Akvorado · {devices.size} VM</h3>
        <small>
          {t("Auto refresh · 30 s", "Otomatik yenileme · 30 sn")} ·{" "}
          {t("Unmatched records", "Eşleşmeyen kayıtlar")} {frame.Skipped}
        </small>
      </div>
      <ReviewOrg.Provider value={view.ReviewEnabled ? Org : 0}>
        {(view.ReviewEnabled ||
          (typeof window !== "undefined" &&
            (window as Window & { kvFlowCheck?: boolean }).kvFlowCheck ===
              true &&
            Org === 1)) && (
          <RuleReviews
            setEditor={setEditor}
            t={t}
            assets={assets}
            revision={Revision}
          />
        )}
        <FlowExplorer
          t={t}
          data={frame.Window}
          revision={editor ? frame.Revision : undefined}
          devices={devices}
          inspect={inspect}
          key={JSON.stringify(Object.entries(frame.IDs).sort())}
        />
      </ReviewOrg.Provider>
    </>
  );
}

type CheckResult = {
  records: number;
  bytes: number;
  replies: number;
  other: number;
  blocked: number;
  ports: number;
};
type EdgeProps = {
  t: Translator;
  name: (id: string) => string;
  volume: (n: number) => string;
  revision?: number;
  end: number;
};
function EdgePanel({
  rows,
  t,
  name,
  volume,
  revision,
  end,
  close,
}: EdgeProps & { rows: FlowRow[]; close: () => void }) {
  const [offset, page] = React.useState(0);
  const [proposal, propose] = React.useState<FlowRow>();
  const [action, setAction] = React.useState("deny");
  const [result, show] = React.useState<CheckResult>();
  const [state, status] = React.useState("");
  const enabled = revision !== undefined;
  const start = offset < rows.length ? offset : 0;
  const first = rows[0];
  const forward = rows
    .filter((r) => r[3] === first[3])
    .reduce((n, r) => n + r[8], 0);
  const reverse = rows.reduce((n, r) => n + r[8], 0) - forward;
  const current =
    proposal &&
    rows.find((r) => r.slice(0, 8).every((x, i) => x === proposal[i]));
  const [stamp, setStamp] = React.useState(0);
  const customer = React.useContext(ReviewOrg);
  const [saved, remember] = React.useState(0);
  const run = async (op: "check" | "draft") => {
    if (!current || !enabled || state === "busy") return;
    status("busy");
    remember(0);
    show(undefined);
    setStamp(end);
    try {
      const event: ReviewEvent = await reviewRequest(customer, {
        op,
        end,
        revision,
        row: current.slice(0, 8),
        action,
      });
      remember(event.id);
      window.dispatchEvent(new CustomEvent("kv-review", { detail: event.id }));
      if (op === "check" && event.result) show(event.result);
      status(event.state === "failed" ? "failed" : "ok");
    } catch (e) {
      status(e instanceof Error && e.message === "409" ? "stale" : "failed");
    }
  };
  return (
    <div className="kt-edge">
      <div className="kf-line">
        <strong>
          {name(first[3])} ↔ {name(first[4])}
        </strong>
        <span>
          → {volume(forward)}　← {volume(reverse)}
        </span>
        <button onClick={close}>{t("Close details", "Ayrıntıları kapat")}</button>
      </div>
      <small>
        {t(
          "Filtered port pairs · sorted by volume",
          "Filtreli port çiftleri · hacme göre sıralı",
        )}{" "}
        · {first[1]} ·{" "}
        {new Date(end * 1000).toLocaleTimeString("tr-TR", {
          timeZone: "Europe/Istanbul",
        })}{" "}
        TRT
      </small>
      {current && (
        <div className="kt-intent">
          <strong>
            {t("Microsegmentation proposal", "Mikrosegmentasyon önerisi")} ·{" "}
            {t("Lab only", "Yalnız laboratuvar")}
          </strong>
          <p>
            {name(current[3])} · * → {name(current[4])} · {current[5]}/
            {current[7]}
          </p>
          <small>
            {t(
              "All source ports on this sensor, including rows hidden by filters. Verify the service direction before interpreting results.",
              "Bu sensörde filtrelerle gizlenenler dahil tüm kaynak portları kapsanır. Sonucu yorumlamadan önce servis yönünü doğrulayın.",
            )}
          </small>
          {current[7] >= 49152 && (
            <p className="amber">
              {t(
                "High destination port, possibly return traffic.",
                "Yüksek hedef portu, dönüş trafiği olabilir.",
              )}
            </p>
          )}
          <div className="tools">
            <select
              aria-label={t("Proposed action", "Önerilen işlem")}
              disabled={state === "busy"}
              value={action}
              onChange={(e) => {
                setAction(e.target.value);
                show(undefined);
                status("");
                remember(0);
              }}
            >
              <option value="deny">{t("Deny", "Engelle")}</option>
              <option value="allow">{t("Allow", "İzin ver")}</option>
            </select>
            <button disabled={state === "busy"} onClick={() => run("draft")}>
              {t("Save draft", "Taslağı kaydet")}
            </button>
            <button
              className="kf-primary"
              disabled={state === "busy"}
              onClick={() => run("check")}
            >
              {state === "busy"
                ? t("Checking…", "Simülasyon sürüyor…")
                : t("Simulate with Ansible", "Ansible ile simüle et")}
            </button>
          </div>
          <div role="status">
            {saved > 0 && (
              <button
                onClick={() => {
                  window.dispatchEvent(
                    new CustomEvent("kv-review", { detail: saved }),
                  );
                  document
                    .querySelector(".kt-reviews")
                    ?.scrollIntoView({ block: "center" });
                }}
              >
                #{saved} ·{" "}
                {t("Saved · Review history", "Kaydedildi · Geçmişi incele")}
              </button>
            )}
            {state === "stale" &&
              t(
                "Snapshot changed. Retry after refresh.",
                "Veri penceresi değişti. Yenileme sonrası tekrar deneyin.",
              )}
            {state === "failed" &&
              t(
                "Lab check unavailable. Retry.",
                "Laboratuvar simülasyonu tamamlanamadı. Tekrar deneyin.",
              )}
            {result && (
              <>
                <strong className="mint">
                  Ansible --check · {t("No changes", "Değişiklik yok")} ·{" "}
                  {new Date(stamp * 1000).toLocaleTimeString("tr-TR", {
                    timeZone: "Europe/Istanbul",
                  })}{" "}
                  TRT
                </strong>
                {stamp !== end && (
                  <p className="amber">
                    {t(
                      "Previous snapshot. Run again for current data.",
                      "Önceki pencere. Güncel veri için tekrar çalıştırın.",
                    )}
                  </p>
                )}
                <div className="kf-info">
                  {[
                    [t("Matching records", "Eşleşen kayıt"), result.records],
                    [t("Source ports", "Kaynak portları"), result.ports],
                    [
                      t("Matching traffic", "Eşleşen hacim"),
                      volume(result.bytes),
                    ],
                    [
                      t("Would block", "Engellenecek hacim"),
                      volume(result.blocked),
                    ],
                    [
                      t("Outside rule", "Kural dışı hacim"),
                      volume(result.other),
                    ],
                    [
                      t("Possible reply records", "Olası dönüş kaydı"),
                      result.replies,
                    ],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <small>{label}</small>
                      <strong>{value}</strong>
                    </div>
                  ))}
                </div>
                <small>
                  {t(
                    "Observed hour only. Existing firewall policy and unseen traffic are unknown.",
                    "Yalnız gözlenen saat değerlendirilir. Mevcut güvenlik kuralları ve gözlenmeyen trafik hesaba katılmaz.",
                  )}
                </small>
              </>
            )}
          </div>
        </div>
      )}
      <div className="wrap" style={{ maxHeight: 256, overflow: "auto" }}>
        <table>
          <thead>
            <tr>
              {[
                t("Source · port", "Kaynak · port"),
                t("Destination · port", "Hedef · port"),
                t("Protocol", "Protokol"),
                t("Records", "Kayıt"),
                t("Volume", "Hacim"),
                t("Last · TRT", "Son · TRT"),
                ...(enabled ? [t("Simulation", "Simülasyon")] : []),
              ].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(start, start + 8).map((r, i) => (
              <tr key={i}>
                <td>
                  {name(r[3])} · {r[6]}
                </td>
                <td>
                  {name(r[4])} · {r[7]}
                </td>
                <td>{r[5]}</td>
                <td>{r[9]}</td>
                <td title={r[8] + " B"}>{volume(r[8])}</td>
                <td>
                  {new Date(r[10] * 1000).toLocaleTimeString("tr-TR", {
                    timeZone: "Europe/Istanbul",
                  })}
                </td>
                {enabled && (
                  <td>
                    <button
                      disabled={
                        state === "busy" || r[3] === r[4] || !r[6] || !r[7]
                      }
                      aria-pressed={current === r}
                      onClick={() => {
                        propose(r);
                        show(undefined);
                        status("");
                        remember(0);
                        setAction("deny");
                      }}
                    >
                      {t("Propose rule", "Kural öner")}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="tools">
        <button disabled={!start} onClick={() => page(start - 8)}>
          ←
        </button>
        {start + 1}–{Math.min(rows.length, start + 8)} / {rows.length}
        <button
          disabled={start + 8 >= rows.length}
          onClick={() => page(start + 8)}
        >
          →
        </button>
      </div>
    </div>
  );
}

function TrafficTopology({
  end,
  revision,
  links,
  peer,
  pick,
  name,
  volume,
  t,
}: {
  end: number;
  revision?: number;
  links: { from: string; to: string; bytes: number; rows: FlowRow[] }[];
  peer: string;
  pick: (id: string) => void;
  name: (id: string) => string;
  volume: (n: number) => string;
  t: Translator;
}) {
  const pane = React.useRef<HTMLDivElement>(null);
  const [hover, setHover] = React.useState("");
  const [offset, setOffset] = React.useState(0);
  const [other, selectOther] = React.useState("");
  const [way, setWay] = React.useState("");
  const stats = new Map<
    string,
    { rx: number; tx: number; neighbors: Set<string> }
  >();
  const arcs = new Map<
    string,
    {
      a: string;
      b: string;
      ab: number;
      ba: number;
      forward: boolean;
      reverse: boolean;
    }
  >();
  for (const { from, to, bytes } of links) {
    for (const id of [from, to])
      if (!stats.has(id)) stats.set(id, { rx: 0, tx: 0, neighbors: new Set() });
    stats.get(from)!.tx += bytes;
    stats.get(to)!.rx += bytes;
    stats.get(from)!.neighbors.add(to);
    stats.get(to)!.neighbors.add(from);
    const [a, b] = [from, to].sort(),
      key = a + "/" + b;
    const arc = arcs.get(key) ?? {
      a,
      b,
      ab: 0,
      ba: 0,
      forward: false,
      reverse: false,
    };
    if (from === a) {
      arc.ab += bytes;
      arc.forward = true;
    } else {
      arc.ba += bytes;
      arc.reverse = true;
    }
    arcs.set(key, arc);
  }
  const ids = [...stats.keys()].sort(
    (a, b) =>
      stats.get(b)!.neighbors.size - stats.get(a)!.neighbors.size ||
      name(a).localeCompare(name(b)),
  );
  const hub = peer || ids[0],
    rest = ids.filter((id) => id !== hub);
  const height = Math.max(264, Math.ceil(rest.length / 2) * 84 + 28);
  const coords = new Map([[hub, { x: 420, y: height / 2 }]]);
  rest.forEach((id, i) => {
    const n = Math.ceil((rest.length - (i % 2)) / 2);
    coords.set(id, {
      x: i % 2 ? 722 : 118,
      y: height / 2 + (Math.floor(i / 2) - (n - 1) / 2) * 84,
    });
  });
  const max = Math.max(1, ...Array.from(arcs.values(), (e) => e.ab + e.ba));
  const [edge, setEdge] = React.useState("");
  const activeEdge = arcs.get(edge);
  const pairRows = activeEdge
    ? links
        .filter((l) => [l.from, l.to].sort().join("/") === edge)
        .flatMap((l) => l.rows)
        .sort((a, b) => b[8] - a[8])
    : [];
  const openEdge = (id: string) => {
    setEdge(id);
    setHover("");
    pane.current?.scrollIntoView?.({ block: "start" });
  };
  const selected = stats.get(peer);
  const rows = peer
    ? links
        .filter(
          (l) =>
            (!other || other === (l.from === peer ? l.to : l.from)) &&
            (!way || (way === "tx" ? l.from : l.to) === peer),
        )
        .flatMap((l) => l.rows)
        .sort((a, b) => b[8] - a[8])
    : [];
  const start = offset < rows.length ? offset : 0;
  const color = (id: string) => (id.startsWith("P") ? "#56ddf6" : "#baa5ff");
  const change = (id: string) => {
    setOffset(0);
    selectOther("");
    setWay("");
    setHover("");
    pick(id === peer ? "" : id);
    pane.current?.scrollIntoView?.({ block: "start" });
  };
  return (
    <div className="kt" ref={pane}>
      <div className="kf-line">
        <strong>
          {t("Traffic topology", "Trafik topolojisi")} · {ids.length} VM
        </strong>
        <small>
          <span style={{ color: color("P") }}>● Primary</span>{" · "}
          <span style={{ color: color("D") }}>● DRC</span>{" · "}
          {t("Line width = volume", "Çizgi kalınlığı = hacim")}
        </small>
      </div>
      {activeEdge ? (
        <EdgePanel
          key={edge}
          rows={pairRows}
          t={t}
          name={name}
          volume={volume}
          end={end}
          revision={revision}
          close={() => setEdge("")}
        />
      ) : selected ? (
        <div className="kt-panel">
          <div className="kf-line">
            <strong>
              {name(peer)} · {selected.neighbors.size} {t("peers", "cihaz")}
            </strong>
            <span style={{ color: "#58e5c3" }}>
              ↓ {t("Received", "Gelen")} {volume(selected.rx)}
            </span>
            <span style={{ color: "#ffc47d" }}>
              ↑ {t("Sent", "Giden")} {volume(selected.tx)}
            </span>
            <button onClick={() => change(peer)}>
              {t("All devices", "Tüm cihazlar")}
            </button>
          </div>
          <div className="tools">
            <select
              aria-label={t("Peer", "Karşı cihaz")}
              value={other}
              onChange={(e) => {
                selectOther(e.target.value);
                setOffset(0);
              }}
            >
              <option value="">{t("All peers", "Tüm karşı cihazlar")}</option>
              {[...selected.neighbors].map((id) => (
                <option key={id} value={id}>
                  {name(id)}
                </option>
              ))}
            </select>
            <select
              aria-label={t("Device direction", "Cihaz yönü")}
              value={way}
              onChange={(e) => {
                setWay(e.target.value);
                setOffset(0);
              }}
            >
              <option value="">{t("Both directions", "Her iki yön")}</option>
              <option value="rx">{t("Received", "Gelen")}</option>
              <option value="tx">{t("Sent", "Giden")}</option>
            </select>
            <strong>{volume(rows.reduce((n, r) => n + r[8], 0))}</strong>
            <button disabled={!start} onClick={() => setOffset(start - 10)}>
              ←
            </button>
            {rows.length ? start + 1 : 0}–{Math.min(rows.length, start + 10)} /{" "}
            {rows.length}
            <button
              disabled={start + 10 >= rows.length}
              onClick={() => setOffset(start + 10)}
            >
              →
            </button>
          </div>
          <div className="wrap" style={{ maxHeight: 215, overflow: "auto" }}>
            <table>
              <thead>
                <tr>
                  {[
                    t("Direction", "Yön"),
                    t("Source · port", "Kaynak · port"),
                    t("Destination · port", "Hedef · port"),
                    t("Protocol", "Protokol"),
                    t("Volume", "Hacim"),
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(start, start + 10).map((r, i) => (
                  <tr key={i}>
                    <td
                      style={{ color: r[3] === peer ? "#ffc47d" : "#58e5c3" }}
                    >
                      {r[3] === peer
                        ? t("↑ Sent", "↑ Giden")
                        : t("↓ Received", "↓ Gelen")}
                    </td>
                    <td>
                      {name(r[3])} · {r[6]}
                    </td>
                    <td>
                      {name(r[4])} · {r[7]}
                    </td>
                    <td>{r[5]}</td>
                    <td title={r[8] + " B"}>{volume(r[8])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <small>
          {t(
            "Select a VM to inspect traffic and port pairs. Select a line for port details.",
            "Trafiği ve port çiftlerini görmek için bir VM seçin. Port detayları için bağlantı çizgisine tıklayın.",
          )}
        </small>
      )}
      <div className="kt-scroll">
        <div style={{ position: "relative", minWidth: 700, height }}>
          <svg
            width="100%"
            height={height}
            viewBox={"0 0 840 " + height}
            preserveAspectRatio="none"
            aria-label={t("Traffic links", "Trafik bağlantıları")}
          >
            {[...arcs.values()].map(({ a, b, ab, ba, forward, reverse }) => {
              const u = coords.get(a)!,
                v = coords.get(b)!;
              const same = u.x === v.x,
                sign = same ? (u.x < 420 ? -1 : 1) : Math.sign(v.x - u.x);
              const x = u.x + sign * 86,
                z = v.x + (same ? sign : -sign) * 86;
              const anchor = (id: string, otherId: string) => {
                const neighbors = [...stats.get(id)!.neighbors].sort(
                  (l, r) => coords.get(l)!.y - coords.get(r)!.y,
                );
                return (
                  coords.get(id)!.y +
                  (neighbors.indexOf(otherId) - (neighbors.length - 1) / 2) *
                    Math.min(12, 48 / Math.max(1, neighbors.length - 1))
                );
              };
              const y = a === b ? u.y - 14 : anchor(a, b),
                w = a === b ? v.y + 14 : anchor(b, a);
              const lane =
                height / 2 +
                ((y + w) / 2 < height / 2 ? -1 : 1) *
                  Math.max(54, Math.abs((y + w - height) / 2));
              const bypass = !same && a !== hub && b !== hub;
              const via = bypass
                ? `C${x + sign * 70} ${y},${420 - sign * 170} ${lane},${420 - sign * 90} ${lane} H${420 + sign * 90} C${420 + sign * 170} ${lane},${z - sign * 70} ${w},${z} ${w}`
                : "";
              const bend = same ? sign * 34 : sign * 65;
              const ink = peer
                ? forward && reverse
                  ? "#83bcff"
                  : (forward ? a : b) === peer
                    ? "#ffc47d"
                    : "#58e5c3"
                : "#61cbe9";
              const id = a + "/" + b;
              const path = bypass
                ? `M${x} ${y} ${via}`
                : `M${x} ${y} C${x + bend} ${y},${z + (same ? bend : -bend)} ${w},${z} ${w}`;
              const lit = hover
                ? hover === a || hover === b
                : !activeEdge || id === edge;
              return (
                <g
                  key={id}
                  className="kt-wire"
                  role="button"
                  tabIndex={0}
                  aria-label={name(a) + " ↔ " + name(b)}
                  aria-pressed={edge === id}
                  onClick={() => openEdge(id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openEdge(id);
                    }
                  }}
                  opacity={
                    !lit ? 0.18 : hover || peer || edge === id ? 1 : 0.68
                  }
                >
                  <title>
                    {name(a)} → {name(b)} {volume(ab)} · {name(b)} → {name(a)}{" "}
                    {volume(ba)}
                  </title>
                  <path
                    d={path}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={13}
                    pointerEvents="stroke"
                  />
                  <path
                    className="kt-ink"
                    d={path}
                    fill="none"
                    stroke={ink}
                    strokeWidth={1 + 4 * Math.sqrt((ab + ba) / max)}
                  />
                  {forward && (
                    <path
                      fill={ink}
                      d={`M${z} ${w} l${(same ? sign : -sign) * 11} -6 v12 Z`}
                    />
                  )}
                  {reverse && (
                    <path fill={ink} d={`M${x} ${y} l${sign * 11} -6 v12 Z`} />
                  )}
                </g>
              );
            })}
          </svg>
          {ids.map((id) => {
            const { x, y } = coords.get(id)!,
              s = stats.get(id)!;
            return (
              <button
                key={id}
                className="kt-node"
                title={name(id)}
                aria-pressed={peer === id}
                onMouseEnter={() => setHover(id)}
                onMouseLeave={() => setHover("")}
                onFocus={() => setHover(id)}
                onBlur={() => setHover("")}
                onClick={() => change(id)}
                style={{
                  left: x / 8.4 + "%",
                  top: y,
                  borderColor: color(id),
                  opacity:
                    hover && hover !== id && !s.neighbors.has(hover) ? 0.5 : 1,
                }}
              >
                <strong>
                  <span style={{ color: color(id) }}>▤ </span>
                  {name(id)}
                </strong>
                <small>
                  <span style={{ color: "#58e5c3" }}>↓ {volume(s.rx)}</span>　
                  <span style={{ color: "#ffc47d" }}>↑ {volume(s.tx)}</span>
                </small>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function FlowExplorer({
  revision,
  data,
  t,
  devices,
  inspect,
}: {
  revision?: number;
  data: FlowWindow;
  t: Translator;
  devices?: Map<string, DiscoveredAsset>;
  inspect?: (id: string) => void;
}) {
  const names = new Map<string, number>();
  devices?.forEach(d => names.set(d.Name, (names.get(d.Name) || 0) + 1));
  const deviceName = (id: string) => {
    const d = devices?.get(id);
    if (!d) return id;
    return names.get(d.Name) === 1 ? d.Name : d.Name + " · " + (d.Site === "primary" ? "Primary" : "DRC");
  };
  const [query, lookup] = React.useState("");
  const [site, change] = React.useState("primary");
  const [sensor, select] = React.useState(0);
  const [peer, focus] = React.useState("");
  const [port, filter] = React.useState("");
  const [side, setSide] = React.useState("any");
  const [route, direction] = React.useState("");
  const [protocol, choose] = React.useState("");
  const [selected, detail] = React.useState("");
  const [page, paginate] = React.useState(0);
  const [limit, more] = React.useState(20);
  const format = new Intl.NumberFormat(t("en-GB", "tr-TR"));
  const date = (ts: number) =>
    new Date(ts * 1000).toLocaleString(t("en-GB", "tr-TR"), {
      timeZone: "Europe/Istanbul",
    });
  const volume = (bytes: number) =>
    bytes < 1024
      ? bytes + " B"
      : (bytes >= 1048576 ? bytes / 1048576 : bytes / 1024).toLocaleString(
          t("en-GB", "tr-TR"),
          { maximumFractionDigits: 2 },
        ) + (bytes >= 1048576 ? " MiB" : " KiB");
  const label = (id: string) => (id[0] === "P" ? "Primary" : "DRC");
  const source = data.rows.filter((r) => r[0] === site);
  const groups = sensors.map(([s, d]) =>
    source.filter((r) => r[1] === s && r[2] === d),
  );
  const reset = () => {
    detail("");
    paginate(0);
    more(20);
  };
  const clear = () => {
    reset();
    focus("");
    lookup("");
    filter("");
    setSide("any");
    direction("");
    choose("");
  };
  const links = new Map<
    string,
    {
      id: string;
      from: string;
      to: string;
      proto: string;
      bytes: number;
      records: number;
      rows: FlowRow[];
      sources: Map<number, number>;
      targets: Map<number, number>;
    }
  >();
  let bytes = 0,
    records = 0;
  for (const r of groups[sensor]) {
    const [, , , from, to, proto, sp, dp, size, count] = r;
    if (
      (query &&
        ![from, to].some((id) =>
          deviceName(id).toLowerCase().includes(query.toLowerCase().trim()),
        )) ||
      (peer && from !== peer && to !== peer) ||
      (route && route !== from[0] + to[0]) ||
      (protocol && proto !== protocol) ||
      (port &&
        !(
          (side !== "dst" && sp === Number(port)) ||
          (side !== "src" && dp === Number(port))
        ))
    )
      continue;
    const id = [from, to, proto].join("/");
    const entry = links.get(id) || {
      id,
      from,
      to,
      proto,
      bytes: 0,
      records: 0,
      rows: [] as FlowRow[],
      sources: new Map<number, number>(),
      targets: new Map<number, number>(),
    };
    entry.bytes += size;
    entry.records += count;
    entry.rows.push(r);
    entry.sources.set(sp, (entry.sources.get(sp) || 0) + size);
    entry.targets.set(dp, (entry.targets.get(dp) || 0) + size);
    links.set(id, entry);
    bytes += size;
    records += count;
  }
  const sorted = [...links.values()].sort(
    (a, b) => b.bytes - a.bytes || a.id.localeCompare(b.id),
  );
  const active = links.get(selected);
  React.useEffect(() => paginate(0), [data.end]);
  const host = (id: string, ports: Map<number, number>) => {
    const top = Array.from(ports).sort((a, b) => b[1] - a[1])[0];
    return (
      <button
        aria-pressed={peer === id}
        onClick={() => {
          reset();
          focus(peer === id ? "" : id);
        }}
      >
        <strong>{deviceName(id)}</strong>
        <small>
          {label(id)} · {t("Port", "Port")} {top[0]}
          {ports.size > 1 ? " +" + (ports.size - 1) : ""}
        </small>
      </button>
    );
  };
  return (
    <>
      <div className="kf-line">
        <strong>
          {date(data.end - (data.minutes ?? 60)*60)} — {date(data.end)} · TRT
        </strong>
        <small>
          {t("VM mapping", "VM eşleştirmesi")} · {date(data.mapped)}
        </small>
      </div>
      <p>
        {(data.minutes ?? 60)<60 && <strong>{t("High volume. Complete window","Yüksek trafik. Tam sorgu aralığı")} · {data.minutes} {t("min","dk")} · </strong>}
        {devices
          ? t(
              "Matched customer inventory. Observation volumes are separate.",
              "Eşleşen müşteri envanteri. Gözlem hacimleri ayrı gösterilir.",
            )
          : t(
              "One hour of matched VM traffic. Aliases belong to this snapshot. Sensors can overlap. Volumes are kept separate.",
              "İki ucu eşleşen VM trafiği, bir saat. Takma adlar bu kayda özgü. Sensörler aynı trafiği görebildiğinden hacimler ayrı gösterilir.",
            )}
      </p>
      <div className="tools">
        <small>{t("Observation site", "Gözlem lokasyonu")}</small>
        {["primary", "drc"].map((s) => (
          <button
            key={s}
            aria-pressed={site === s}
            onClick={() => {
              clear();
              change(s);
              select(0);
            }}
          >
            {s === "primary" ? "Primary" : "DRC"}
          </button>
        ))}
      </div>
      <div className="kf-grid">
        {sensors.map((s, i) => (
          <button
            key={s[2]}
            aria-pressed={i === sensor}
            onClick={() => {
              clear();
              select(i);
            }}
          >
            <strong>{s[2]}</strong>
            <small>
              {groups[i].length
                ? volume(groups[i].reduce((a, r) => a + r[8], 0))
                : t("No matched records", "Eşleşen kayıt yok")}
            </small>
          </button>
        ))}
      </div>
      <div className="tools">
        <select
          aria-label={t("Direction", "Yön")}
          value={route}
          onChange={(e) => {
            reset();
            direction(e.target.value);
          }}
        >
          <option value="">{t("All directions", "Tüm yönler")}</option>
          {["PP", "PD", "DD", "DP"].map((v) => (
            <option key={v} value={v}>
              {label(v[0])} → {label(v[1])}
            </option>
          ))}
        </select>
        <select
          aria-label={t("Protocol", "Protokol")}
          value={protocol}
          onChange={(e) => {
            reset();
            choose(e.target.value);
          }}
        >
          <option value="">TCP + UDP</option>
          <option>TCP</option>
          <option>UDP</option>
        </select>
        <select
          aria-label={t("Port side", "Port yönü")}
          value={side}
          onChange={(e) => {
            reset();
            setSide(e.target.value);
          }}
        >
          <option value="any">{t("Either port", "İki uçta ara")}</option>
          <option value="src">{t("Source port", "Kaynak port")}</option>
          <option value="dst">{t("Destination port", "Hedef port")}</option>
        </select>
        <input
          type="number"
          min="1"
          max="65535"
          style={{ width: 105 }}
          placeholder="Port"
          aria-label="Port"
          value={port}
          onChange={(e) => {
            reset();
            filter(e.target.value);
          }}
        />
        {devices && (
          <input
            aria-label={t("VM name", "VM adı")}
            placeholder={t("VM name", "VM adı")}
            value={query}
            onChange={(e) => {
              reset();
              lookup(e.target.value);
            }}
          />
        )}
        {peer && devices?.has(peer) && inspect && (
          <button onClick={() => inspect(devices.get(peer)!.ID)}>
            {t("Open device", "Cihazı aç")}
          </button>
        )}
        {peer && (
          <button
            onClick={() => {
              reset();
              focus("");
            }}
          >
            {deviceName(peer)} ×
          </button>
        )}
        <button onClick={clear}>
          {t("Clear filters", "Filtreleri temizle")}
        </button>
      </div>
      {sorted.length > 0 && (
        <TrafficTopology
          key={site + sensor + peer}
          end={data.end}
          revision={revision}
          links={sorted}
          peer={peer}
          pick={(id) => {
            reset();
            focus(id);
          }}
          name={deviceName}
          volume={volume}
          t={t}
        />
      )}
      <div className="totals">
        {[
          [
            t("Directed pairs by protocol", "Protokol bazında yönlü çift"),
            sorted.length,
          ],
          [t("Flow records", "Akış kaydı"), format.format(records)],
          [t("Filtered volume", "Filtreli hacim"), volume(bytes)],
          [t("Bytes", "Bayt"), format.format(bytes)],
        ].map(([k, v]) => (
          <article key={k}>
            <small>{k}</small>
            <b>{v}</b>
          </article>
        ))}
      </div>
      <div className="kf-map">
        <div className="kf-line">
          <strong>{sensors[sensor][2]}</strong>
          <small>
            {t(
              "Each endpoint shows its busiest port by bytes. Select a VM to filter or a link for exact port pairs.",
              "Uçlarda bayt hacmi en yüksek port görünür. Filtrelemek için VM’yi, gerçek port çiftleri için bağlantıyı seçin.",
            )}
          </small>
        </div>
        {active && (
          <div style={{ padding: 14 }}>
            <div className="kf-line">
              <strong>
                {deviceName(active.from)} → {deviceName(active.to)} ·{" "}
                {active.proto} · {volume(active.bytes)}
              </strong>
              <button onClick={() => detail("")}>{t("Close", "Kapat")}</button>
            </div>
            <div className="wrap">
              <table>
                <thead>
                  <tr>
                    {[
                      t("Source port", "Kaynak port"),
                      t("Destination port", "Hedef port"),
                      t("Bytes", "Bayt"),
                      t("Records", "Kayıt"),
                      t("Last seen · TRT", "Son görülme · TRT"),
                    ].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {active.rows.slice(page * 8, page * 8 + 8).map((r, i) => (
                    <tr key={i}>
                      <td>{r[6]}</td>
                      <td>{r[7]}</td>
                      <td>{format.format(r[8])}</td>
                      <td>{format.format(r[9])}</td>
                      <td>{date(r[10])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="tools">
              <button disabled={!page} onClick={() => paginate(page - 1)}>
                ←
              </button>
              {page + 1} / {Math.ceil(active.rows.length / 8)}
              <button
                disabled={(page + 1) * 8 >= active.rows.length}
                onClick={() => paginate(page + 1)}
              >
                →
              </button>
            </div>
          </div>
        )}
        <div className="kf-canvas">
          {!sorted.length && (
            <p>{t("No matching records", "Eşleşen kayıt yok")}</p>
          )}
          {sorted.slice(0, limit).map((v) => (
            <div key={v.id} className="kf-link">
              {host(v.from, v.sources)}
              <span>
                <button
                  aria-label={
                    devices
                      ? [deviceName(v.from), deviceName(v.to), v.proto].join(
                          " → ",
                        )
                      : v.id
                  }
                  aria-pressed={active === v}
                  onClick={() => {
                    paginate(0);
                    detail(v.id === selected ? "" : v.id);
                  }}
                >
                  {v.proto} · {volume(v.bytes)}
                </button>
                <small>
                  {format.format(v.records)} {t("records", "kayıt")}
                </small>
              </span>
              {host(v.to, v.targets)}
            </div>
          ))}
          {limit < sorted.length && (
            <button onClick={() => more(limit + 20)}>
              {t("Show more", "Daha fazla göster")}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
function FleetTraffic({
  data,
  visible,
  open,
  t,
}: {
  data: DeviceView;
  visible: DeviceRecord[];
  open: (id: string) => void;
  t: Translator;
}) {
  const [port, filter] = React.useState("");
  const hosts = new Map(data.Devices.map((d) => [d.Name, d]));
  const matches = new Set(visible.map((d) => d.Name));
  const links = Array.isArray(data.SampleFlows)
    ? data.SampleFlows.filter(
        (f) =>
          f &&
          f.Org === data.Org &&
          hosts.has(f.From) &&
          hosts.has(f.To) &&
          (matches.has(f.From) || matches.has(f.To)) &&
          ["TCP", "UDP"].includes(f.Protocol) &&
          Number.isInteger(f.Port) &&
          f.Port > 0 &&
          f.Port <= 65535 &&
          Number.isSafeInteger(f.Bytes) &&
          f.Bytes >= 0 &&
          String(f.Port).includes(port.trim()),
      )
    : [];
  function node(id: string) {
    const d = hosts.get(id)!;
    return (
      <button onClick={() => open(id)}>
        <strong>{id}</strong>
        <small>{[d.Site, d.Address].filter(Boolean).join(" · ")}</small>
      </button>
    );
  }
  return (
    <div className="kf-map">
      <div className="kf-line">
        <div>
          <strong>
            {t("Sample traffic · last hour", "Örnek trafik · son saat")} ·{" "}
            {links.length}
          </strong>
          <small>
            {t(
              "At least one endpoint matches the filters. Arrows point to the destination port.",
              "Filtreyle eşleşen en az bir uç var. Oklar hedef portu gösterir.",
            )}
          </small>
        </div>
        <input
          aria-label={t("Destination port", "Hedef port")}
          placeholder={t("Destination port", "Hedef port")}
          value={port}
          onChange={(e) => filter(e.target.value)}
        />
      </div>
      <div className="kf-canvas">
        {links.length ? (
          links.map((f, i) => (
            <div className="kf-link" key={i}>
              {node(f.From)}
              <span>
                {f.Protocol} · {f.Port}
                <small>
                  {(f.Bytes / 1048576).toLocaleString(t("en-GB", "tr-TR"), {
                    maximumFractionDigits: 2,
                  })}{" "}
                  MiB
                </small>
              </span>
              {node(f.To)}
            </div>
          ))
        ) : (
          <p>{t("No matching records", "Eşleşen kayıt yok")}</p>
        )}
      </div>
    </div>
  );
}
function DeviceInventory({
  mapStart = false,
  org,
  t,
  customer,
}: {
  org: number;
  t: Translator;
  customer: string;
  mapStart?: boolean;
}) {
  const [mode, display] = React.useState(mapStart ? "map" : "cards");
  const [search, lookup] = React.useState("");
  const [location, locate] = React.useState("");
  const [alertOnly, toggle] = React.useState(false);
  const [selection, analyze] = React.useState("");
  const keyFor = (c: DeviceCase) => c.Alert + "/" + c.Created + "/" + c.State;
  const [snapshot, setSnapshot] = React.useState<DeviceView>();
  const [error, failed] = React.useState(false);
  const [selected, select] = React.useState("");
  const [query, filter] = React.useState("");
  const [revision, reload] = React.useState(0);
  React.useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const v = await getBackendSrv().get<DeviceView>(
          base + "msp/devices/" + org,
        );
        if (
          v.Org !== org ||
          !Number.isSafeInteger(v.At) ||
          Math.abs(Date.now() / 1000 - v.At) > 90 ||
          !v.InventoryOK ||
          !Array.isArray(v.Devices)
        )
          throw Error();
        if (active) {
          setSnapshot(v);
          failed(false);
        }
      } catch {
        if (active) {
          setSnapshot(undefined);
          failed(true);
        }
      }
      if (active) timer = setTimeout(read, 30000);
    }
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [org, revision]);
  const data = snapshot?.Org === org ? snapshot : undefined;
  const rows = data?.Devices || [];
  const device = rows.find((d) => d.Name === selected);
  const stamp = (n: number) =>
    new Date(n * 1000).toLocaleString(t("en-GB", "tr-TR"));
  const events = eventLabels(t);
  const logs: Labels = {
    security_excluded: events.channels,
    service_stopped: events.alloy,
    route_stale: events.monitor,
    interval_changed: events.drift,
    collector_ready: t("Collector ready", "Toplayıcı hazır"),
    sample_ok: t("Sample received", "Ölçüm alındı"),
    space_warning: t("Disk space warning", "Disk alanı uyarısı"),
    channel_recovered: t(
      "Event channel recovered",
      "Olay kanalı yeniden çalışıyor",
    ),
    backup_ok: t("Backup completed", "Yedekleme tamamlandı"),
  };
  const alarms: Labels = {
    VolumeSpaceLow: t("Disk space low", "Disk alanı düşük"),
    WindowsSecuritySilent: t("Security log silent", "Security logu kesildi"),
    AlloyHeartbeatLost: t("Alloy heartbeat lost", "Alloy sinyali kesildi"),
    MonitorUnavailable: t("Monitor unavailable", "İzleyici erişilemiyor"),
    PollingIntervalDrift: t("Interval drift", "Ölçüm aralığı değişti"),
  };
  const states: Labels = {
    healthy: t("Health verified", "Sağlık doğrulandı"),
    recovered: t("Resolved", "Çözüldü"),
    pending: t("Awaiting approval", "Onay bekliyor"),
    approved: t("Approved", "Onaylandı"),
    expired: t("Plan expired", "Plan süresi doldu"),
    queued: t("Queued", "Kuyrukta"),
    running: t("Running", "Çalışıyor"),
    failed: t("Failed", "Başarısız"),
    blocked: t("Blocked", "Engellendi"),
    restored: t("Rolled back", "Geri alındı"),
    rejected: t("Rejected", "Reddedildi"),
  };
  const unknown = t("Data unavailable", "Veri alınamadı");
  const siteOf = (d: DeviceRecord) =>
    d.Site?.toLowerCase() === "primary"
      ? "Primary"
      : d.Site?.toLowerCase() === "drc"
        ? "DRC"
        : d.Site || "";
  const filtered = rows.filter(
    (d) =>
      (!location || location === siteOf(d)) &&
      (!alertOnly || (data?.CasesOK && !!d.Cases.Open?.length)) &&
      [d.Name, d.Address, d.OS, d.Service, siteOf(d)]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const tone = (d: DeviceRecord) =>
    !data?.CasesOK
      ? "unknown"
      : d.Cases.Open?.some((c) => c.Critical)
        ? "critical"
        : d.Cases.Open?.length
          ? "attention"
          : "healthy";
  const status = (d: DeviceRecord) =>
    !data?.CasesOK
      ? unknown
      : d.Cases.Open?.length
        ? d.Cases.Open.length + t(" active alerts", " aktif alarm")
        : t("No active alerts", "Aktif alarm yok");
  const openDevice = (id: string) => {
    select(id);
    filter("");
    analyze("");
  };
  function cases(items: DeviceCase[] | null, open: boolean, host: string) {
    if (!data?.CasesOK) return <span className="medium">{unknown}</span>;
    if (!items?.length)
      return (
        <small>
          {open
            ? t("No active alerts", "Aktif alarm yok")
            : t("No closed cases", "Kapanmış vaka yok")}
        </small>
      );
    return items.map((c, i) => (
      <div key={i} style={{ margin: "6px 0" }}>
        {open ? (
          <button
            className={c.Critical ? "high" : "medium"}
            style={{ color: c.Critical ? "#ff9999" : "#ffd080" }}
            aria-expanded={!!device && selection === keyFor(c)}
            onClick={() => {
              if (!device) {
                select(host);
                filter("");
              }
              analyze(device && selection === keyFor(c) ? "" : keyFor(c));
            }}
          >
            {alarms[c.Alert] || c.Alert} · {t("AI analysis", "AI analizi")}
          </button>
        ) : (
          <strong className="low">{alarms[c.Alert] || c.Alert}</strong>
        )}{" "}
        · {states[c.State] || c.State}
        <small>
          {c.Alert} · {stamp(c.Created)}
          {device && c.Decision > 0
            ? " · " + t("Decision", "Karar") + " " + stamp(c.Decision)
            : ""}
        </small>
        {device && open && selection === keyFor(c) && (
          <AlarmAnalysis key={selection} org={org} alarm={c} t={t} />
        )}
      </div>
    ));
  }
  return (
    <article style={{ marginTop: 12 }}>
      <div className="line">
        <h3>
          {t("Device inventory", "Cihaz envanteri")} ·{" "}
          {data ? rows.length : "—"}
        </h3>
        <button onClick={() => reload(revision + 1)}>
          {t("Refresh inventory", "Envanteri yenile")}
        </button>
      </div>
      {error ? (
        <p role="alert">
          {t(
            "Inventory unavailable. Check access and the metrics service.",
            "Envanter alınamadı. Erişimi ve metrik servisini kontrol edin.",
          )}
        </p>
      ) : !data ? (
        <small>{t("Loading devices…", "Cihazlar yükleniyor…")}</small>
      ) : !device ? (
        <>
          <div className="tools">
            <input
              aria-label={t("Find device", "Cihaz ara")}
              value={search}
              onChange={(e) => lookup(e.target.value)}
              placeholder={t("Name, IP, service…", "Ad, IP, servis…")}
            />
            <select
              aria-label={t("Device site", "Cihaz lokasyonu")}
              value={location}
              onChange={(e) => locate(e.target.value)}
            >
              <option value="">{t("All sites", "Tüm lokasyonlar")}</option>
              {Array.from(new Set(rows.map(siteOf).filter(Boolean))).map(
                (v) => (
                  <option key={v}>{v}</option>
                ),
              )}
            </select>
            <button
              aria-pressed={alertOnly}
              disabled={!data.CasesOK && !alertOnly}
              onClick={() => toggle(!alertOnly)}
            >
              {t("With alerts", "Alarmı olanlar")}
            </button>
            <small>
              {filtered.length} / {rows.length}
            </small>
          </div>
          <div className="tools">
            {[
              ["cards", t("Cards", "Kartlar")],
              ["table", t("Table", "Tablo")],
              ["map", t("Connection map", "Bağlantı haritası")],
              ...(Array.isArray(data.SampleFlows)
                ? [["traffic", t("Sample traffic", "Örnek trafik")]]
                : []),
            ].map(([id, name]) => (
              <button
                key={id}
                aria-pressed={mode === id}
                onClick={() => display(id)}
              >
                {name}
              </button>
            ))}
          </div>
          {!filtered.length ? (
            <p>
              {rows.length
                ? t("No matching devices", "Eşleşen cihaz yok")
                : t(
                    "No devices in the last 24 hours",
                    "Son 24 saatte cihaz kaydı yok",
                  )}
            </p>
          ) : mode === "traffic" ? (
            <FleetTraffic
              t={t}
              data={data}
              visible={filtered}
              open={openDevice}
            />
          ) : mode === "map" ? (
            <FleetMap
              t={t}
              open={openDevice}
              nodes={filtered.map((d) => ({
                id: d.Name,
                name: d.Name,
                site: siteOf(d) || t("Unassigned", "Atanmamış"),
                address: d.Address || "",
                service: d.Service || "",
                tone: tone(d),
                status: status(d),
              }))}
            />
          ) : mode === "cards" ? (
            <div className="kf-grid">
              {filtered.map((d) => (
                <article key={d.Name}>
                  <div className="kf-line">
                    <div className="kf-name">
                      <FleetIcon />
                      <button onClick={() => openDevice(d.Name)}>
                        {d.Name} →
                      </button>
                    </div>
                    <span className="kf-pill">
                      <i data-tone={tone(d)} />
                      {status(d)}
                    </span>
                  </div>
                  <small>
                    {[siteOf(d), d.Address, d.OS, d.Service]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                  <div className="kf-info">
                    {[
                      ["cpu", "CPU"],
                      ["memory", t("Memory", "Bellek")],
                      ["disk", t("Disk", "Disk")],
                    ].map(([id, label]) => {
                      const points = d.Metrics?.[id] || [],
                        last = points[points.length - 1];
                      return (
                        <div key={id}>
                          <small>{label}</small>
                          <strong>
                            {data.MetricsOK && last ? last.Value + "%" : "—"}
                          </strong>
                          {data.MetricsOK &&
                            last &&
                            data.At - last.At > 900 && (
                              <small className="medium">
                                {t("Stale", "Eski ölçüm")}
                              </small>
                            )}
                        </div>
                      );
                    })}
                  </div>
                  <small>
                    {t("Last log", "Son log")} ·{" "}
                    {data.LogsOK && d.Logs[0] ? stamp(d.Logs[0].At) : "—"}
                  </small>
                  {d.Cases.Open?.length
                    ? cases(d.Cases.Open, true, d.Name)
                    : null}
                </article>
              ))}
            </div>
          ) : (
            <div className="wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t("Device", "Cihaz")}</th>
                    <th>{t("Active alerts", "Aktif alarmlar")}</th>
                    <th>{t("Closed cases", "Kapanmış vakalar")}</th>
                    <th>{t("Last log", "Son log")}</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((d) => (
                    <tr key={d.Name}>
                      <td>
                        <button
                          style={{ color: "#8deacb" }}
                          onClick={() => {
                            analyze("");
                            select(d.Name);
                            filter("");
                          }}
                        >
                          {d.Name} →
                        </button>
                      </td>
                      <td>{cases(d.Cases.Open, true, d.Name)}</td>
                      <td>
                        {data.CasesOK ? d.Cases.History?.length || 0 : "—"}
                      </td>
                      <td>
                        {!data.LogsOK
                          ? unknown
                          : d.Logs.length
                            ? stamp(d.Logs[0].At)
                            : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length && (
                <p>
                  {t(
                    "No devices in the last 24 hours",
                    "Son 24 saatte cihaz kaydı yok",
                  )}
                </p>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="line">
            <button
              onClick={() => {
                analyze("");
                select("");
              }}
            >
              ← {t("Device list", "Cihaz listesi")}
            </button>
            <h3>{device.Name}</h3>
          </div>
          <div className="kf-device">
            <div className="kf-line">
              <div className="kf-name">
                <FleetIcon />
                <strong>
                  {[siteOf(device), device.Address, device.OS, device.Service]
                    .filter(Boolean)
                    .join(" · ") || device.Name}
                </strong>
              </div>
              <span className="kf-pill">
                <i data-tone={tone(device)} />
                {status(device)}
              </span>
            </div>
            <div className="kf-info">
              <div>
                <small>{t("Last log", "Son log")}</small>
                {data.LogsOK && device.Logs[0] ? stamp(device.Logs[0].At) : "—"}
              </div>
              <div>
                <small>{t("Closed cases", "Kapanmış vakalar")}</small>
                {data.CasesOK ? device.Cases.History?.length || 0 : "—"}
              </div>
            </div>
          </div>
          {cases(device.Cases.Open, true, device.Name)}
          <h3>{t("Metrics", "Metrikler")} · VictoriaMetrics</h3>
          {!data.MetricsOK ? (
            <p className="medium">{unknown}</p>
          ) : (
            <div className="flow">
              {[
                ["cpu", "CPU"],
                ["memory", t("Memory", "Bellek")],
                ["disk", t("Disk used", "Disk kullanımı")],
              ].map(([key, label]) => {
                const points = device.Metrics[key] || [],
                  last = points[points.length - 1];
                return (
                  <article key={key}>
                    <small>{label}</small>
                    <b>{last ? last.Value + "%" : "—"}</b>
                    {last && (
                      <>
                        <svg
                          role="img"
                          aria-label={label}
                          width="100%"
                          height="52"
                          viewBox="0 0 220 52"
                          preserveAspectRatio="none"
                        >
                          <path
                            d="M0 1H220M0 26H220M0 51H220"
                            stroke="#30495a"
                          />
                          <polyline
                            fill="none"
                            stroke="#54e0bf"
                            strokeWidth="2.5"
                            points={points
                              .map((p, i) =>
                                [
                                  (i * 220) / Math.max(1, points.length - 1),
                                  51 - p.Value * 0.5,
                                ].join(","),
                              )
                              .join(" ")}
                          />
                        </svg>
                        <small
                          className={data.At - last.At > 900 ? "medium" : ""}
                        >
                          {data.At - last.At > 900
                            ? t("Stale · ", "Eski ölçüm · ")
                            : ""}
                          {stamp(last.At)}
                        </small>
                        <details>
                          <summary style={{ cursor: "pointer" }}>
                            {t("Observations", "Ölçümler")} · {points.length}
                          </summary>
                          {points
                            .slice()
                            .reverse()
                            .map((p) => (
                              <small key={p.At}>
                                {stamp(p.At)} · {p.Value}%
                              </small>
                            ))}
                        </details>
                      </>
                    )}
                  </article>
                );
              })}
            </div>
          )}
          <div
            className="flow"
            style={{
              gridTemplateColumns:
                "repeat(auto-fit,minmax(min(100%,310px),1fr))",
            }}
          >
            <article>
              <h3>Loki · {t("Last 24 hours", "Son 24 saat")}</h3>
              {!data.LogsOK ? (
                <p className="medium">{unknown}</p>
              ) : (
                <>
                  <input
                    style={{ width: "100%" }}
                    aria-label={t("Search logs", "Loglarda ara")}
                    placeholder={t("Search logs", "Loglarda ara")}
                    value={query}
                    onChange={(e) => filter(e.target.value)}
                  />
                  {device.Logs.filter((l) =>
                    (l.Code + " " + logs[l.Code])
                      .toLocaleLowerCase()
                      .includes(query.trim().toLocaleLowerCase()),
                  ).map((l, i) => (
                    <p
                      key={i}
                      className={l.Code === "space_warning" ? "medium" : ""}
                    >
                      {logs[l.Code]}
                      <small>
                        {stamp(l.At)} · {l.Code}
                      </small>
                    </p>
                  ))}
                  {!device.Logs.some((l) =>
                    (l.Code + " " + logs[l.Code])
                      .toLocaleLowerCase()
                      .includes(query.trim().toLocaleLowerCase()),
                  ) && <p>{t("No matching entries", "Eşleşen kayıt yok")}</p>}
                </>
              )}
            </article>
            <article>
              <h3>{t("Case history", "Vaka geçmişi")}</h3>
              {cases(device.Cases.History, false, device.Name)}
            </article>
          </div>
          <small>
            {t(
              "Lab samples · Up to 12 observations per metric, 20 approved log events and 20 closed cases.",
              "Laboratuvar örnekleri · Her metrik için en fazla 12 ölçüm, 20 izinli log kaydı ve 20 kapanmış vaka.",
            )}
          </small>
        </>
      )}
      {!device && (
        <details className="kf-setup">
          <summary>
            {t(
              "Server registration, credentials and discovery",
              "Sunucu kaydı, kimlik bilgileri ve keşif",
            )}
          </summary>
          {trialNetwork(org) && (
            <OfflineCustomerRecords
              key={org + "-" + revision}
              org={org}
              t={t}
            />
          )}
          <ServerRegister
            org={org}
            customer={customer}
            t={t}
            devices={data?.Devices}
            revision={revision}
            open={(name) => {
              analyze("");
              select(name);
              filter("");
            }}
          />
        </details>
      )}
    </article>
  );
}

type LabCheck = { At: number; Phase: string; Passed: boolean; Code: string };
function ServiceHistory({ checks, t }: { checks: LabCheck[]; t: Translator }) {
  const phases: Record<string, string> = {
    before: t("Before deployment", "Uygulama öncesi"),
    after: t("After deployment", "Uygulama sonrası"),
    restored: t("Rollback check", "Geri dönüş kontrolü"),
    verify: t("After runner restart", "Çalıştırıcı yeniden başladıktan sonra"),
    baseline: t("Recovery recheck", "Geri dönüş sonrası tekrar kontrol"),
  };
  const results: Record<string, string> = {
    sql_base: t(
      "Backup history accessible · no test view",
      "Yedek geçmişine erişildi · test görünümü yok",
    ),
    sql_ok: t(
      "Only FULL 193 h and LOG 25 h flagged",
      "Yalnız FULL 193 ve LOG 25 saat gecikmiş sayıldı",
    ),
    sql_boundary: t(
      "FULL 192 h and LOG 24 h were incorrectly flagged at the threshold. Expected >, observed ≥.",
      "FULL 192 ve LOG 24 saat eşikteyken gecikmiş sayıldı. Beklenen >, gözlenen ≥.",
    ),
    log_base: t("New event on baseline route", "Yeni olay başlangıç rotasında"),
    syslog: t(
      "New event with syslog label",
      "Yeni olay syslog etiketiyle alındı",
    ),
    security: t(
      "Synthetic Security event 4624 found",
      "Örnek Security 4624 olayı bulundu",
    ),
    wrong_route: t(
      "Expected syslog label, received wrong_route",
      "Beklenen etiket syslog, gelen etiket wrong_route",
    ),
    missing: t(
      "Test event absent from Loki during the check",
      "Kontrol süresinde test olayı Loki’de bulunamadı",
    ),
    probe_error: t(
      "Probe could not complete. Check service connectivity.",
      "Ölçüm tamamlanamadı. Servis bağlantısını inceleyin.",
    ),
  };
  const sql = checks.some((c) => c.Code.startsWith("sql_"));
  return (
    <section>
      <h4>
        {t("Service health", "Servis sağlığı")} ·{" "}
        {sql ? "PostgreSQL 17" : "Alloy → Loki"}
      </h4>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", textAlign: "left" }}>
          <thead>
            <tr>
              {[
                t("Stage", "Aşama"),
                t("Time", "Zaman"),
                t("Result", "Sonuç"),
                t("Observation / failure cause", "Ölçüm / hata nedeni"),
              ].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {checks.map((c, i) => (
              <tr key={i}>
                <td>{phases[c.Phase]}</td>
                <td>
                  {new Date(c.At * 1000).toLocaleString(t("en-GB", "tr-TR"))}
                </td>
                <td className={c.Passed ? "low" : "high"}>
                  {c.Passed
                    ? t("Passed", "Başarılı")
                    : t("Failed", "Başarısız")}
                </td>
                <td>{results[c.Code]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
type AlternativeTrial = {
  Repair?: {
    Release?: string;
    Scenario?: string;
    Full: number;
    Log: number;
    Observed: string;
    Actual: string;
    Plan: string;
    Source: string;
  };
  Original: string;
  Solution: string;
  At: number;
  Before: boolean;
  After: boolean;
  Outcome: "passed" | "failed" | "unavailable";
  Review?: LabDecision;
};
type LabDecision = {
  Alternative?: AlternativeTrial;
  Checks?: LabCheck[];
  Org: number;
  Asset: string;
  Revision: string;
  State: string;
  Decision: string;
  Reason: string;
  CanDecide: boolean;
};
function decisionLabel(state: string, t: Translator) {
  const labels: Record<string, string> = {
    review_approved: t(
      "Alternative approved · not executed",
      "Alternatif onaylandı · uygulama yapılmadı",
    ),
    pending: t("Awaiting review", "Onay bekliyor"),
    queued: t("Approved · queued", "Onaylandı · sırada"),
    running: t("Applying in the lab", "Laboratuvarda uygulanıyor"),
    healthy: t(
      "Applied · health check passed",
      "Uygulandı · sağlık kontrolü başarılı",
    ),
    rolled_back: t(
      "Rolled back · recovery verified",
      "Geri alındı · toparlanma doğrulandı",
    ),
    rollback_failed: t(
      "Rollback failed · inspect target",
      "Geri dönüş başarısız · hedefi inceleyin",
    ),
    invalidated: t(
      "Expired · simulate again",
      "Geçersiz · yeniden simüle edin",
    ),
    precheck_failed: t("Baseline changed", "Başlangıç ayarı değişti"),
    rejected: t("Rejected · no change", "Reddedildi · değişiklik yok"),
  };
  return labels[state] ?? t("Unavailable", "Durum alınamadı");
}
function AlternativeComparison({
  trial,
  t,
}: {
  trial: AlternativeTrial;
  t: Translator;
}) {
  const fix = trial.Repair;
  if (fix)
    return (
      <section>
        <h4>
          {t(
            "SQL root cause and proposed fix",
            "SQL kök nedeni ve çözüm önerisi",
          )}
        </h4>
        <p>
          {releaseLabel(trial.Original, t)} · {releaseLabel(trial.Solution, t)}
        </p>
        <p>
          {t(
            "Both versions flagged backups exactly at the limit. Both rollbacks were verified.",
            "İki sürüm de eşik değerindeki yedeklere alarm verdi. İki geri dönüş de doğrulandı.",
          )}
        </p>
        <p>
          {t(
            "Trigger only above the limit",
            "Yalnızca eşik aşılınca alarm ver",
          )}{" "}
          · FULL &gt; {fix.Full} {t("h", "saat")} · LOG &gt; {fix.Log}{" "}
          {t("h", "saat")}
        </p>
        <p>
          {t(
            "PostgreSQL read-only simulation · 6/6 passed",
            "PostgreSQL salt okunur simülasyon · 6/6 başarılı",
          )}{" "}
          ·{" "}
          <code>
            {fix.Observed} → {fix.Actual}
          </code>
        </p>
        <p>
          {fix.Source === "local"
            ? t("Local AI", "Yerel AI")
            : t("Rule analysis", "Kural analizi")}{" "}
          · {fix.Plan.slice(0, 12)} ·{" "}
          {fix.Release ? (
            <strong>
              {releaseLabel(fix.Release, t)} ·{" "}
              {fix.Scenario === "recovery"
                ? t("Lab rollback drill", "Laboratuvar geri dönüş provası")
                : t("Lab deployment", "Laboratuvar uygulaması")}{" "}
              ·{" "}
              {t(
                "Approval authorizes one lab run.",
                "Onay tek laboratuvar çalıştırmasına izin verir.",
              )}
            </strong>
          ) : (
            t(
              "Approval only records the decision.",
              "Onay yalnızca kararı kaydeder.",
            )
          )}
        </p>
        {trial.Review && (
          <LabReview
            key={trial.Review.Revision}
            lab={trial.Review}
            t={t}
            review
          />
        )}
      </section>
    );
  return (
    <section>
      <h4>
        {t(
          "Automatic alternative simulation",
          "Otomatik alternatif simülasyonu",
        )}
      </h4>
      <p>{new Date(trial.At * 1000).toLocaleString(t("en-GB", "tr-TR"))}</p>
      <div style={{ overflowX: "auto" }}>
        <table style={{ textAlign: "left", width: "100%" }}>
          <thead>
            <tr>
              <th>{t("Method", "Yöntem")}</th>
              <th>{t("Target", "Hedef")}</th>
              <th>{t("Health check", "Sağlık kontrolü")}</th>
              <th>{t("Result", "Sonuç")}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{releaseLabel(trial.Original, t)}</td>
              <td>{t("Lab services", "Laboratuvar servisleri")}</td>
              <td>{t("Failed", "Başarısız")}</td>
              <td>{t("Rollback verified", "Geri dönüş doğrulandı")}</td>
            </tr>
            {trial.Solution && (
              <tr>
                <td>{releaseLabel(trial.Solution, t)}</td>
                <td>{t("Isolated copy", "Yalıtılmış kopya")}</td>
                <td>
                  {trial.Before && trial.After
                    ? t("Before and after passed", "Ön ve son kontrol başarılı")
                    : t("Not verified", "Doğrulanamadı")}
                </td>
                <td>
                  {trial.Outcome === "passed"
                    ? t("Simulation passed", "Simülasyon başarılı")
                    : t("Simulation failed", "Simülasyon başarısız")}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {trial.Outcome === "unavailable" ? (
        <p>
          {t(
            "No eligible alternative. Manual review required.",
            "Uygun alternatif yok. Manuel inceleme gerekiyor.",
          )}
        </p>
      ) : (
        <p>
          {t(
            "Synthetic inputs only. The original service fault may recur. Approval records a decision only.",
            "Simülasyon sentetik girdiler kullandı. İlk servis hatası tekrarlayabilir. Onay yalnızca kararı kaydeder.",
          )}
        </p>
      )}
      {trial.Review && (
        <LabReview
          key={trial.Review.Revision}
          lab={trial.Review}
          t={t}
          review
        />
      )}
    </section>
  );
}
function LabReview({
  lab,
  t,
  review = false,
}: {
  lab: LabDecision;
  t: Translator;
  review?: boolean;
}) {
  const [busy, wait] = React.useState(false);
  const [reason, choose] = React.useState("");
  const [sent, update] = React.useState<LabDecision>();
  const [error, fail] = React.useState(false);
  const state = lab.State === "pending" && sent ? sent : lab;
  const reasons: Record<string, string> = {
    scope: t("Out of scope", "Kapsam dışı"),
    risk: t("Risk too high", "Risk yüksek"),
    evidence: t("Insufficient evidence", "Kanıt yetersiz"),
  };
  async function decide(action: "approve" | "reject") {
    if (busy || !state.CanDecide || (action === "reject" && !reason)) return;
    wait(true);
    fail(false);
    try {
      const result = (await getBackendSrv().post(
        base + "msp/servers/" + lab.Org + "/decision",
        {
          Action: action,
          Asset: lab.Asset,
          Revision: lab.Revision,
          Reason: action === "reject" ? reason : "",
        },
      )) as LabDecision;
      if (result.Revision !== lab.Revision || result.Asset !== lab.Asset)
        throw Error();
      update(result);
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  return (
    <section>
      <p role="status">
        <strong>
          {t("Linux lab", "Linux laboratuvarı")} ·{" "}
          {decisionLabel(state.State, t)}
        </strong>
      </p>
      {state.Reason && <p>{reasons[state.Reason]}</p>}
      {!!state.Checks?.length && <ServiceHistory checks={state.Checks} t={t} />}
      {state.Alternative && !review && (
        <AlternativeComparison trial={state.Alternative} t={t} />
      )}
      {state.CanDecide && (
        <div className="tools">
          <button
            disabled={busy || !!reason}
            onClick={() => void decide("approve")}
          >
            {review
              ? t("Approve alternative", "Alternatifi onayla")
              : t(
                  "Approve and apply in Linux lab",
                  "Onayla ve Linux laboratuvarında uygula",
                )}
          </button>
          <select
            aria-label={t("Rejection reason", "Ret gerekçesi")}
            disabled={busy}
            value={reason}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">
              {t("Choose rejection reason", "Ret gerekçesi seç")}
            </option>
            {Object.entries(reasons).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <button
            disabled={busy || !reason}
            onClick={() => void decide("reject")}
          >
            {review
              ? t("Reject alternative", "Alternatifi reddet")
              : t("Reject plan", "Planı reddet")}
          </button>
        </div>
      )}
      {error && (
        <p role="alert">
          {t(
            "Refresh to confirm the decision and check access.",
            "Kararı ve yetkiyi doğrulamak için yenileyin.",
          )}
        </p>
      )}
    </section>
  );
}

type CoveragePlan = {
  Solution?: string;
  Automatic?: boolean;
  Lab?: LabDecision;
  Controls: string[];
  At: number;
  Status: "simulated" | "review" | "unsupported" | "batch_failed";
};
function coverageStatus(status: CoveragePlan["Status"], t: Translator) {
  return {
    simulated: t("Change predicted", "Değişiklik öngörüldü"),
    review: t("Review required", "İnceleme gerekli"),
    unsupported: t("No template", "Şablon yok"),
    batch_failed: t("Simulation failed", "Simülasyon başarısız"),
  }[status];
}
function CoverageResult({ plan, t }: { plan: CoveragePlan; t: Translator }) {
  const steps: Record<string, string[]> = {
    Security: [
      t(
        "Include the Windows Security channel in Alloy forwarding to Loki.",
        "Alloy yapılandırmasında Windows Security kanalını Loki’ye iletime ekle.",
      ),
      t(
        "Compare the latest local event with its Loki timestamp.",
        "Son yerel olayı Loki’deki zaman damgasıyla karşılaştır.",
      ),
      t(
        "Restore the previous Alloy channel list.",
        "Önceki Alloy kanal listesini geri yükle.",
      ),
    ],
    sql_backup: [
      t(
        "Monitor FULL and LOG backup ages with SQL Exporter. Use 8 days and 24 hours for in-scope databases.",
        "SQL Exporter ile kapsamdaki veritabanlarında FULL için 8 gün, LOG için 24 saat eşiğiyle yedek yaşını izle.",
      ),
      t(
        "Compare the metrics with backup history and verify exclusions.",
        "Metrikleri yedek geçmişiyle karşılaştır ve istisnaları doğrula.",
      ),
      t(
        "Restore the previous exporter configuration.",
        "Önceki exporter ayarlarını geri yükle.",
      ),
    ],
    syslog: [
      t(
        "Add the device to the syslog source list and monitor its latest event in Loki.",
        "Cihazı syslog kaynaklarına ekle ve Loki’de son olay zamanını izle.",
      ),
      t(
        "Verify the site and device labels on the latest event.",
        "Son olayın lokasyon ve cihaz etiketlerini doğrula.",
      ),
      t(
        "Restore the previous source list.",
        "Önceki kaynak listesini geri yükle.",
      ),
    ],
  };
  return (
    <article>
      <strong>Ansible · {coverageStatus(plan.Status, t)}</strong>
      {plan.Solution && (
        <p>
          {plan.Automatic
            ? t("Automatic selection", "Otomatik seçim")
            : t(
                "Default for manual review",
                "Manuel inceleme için varsayılan",
              )}{" "}
          · {releaseLabel(plan.Solution, t)}
        </p>
      )}
      <p>
        {plan.Lab
          ? t(
              "Synthetic lab targets only · No live access",
              "Yalnız sentetik laboratuvar hedefleri · Canlı erişim yok",
            )
          : t(
              "Simulation only · No device changed",
              "Yalnızca simülasyon · Cihazlarda değişiklik yapılmadı",
            )}{" "}
        · {new Date(plan.At * 1000).toLocaleString(t("en-GB", "tr-TR"))}
      </p>
      {plan.Status === "review" && (
        <p>
          {t(
            "Resolve identity or profile selection before simulating.",
            "Simülasyondan önce cihaz kimliğini ve profil seçimini doğrulayın.",
          )}
        </p>
      )}
      {plan.Status === "batch_failed" && (
        <p>
          {t(
            "Check the lab runner and repeat the batch.",
            "Laboratuvar çalıştırıcısını kontrol edip grubu tekrar deneyin.",
          )}
        </p>
      )}
      {plan.Status === "simulated" && (
        <p>
          {t(
            "Check mode predicted a configuration change and no difference against the target copy.",
            "Kontrol modu yapılandırma değişikliği öngördü. Hedef kopyada fark çıkmadı.",
          )}
        </p>
      )}
      {plan.Lab && <LabReview key={plan.Lab.Revision} lab={plan.Lab} t={t} />}
      {plan.Controls.map((c) => (
        <section key={c}>
          <b>{c}</b>
          {steps[c] && (
            <ol>
              {steps[c].map((line, i) => (
                <li key={i}>
                  {
                    [
                      t("Plan", "Plan"),
                      t("Verification", "Doğrulama"),
                      t("Rollback", "Geri dönüş"),
                    ][i]
                  }{" "}
                  · {line}
                </li>
              ))}
            </ol>
          )}
        </section>
      ))}
    </article>
  );
}

type AssetEvidence = {
  Plan?: CoveragePlan;
  At: number;
  IP: string;
  Services: string[];
  Profiles: Record<string, string> | null;
  Checks: Record<string, string> | null;
  Stale: boolean;
};
function AssetCoverage({ e, t }: { e?: AssetEvidence; t: Translator }) {
  if (!e) return <p>{t("No monitoring evidence", "İzleme kanıtı yok")}</p>;
  const checks = Object.entries(e.Checks ?? {});
  const labels: Record<string, string> = {
    metrics: t("Metrics", "Metrikler"),
    alerts: t("Alert rules", "Alarm kuralları"),
    winrm: "WinRM",
    iis_metrics: "IIS",
    http_probe: "HTTP",
    sql_metrics: "SQL",
    sql_backup: t("SQL backup", "SQL yedekleme"),
    node_exporter: "Node Exporter",
    syslog: "Syslog",
    snmp_metrics: "SNMP",
    flows: "NetFlow",
  };
  const profiles: Record<string, string> = {
    review: t("Review identity", "Kimliği incele"),
    missing: t("No suitable profile", "Uygun profil yok"),
    ambiguous: t("Multiple candidates", "Birden fazla aday"),
  };
  return (
    <section>
      <p>
        {t("Services", "Servisler")} ·{" "}
        {kvServices(e.Services,t)} ·{" "}
        {new Date(e.At * 1000).toLocaleString(t("en-GB", "tr-TR"))}
      </p>
      {e.Stale ? (
        <p className="high">
          {t(
            "Evidence is stale. Refresh the source.",
            "Veri eskidi. Kaynağı yenileyin.",
          )}
        </p>
      ) : (
        <>
          {e.Plan && <CoverageResult plan={e.Plan} t={t} />}
          <strong>
            {t(
              "Suggested profiles · unverified",
              "Önerilen profiller · doğrulanmadı",
            )}
          </strong>
          {Object.entries(e.Profiles ?? {}).map(([kind, choice]) => (
            <p key={kind}>
              {kvService(kind,t)} ·{" "}
              {choice.startsWith("candidate:")
                ? choice.slice(10)
                : profiles[choice]}
            </p>
          ))}
          {[
            ["missing", t("Missing controls", "Eksik kontroller")],
            ["failed", t("Failed controls", "Başarısız kontroller")],
            ["unknown", t("No evidence", "Kanıt yok")],
            ["ok", t("Passing", "Başarılı")],
          ].map(([status, label]) => {
            const names = checks
              .filter(([, s]) => s === status)
              .map(([k]) => labels[k] ?? kvText(k,t));
            return names.length ? (
              <p
                key={status}
                className={
                  status === "ok" ? "low" : status === "failed" ? "high" : ""
                }
              >
                {label} · {names.join(", ")}
              </p>
            ) : null;
          })}
        </>
      )}
    </section>
  );
}

type Intervention = {
  Solution?: string;
  Archived?: boolean;
  Run: string;
  At: number;
  State: string;
  Control: string;
  Checks: LabCheck[];
};
function RunComparison({ runs, t }: { runs: Intervention[]; t: Translator }) {
  const [first, setFirst] = React.useState("");
  const [second, setSecond] = React.useState("");
  const archived = runs.filter((r) => r.Archived);
  const active = runs.filter((r) => !r.Archived);
  const compare = archived.length > 0 && active.length > 0;
  const right = runs.find((r) => r.Run === second) ?? runs[0];
  const left =
    runs.find((r) => r.Run === first && r !== right) ??
    (compare ? archived[0] : runs.find((r) => r !== right));
  const label = (r: Intervention) =>
    (r.Archived ? t("Archive", "Arşiv") : t("Active", "Aktif")) +
    " · " +
    new Date(r.At * 1000).toLocaleString(t("en-GB", "tr-TR")) +
    " · " +
    r.Run.slice(0, 6) +
    " · " +
    (r.Solution
      ? "v" + r.Solution.split("@")[0]
      : t("Unversioned", "Sürümsüz"));
  const outcome =
    left?.Control !== right.Control
      ? t("Different monitoring controls", "Farklı izleme kontrolleri")
      : left?.State === right.State
        ? t("Same outcome", "Sonuç değişmedi")
        : left?.State === "rolled_back" && right.State === "healthy"
          ? t(
              "Rollback → successful deployment",
              "Geri dönüş → başarılı uygulama",
            )
          : left?.State === "healthy" && right.State === "rolled_back"
            ? t(
                "Successful deployment → rollback",
                "Başarılı uygulama → geri dönüş",
              )
            : t("Outcome changed", "Sonuç değişti");
  return (
    <section>
      <h4>
        {t("Intervention history", "Müdahale geçmişi")} · {runs.length}{" "}
        {t("runs", "çalıştırma")}
      </h4>
      {left && <strong>{outcome}</strong>}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,360px),1fr))",
          gap: 16,
        }}
      >
        {[left, right].map((r, i) => {
          if (!r) return null;
          const title = i
            ? t("Comparison run", "Karşılaştırılan çalıştırma")
            : t("Reference run", "Referans çalıştırma");
          return (
            <article key={i}>
              {left ? (
                <label>
                  {title}{" "}
                  <select
                    style={{ maxWidth: "100%" }}
                    aria-label={title}
                    value={r.Run}
                    onChange={(e) => {
                      const value = e.target.value;
                      if (i) {
                        if (value === left.Run) setFirst(right.Run);
                        setSecond(value);
                      } else {
                        if (value === right.Run) setSecond(left.Run);
                        setFirst(value);
                      }
                    }}
                  >
                    {(compare ? (i ? active : archived) : runs).map((x) => (
                      <option key={x.Run} value={x.Run}>
                        {label(x)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <small>{label(r)}</small>
              )}
              <p>
                {r.Control} · <b>{decisionLabel(r.State, t)}</b>
              </p>
              {r.Checks.length ? (
                <ServiceHistory checks={r.Checks} t={t} />
              ) : (
                <p>{t("No measurement", "Ölçüm yok")}</p>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
function DeviceArchive({
  asset,
  org,
  t,
}: {
  asset: DiscoveredAsset;
  org: number;
  t: Translator;
}) {
  const [start, setStart] = React.useState("");
  const [end, setEnd] = React.useState("");
  const [scope, setScope] = React.useState("all");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState(false);
  const [page, setPage] = React.useState<{
    offset: number;
    more: boolean;
    runs: Intervention[];
  }>();
  const [open, setOpen] = React.useState(false);
  const active = asset.History ?? [];
  const invalid = !!start && !!end && start > end;
  const reset = () => {
    setPage(undefined);
    setError(false);
  };
  async function load(offset: number) {
    if (busy || invalid) return;
    setBusy(true);
    reset();
    setOpen(true);
    try {
      const from = start ? Date.parse(start + "T00:00:00Z") / 1000 : 0;
      const until = end
        ? Date.parse(end + "T00:00:00Z") / 1000 + 86400
        : 25340230080;
      const data = (await getBackendSrv().get(
        base +
          "msp/servers/" +
          org +
          "/archive-" +
          asset.ID +
          "-" +
          from +
          "-" +
          until +
          "-" +
          offset +
          "-" +
          scope,
      )) as {
        Org: number;
        Asset: string;
        Site: string;
        More: boolean;
        Runs: Intervention[];
      };
      if (
        data.Org !== org ||
        data.Asset !== asset.ID ||
        data.Site !== asset.Site ||
        !Array.isArray(data.Runs)
      )
        throw Error();
      setPage({
        offset,
        more: data.More,
        runs: data.Runs.map((r) => ({ ...r, Archived: true })),
      });
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <div className="tools">
        <button
          disabled={busy}
          aria-expanded={open}
          onClick={() => (open ? setOpen(false) : void load(0))}
        >
          {open
            ? t("Back to active runs", "Aktif kayıtlara dön")
            : t("Compare archive", "Arşivle karşılaştır") +
              " (" +
              asset.Archived +
              ")"}
        </button>
      </div>
      {open && (
        <>
          <p>
            {t(
              "Dates apply to archived runs only. Both dates are inclusive (UTC).",
              "Tarih aralığı yalnız arşiv kayıtlarına uygulanır. İki gün de dahildir (UTC).",
            )}
          </p>
          <div className="tools">
            <label>
              {t("From", "Başlangıç")}{" "}
              <input
                type="date"
                aria-label={t("Archive from", "Arşiv başlangıcı")}
                disabled={busy}
                value={start}
                onChange={(e) => {
                  setStart(e.target.value);
                  reset();
                }}
              />
            </label>
            <label>
              {t("Through", "Bitiş")}{" "}
              <input
                type="date"
                aria-label={t("Archive through", "Arşiv bitişi")}
                disabled={busy}
                value={end}
                onChange={(e) => {
                  setEnd(e.target.value);
                  reset();
                }}
              />
            </label>
            <select
              aria-label={t("Archive outcome", "Arşiv sonucu")}
              value={scope}
              disabled={busy}
              onChange={(e) => {
                setScope(e.target.value);
                reset();
              }}
            >
              <option value="all">
                {t("All interventions", "Tüm müdahaleler")}
              </option>
              <option value="rollback">
                {t("Rollbacks only", "Yalnız geri dönüşler")}
              </option>
            </select>
            <button disabled={busy || invalid} onClick={() => void load(0)}>
              {t("Filter archive", "Arşivi filtrele")}
            </button>
          </div>
          {invalid && (
            <p role="alert">
              {t(
                "Start date must not follow end date.",
                "Başlangıç tarihi bitiş tarihinden sonra olamaz.",
              )}
            </p>
          )}
          {error && (
            <p role="alert">{t("Archive unavailable", "Arşive erişilemedi")}</p>
          )}
          {busy && (
            <p role="status">{t("Loading archive", "Arşiv yükleniyor")}</p>
          )}
          {page && (
            <>
              {page.runs.length ? (
                <RunComparison
                  key={page.offset}
                  runs={[...active, ...page.runs]}
                  t={t}
                />
              ) : (
                <p>
                  {t(
                    "No archived runs in this range",
                    "Bu aralıkta arşiv kaydı yok",
                  )}
                </p>
              )}
              {(page.offset > 0 || page.more) && (
                <div className="tools">
                  <button
                    disabled={!page.offset}
                    onClick={() => void load(page.offset - 20)}
                  >
                    {t("Previous", "Önceki")}
                  </button>
                  <button
                    disabled={!page.more}
                    onClick={() => void load(page.offset + 20)}
                  >
                    {t("Next", "Sonraki")}
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
      {!open && !!active.length && <RunComparison runs={active} t={t} />}
    </section>
  );
}
function releaseLabel(id: string, t: Translator) {
  const [version, hash] = id.split("@");
  return (
    "v" +
    version +
    " · " +
    (version === "3.0.0"
      ? t("SQL threshold repair", "SQL eşik düzeltmesi")
      : version === "2.0.0"
        ? t("Staged validation", "Ön doğrulamalı kurulum")
        : t("Direct copy", "Doğrudan kopyalama")) +
    " · " +
    hash?.slice(0, 8)
  );
}
type ServiceAdvice = {
  Selected?: string;
  Unknown?: number;
  Versions?: {
    Solution: string;
    Success: number;
    Rollbacks: number;
    Failed: number;
    Rate: number;
    Score: number;
    Eligible: boolean;
    Assessment?: { Streak: number; Previous: number; Reason: string };
  }[];
  Control: string;
  Active: number;
  Archived: number;
  Success: number;
  Rollbacks: number;
  Failed: number;
  Score: number;
  Held: boolean;
  Reference: string;
  Model: string;
  Step: string;
  Cause: string;
};
function ReleaseTrust({
  v,
  t,
}: {
  v: NonNullable<ServiceAdvice["Versions"]>[number];
  t: Translator;
}) {
  const a = v.Assessment;
  if (!a) return null;
  const reasons: Record<string, string> = {
    candidate: t("Candidate for policy review", "Yetki değerlendirmesine aday"),
    samples: t(
      "More verified runs needed",
      "Doğrulanmış başarı sayısı yetersiz",
    ),
    rollback: t("Last deployment rolled back", "Son uygulama geri alındı"),
    recovery: t(
      "Recovery failed · investigate",
      "Geri dönüş başarısız · inceleme gerekli",
    ),
    held: t("Interventions paused", "Müdahaleler durduruldu"),
    incomplete: t(
      "Missing or conflicting evidence",
      "Eksik veya çelişkili kanıt",
    ),
    streak: t(
      "Three consecutive successes needed",
      "Art arda üç başarı gerekli",
    ),
    score: t("Confidence below 70", "Güven puanı 70’in altında"),
  };
  return (
    <div>
      <strong>
        {reasons[a.Reason] || t("Review required", "İnceleme gerekli")}
      </strong>
      <div>
        {t("Confidence", "Güven")} {a.Previous} → {v.Score}/100 ·{" "}
        {t("Minimum", "Alt sınır")} 70
      </div>
      <div>
        {t("Verified successes", "Doğrulanmış başarı")} {v.Success} (
        {t("minimum 5", "en az 5")}) · {t("Consecutive", "Ardışık")} {a.Streak}{" "}
        ({t("minimum 3", "en az 3")})
      </div>
      <small>
        {t(
          "Lab only · automatic intervention disabled",
          "Yalnız laboratuvar · otomatik müdahale kapalı",
        )}
      </small>
    </div>
  );
}
function CaseAdvice({ items, t }: { items: ServiceAdvice[]; t: Translator }) {
  const actions: Record<string, string> = {
    syslog: t(
      "Verify the syslog route and labels in Loki.",
      "Loki’de syslog rotasını ve etiketleri doğrulayın.",
    ),
    Security: t(
      "Check Security event delivery in Loki.",
      "Security olayının Loki’ye ulaştığını doğrulayın.",
    ),
    sql_backup: t(
      "Check FULL and LOG backup age limits.",
      "FULL ve LOG yedek yaşı sınırlarını kontrol edin.",
    ),
  };
  const lessons: Record<string, string> = {
    wrong_route: t(
      "A previous event arrived under the wrong label. Verify syslog before retrying.",
      "Önceki olay yanlış etiketle geldi. Tekrar denemeden önce syslog etiketini doğrulayın.",
    ),
    sql_boundary: t(
      "A previous run flagged equality. Only flag FULL above 192 h or LOG above 24 h.",
      "Önceki denemede eşitlik alarm üretti. Yalnız FULL 192, LOG 24 saati aşınca uyarı verin.",
    ),
    missing: t(
      "A test event was missing. Verify the delivery path.",
      "Test olayı bulunamadı. İletim yolunu doğrulayın.",
    ),
    probe_error: t(
      "Investigate the failed health check.",
      "Başarısız sağlık kontrolünü inceleyin.",
    ),
  };
  const steps: Record<string, string> = {
    logs: t("Inspect failure logs.", "Hata kayıtlarını inceleyin."),
    compare: t(
      "Compare settings with the last successful run.",
      "Ayarları son başarılı çalıştırmayla karşılaştırın.",
    ),
    target: t(
      "Check service prerequisites.",
      "Servis ön koşullarını doğrulayın.",
    ),
  };
  return (
    <section>
      <h4>
        {t(
          "AI case memory · advisory only",
          "AI vaka hafızası · yalnızca öneri",
        )}
      </h4>
      {items.map((a) => (
        <article key={a.Control}>
          <strong>
            {a.Control} · {t("Evidence score", "Kanıt puanı")} {a.Score}/100
          </strong>
          <p>
            {a.Active} {t("active", "aktif")} · {a.Archived}{" "}
            {t("archived", "arşiv")} · {a.Success} {t("successful", "başarılı")}{" "}
            · {a.Rollbacks} {t("rollbacks", "geri dönüş")} · {a.Failed}{" "}
            {t("failed recoveries", "başarısız geri dönüş")}
          </p>
          {a.Versions?.length ? (
            <section>
              <h4>{t("Next Ansible method", "Sonraki Ansible yöntemi")}</h4>
              <b>
                {a.Selected
                  ? releaseLabel(a.Selected, t)
                  : t(
                      "No automatic selection · manual review",
                      "Otomatik seçim yok · manuel inceleme",
                    )}
              </b>
              <div style={{ overflowX: "auto" }}>
                <table style={{ textAlign: "left", width: "100%" }}>
                  <thead>
                    <tr>
                      {[
                        t("Method", "Yöntem"),
                        t("Success", "Başarı"),
                        t("Rollbacks", "Geri dönüş"),
                        t("Score", "Puan"),
                        t("Status", "Durum"),
                      ].map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {a.Versions.map((v) => (
                      <tr key={v.Solution}>
                        <td>{releaseLabel(v.Solution, t)}</td>
                        <td>
                          {v.Success}/{v.Success + v.Rollbacks} ({v.Rate}%)
                        </td>
                        <td>{v.Rollbacks}</td>
                        <td>{v.Score}</td>
                        <td>
                          {v.Assessment ? (
                            <ReleaseTrust v={v} t={t} />
                          ) : a.Selected === v.Solution ? (
                            t("Selected", "Seçildi")
                          ) : v.Eligible ? (
                            t("Candidate", "Aday")
                          ) : (
                            t("Excluded", "Seçim dışı")
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
          {!!a.Unknown && (
            <small>
              {t(
                "Excluded from version ranking",
                "Sürüm sıralamasına alınmayan kayıt",
              )}{" "}
              · {a.Unknown}
            </small>
          )}
          {a.Held ? (
            <b className="high">
              {t(
                "Recommendation suspended. Operator review required.",
                "Öneri durduruldu. Operatör incelemesi gerekiyor.",
              )}
            </b>
          ) : a.Reference ? (
            <b>
              {t(
                "Review successful run first",
                "Önce başarılı çalıştırmayı inceleyin",
              )}{" "}
              · {a.Reference.slice(0, 6)}
            </b>
          ) : (
            <b>
              {t(
                "No safe reference for retry.",
                "Tekrar denemek için yeterli kanıt yok.",
              )}
            </b>
          )}
          <p>
            {actions[a.Control]} {lessons[a.Cause]}
          </p>
          <small>
            {a.Model && a.Model === a.Step
              ? t("Local model", "Yerel model")
              : t("Evidence rule", "Kanıt kuralı")}{" "}
            · {steps[a.Step]}
          </small>
        </article>
      ))}
    </section>
  );
}
type GateState = {
  Asset: string;
  Build: string;
  Revision: string;
  State: string;
  Scenario: string;
  Expires: number;
  Next: number;
  Editor: boolean;
  Candidate: boolean;
};
function CandidateGate({
  gate,
  org,
  t,
}: {
  gate: GateState;
  org: number;
  t: Translator;
}) {
  const [current, set] = React.useState(gate);
  const [busy, wait] = React.useState(false);
  const [error, fail] = React.useState(false);
  React.useEffect(() => {
    set(gate);
    fail(false);
  }, [gate]);
  const paused = current.State === "paused";
  const active = current.State === "granted";
  const labels: Record<string, string> = {
    idle: t("Awaiting authorization", "Yetki bekliyor"),
    granted: t("Authorized", "Yetkili"),
    revoked: t("Revoked", "Yetki geri çekildi"),
    paused: t("Emergency stop", "Acil durduruldu"),
    spent: t("Authorization used", "Yetki kullanıldı"),
    blocked: t("Revoked after failure", "Hata sonrası yetki geri çekildi"),
    running: t("In progress", "Çalışıyor"),
  };
  const now = Date.now() / 1000;
  async function act(action: string) {
    wait(true);
    fail(false);
    try {
      const res = (await getBackendSrv().post(
        base + "msp/servers/" + org + "/decision",
        {
          Action: "gate-" + action,
          Asset: gate.Asset,
          Revision: current.Revision,
          Reason: "",
        },
      )) as GateState;
      if (res.Asset !== gate.Asset || res.Build !== gate.Build) throw Error();
      set(res);
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  return (
    <section>
      <h4>
        {t("SQL lab authorization", "SQL laboratuvar yetkisi")} ·{" "}
        {releaseLabel(current.Build, t)}
      </h4>
      <p>
        {current.Scenario === "recovery"
          ? t("Rollback drill", "Geri dönüş provası")
          : t("Normal run", "Normal çalışma")}{" "}
        · <strong>{labels[current.State]}</strong>
      </p>
      <p>
        {t(
          "One run within 5 minutes. Limit of 1 start per 10 minutes.",
          "5 dakika içinde tek çalıştırma. 10 dakikada en fazla 1 başlangıç.",
        )}
      </p>
      {active && (
        <p>
          {t("Valid until", "Son geçerlilik")}{" "}
          {new Date(current.Expires * 1000).toLocaleTimeString()}
        </p>
      )}
      {current.Editor && (
        <div className="tools">
          {current.Candidate &&
            ["idle", "revoked", "spent"].includes(current.State) && (
              <button
                disabled={busy || current.Next > now}
                onClick={() => void act("grant")}
              >
                {t(
                  "Authorize one lab run",
                  "Tek laboratuvar çalıştırmasına izin ver",
                )}
              </button>
            )}
          {active && (
            <button disabled={busy} onClick={() => void act("revoke")}>
              {t("Revoke authorization", "Yetkiyi geri çek")}
            </button>
          )}
          <button
            disabled={busy}
            onClick={() => void act(paused ? "resume" : "stop")}
          >
            {paused
              ? t("Resume without authorization", "Yetki vermeden devam et")
              : t("Emergency stop · SQL lab", "Acil durdur · SQL laboratuvarı")}
          </button>
        </div>
      )}
      {error && (
        <p role="alert">
          {t(
            "Decision not confirmed. Refresh the inventory.",
            "Karar doğrulanamadı. Envanteri yenileyin.",
          )}
        </p>
      )}
    </section>
  );
}
type DiscoveredAsset = {
 Card?:LiveCard;
  health?: DeviceHealth;
  jobState?: string;
  exporter?: string;
  Recommendations?: MonitorTip[];
  Gate?: GateState;
  Advice?: ServiceAdvice[];
  Archived?: number;
  ArchivedRollbacks?: number;
  History?: Intervention[];
  Evidence?: AssetEvidence;
  ID: string;
  Site: "primary" | "drc";
  Name: string;
  Kind: string;
  Sources: string;
  Review: string;
  FirstSeen: number;
  LastSeen: number;
};
type LabEvidence = {
  Org:number; Revision:number; ID:string; Site:string; At:number;
  MetricsOK:boolean; LogsOK:boolean;
  Metrics:Record<string,{At:number;Value:number}[]> | null;
  Logs:{At:number;Level:string;Code:string}[] | null;
};
const opsStyle=`
.kf .ops6{display:grid;gap:15px;min-width:0}
.kf .ops6 .sixline{display:flex;gap:9px;align-items:center;flex-wrap:wrap;justify-content:space-between}
.kf .ops6 .sixbox{border:1px solid #2b4054;border-radius:14px;padding:16px;background:#101c2a;min-width:0}
.kf .ops6 .sixgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(124px,1fr));gap:10px}
.kf .ops6 .sixrow{display:flex;width:100%;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;text-align:left;margin-top:7px}
.kf .ops6 small{font-size:12px;color:#acc4d9}
.kf .ops6 .sixval{display:block;font-weight:600;font-size:26px;letter-spacing:-.6px;line-height:1.6}
.kf .ops6 .sixbadge{color:#79e1c7;font-size:12px;letter-spacing:.4px}
.kf .ops6 .sixlog{display:grid;grid-template-columns:72px 60px 1fr;gap:8px;border-top:1px solid #293c4d;padding:9px 0;font-size:13px}
.kf .ops6 h3{margin:0;font-size:16px}
.kf .ops6 .sixlog time{font-variant-numeric:tabular-nums}
.kf .ops6 summary{cursor:pointer;line-height:1.6;overflow-wrap:anywhere}
.kf .ops6 .sixwarn{color:#ffd084}
.kf .ops6 .sixg{display:flex;flex-wrap:wrap;gap:7px}
.kf .ops6 .sixchart{display:block;width:100%;height:51px;margin-top:6px}
`;
function DeviceSignals({view,asset,t}:{view:PhysicalView;asset:DiscoveredAsset;t:Translator}){
 const [minutes,range]=React.useState(15);
 const [tick,bump]=React.useState(0);
 const [severity,filter]=React.useState("all");
 const [frame,set]=React.useState<LabEvidence>();
 const [failed,fail]=React.useState(false);
 const [cases,history]=React.useState<Incident[]>();
 const [busy,loading]=React.useState(true);
 const {Org,Revision}=view;
 React.useEffect(()=>{
   let active=true,timer:ReturnType<typeof setTimeout>;
   const root=base+"msp/servers/"+Org+"/";
   async function load(){
     if(!active)return;
     loading(true);
     const [ev,events]=await Promise.allSettled([
       getBackendSrv().get<LabEvidence>(root+"telemetry-"+asset.ID+"-"+minutes),
       getBackendSrv().get<{cases:Incident[]}>(root+"cases")
     ]);
     if(!active)return;
     const data=ev.status==="fulfilled"?ev.value:undefined;
     const valid=data && data.Org===Org && data.Revision===Revision && data.Site===asset.Site && data.ID===asset.ID && Math.abs(Date.now()/1000-data.At)<120;
     set(valid?data:undefined);fail(!valid);
     history(events.status==="fulfilled" && Array.isArray(events.value.cases)?events.value.cases.filter(c=>c.Site===asset.Site && c.Host===asset.Name):undefined);
     loading(false);
     timer=setTimeout(load,30000);
   }
   void load();
   return ()=>{active=false;clearTimeout(timer)};
 },[asset.ID,asset.Site,asset.Name,Org,Revision,minutes,tick]);
 const time=(s:number)=>new Date(s*1000).toLocaleTimeString(t("en-GB","tr-TR"),{hour12:false,timeZone:"Europe/Istanbul"});
 const text:Labels={heartbeat:t("Agent heartbeat","Ajan durum sinyali"),delivery_retry:t("Delivery retry","İletim yeniden deneniyor"),queue_high:t("Queue growing","Kuyruk büyüyor"),service_recovered:t("Service recovered","Servis toparlandı")};
 const logs=(frame?.Logs||[]).filter(x=>severity==="all"||x.Level===severity).sort((a,b)=>b.At-a.At);
 return <div className="ops6">
  <style>{opsStyle}</style>
  <div className="sixline"><strong>{asset.Site==="primary"?"Primary":"DRC"} / {asset.Name}</strong>
   <div className="sixg">{[15,60].map(n=><button key={n} aria-pressed={minutes===n} onClick={()=>{if(n!==minutes){set(undefined);range(n)}}}>{n} {t("min","dk")}</button>)}
   <button disabled={busy} onClick={()=>bump(x=>x+1)}>{t("Refresh","Yenile")}</button></div>
  </div>
  <small>{t("Synthetic lab data · refresh every 30 s","Sentetik laboratuvar verisi · 30 sn aralıkla yenilenir")} {frame && " · "+time(frame.At)+" TRT"}</small>
  {failed && <p role="alert">{t("Device data unavailable. Check access and inventory freshness.","Cihaz verisi alınamadı. Yetkiyi ve envanter güncelliğini kontrol edin.")}</p>}
  {busy&&!frame&&<span role="status">{t("Loading signals…","Ölçümler yükleniyor…")}</span>}
  {frame&&<>
  <div className="sixline"><h3>VictoriaMetrics</h3><small>{time(frame.At-minutes*60)} – {time(frame.At)}</small></div>
  {!frame.MetricsOK?<p role="alert">{t("Metrics unavailable","Metriklere erişilemiyor")}</p>:<div className="sixgrid">
    {[["cpu",t("CPU","İşlemci"),"#68dcfa"],["memory",t("Memory","Bellek"),"#b19cff"],["disk",t("Disk usage","Disk kullanımı"),"#75e0bd"]].map(([k,label,color])=>{
      const points=frame.Metrics?.[k]||[],last=points[points.length-1];
      return <div key={k} className="sixbox"><small>{label}</small>
       <span className="sixval">{last && frame.At-last.At<150?last.Value+"%":"—"}</span>
       {last?<><svg className="sixchart" role="img" aria-label={label} viewBox="0 0 200 100" preserveAspectRatio="none">
         <path d="M0 25H200M0 50H200M0 75H200" stroke="#304459" fill="none"/>
         <path d={points.map((v,i)=>(!i||v.At-points[i-1].At>90?"M":"L")+(200*(1-(frame.At-v.At)/(minutes*60)))+" "+(100-v.Value)).join(" ")} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke"/>
       </svg><small>{t("Peak","En yüksek")} {Math.max(...points.map(p=>p.Value))}%</small></>:<small>{t("No samples","Örnek yok")}</small>}</div>
    })}
  </div>}
  <div className="sixbox">
    <div className="sixline"><h3>Loki · {t("Events","Olaylar")}</h3><select aria-label={t("Severity","Önem")} value={severity} onChange={e=>filter(e.target.value)}>
      <option value="all">{t("All levels","Tüm seviyeler")}</option><option value="info">{t("Info","Bilgi")}</option><option value="warn">{t("Warning","Uyarı")}</option><option value="error">{t("Error","Hata")}</option>
    </select></div>
    {!frame.LogsOK?<p role="alert">{t("Loki unavailable","Loki’ye erişilemiyor")}</p>:<>
      <small>{t("Latest 50 records · matching","Son 50 kayıt · eşleşen")} {logs.length} · TRT</small>
      <div style={{maxHeight:255,overflowY:"auto"}}>{logs.map((x,i)=><div className="sixlog" key={i}><time>{time(x.At)}</time><span className={x.Level==="info"?"sixbadge":"sixwarn"}>{x.Level==="info"?t("Info","Bilgi"):x.Level==="warn"?t("Warning","Uyarı"):t("Error","Hata")}</span><span>{text[x.Code]}</span></div>)}</div>
    </>}
  </div>
  </>}
  <div className="sixbox"><h3>{t("Case history","Vaka geçmişi")} · {cases?.length??"—"}</h3>
    {!cases?<small>{t("Not available","Veri alınamadı")}</small>:cases.map(c=><p key={c.ID}>{new Date(c.Created*1000).toLocaleString(t("en-GB","tr-TR"))} · {c.Route==="local"?t("Local AI","Yerel AI"):t("Standard","Standart")} · {t(c.Action,trAdvice[c.Action]||c.Action)}</p>)}
  </div>
 </div>
}
function SignalButton({view,asset,t}:{view:PhysicalView;asset:DiscoveredAsset;t:Translator}){
 const [open,toggle]=React.useState(false);
 return <div><button aria-expanded={open} onClick={()=>toggle(!open)}>{open?t("Hide signals","Ölçümleri gizle"):t("Metrics and logs","Metrikler ve loglar")}</button>
 {open&&<DeviceSignals view={view} asset={asset} t={t}/>}</div>
}
type FeedStats={Count:number;Bytes:number;Age:number};
type Operations={
 At:number; Services:{Name:string;State:string}[]; Health:DeviceHealth[];
 Sites:{Site:string;Rotation:string;Spool:string;Last:number;Next:number;Metrics:FeedStats;Logs:FeedStats;Limit:number}[];
 Jobs:{Site:string;Name:string;Control:string;Rev:number;State:string;At:number}[];
 Backup:{State:string;Count:number;Bytes:number;At:number;Restored:number;Duration:number};
};
function OpsCenter({t}:{t:Translator}){
 const [data,set]=React.useState<Operations>();
 const [failed,error]=React.useState(false);
 const [tick,refresh]=React.useState(0);
 React.useEffect(()=>{
  let active=true,timer:ReturnType<typeof setTimeout>;
  async function read(){
   try{
    const next=await getBackendSrv().get<Operations>(base+"msp/servers/1/workspace-operations");
    if(active){set(next);error(false)}
   }catch{if(active){error(true);set(undefined)}}
   if(active)timer=setTimeout(read,10000);
  }
  read();
  return ()=>{active=false;clearTimeout(timer)};
 },[tick]);
 const date=(at:number)=>at?new Date(at*1000).toLocaleString():"—";
 const size=(n:number)=>(n/1024).toFixed(1)+" KiB";
 const badge=(state:string)=><span className={["ok","fresh","up","available","active"].includes(state)?"sixbadge":"sixwarn"}>{state}</span>;
 const b=data?.Backup;
 const seen=new Set<string>();
 const current=data?.Jobs.filter(j=>{
  const key=[j.Site,j.Name,j.Control].join("/");
  if(seen.has(key))return false;
  seen.add(key);return true;
 });
 return <section className="ops6">
  <div className="sixline"><h3>{t("Management & operations","Yönetim ve Operasyon Merkezi")}</h3>
   {data&&<small>{date(data.At)} · 10 s</small>}
   <button onClick={()=>refresh(x=>x+1)}>{t("Refresh","Yenile")}</button></div>
  {failed?<p role="alert">{t("Status unavailable. Check the runner.","Durum alınamadı. Çalıştırıcıyı kontrol edin.")}</p>:!data?<p>…</p>:<>
   <div className="sixline">{data.Services.map(s=><strong key={s.Name}>{s.Name} {badge(s.State)}</strong>)}</div>
   <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(320px,100%),1fr))",gap:12}}>
   {data.Sites.map(s=>{
    const h=data.Health.find(x=>x.Site===s.Site);
    const used=s.Metrics.Bytes+s.Logs.Bytes;
    return <article className="sixbox" key={s.Site}>
     <h4>{s.Site==="primary"?"Primary":"DRC"} · {h?.Name} {badge(h?.Service||"unknown")}</h4>
     {h&&<p>{t("Metrics","Metrikler")} {badge(h.Metrics)} {date(h.MetricAt)}<br/>Loki {badge(h.Logs)} {date(h.LogAt)}</p>}
     <strong>{t("Vault rotation","Vault rotasyonu")} {badge(s.Rotation)}</strong>
     <p>{t("Last","Son")} {date(s.Last)}<br/>{t("Next due","Sonraki hedef")} {date(s.Next)}</p>
     <strong>{t("Alloy buffer","Alloy tamponu")} {badge(s.Spool)}</strong>
     {s.Spool==="ok"&&<><p><progress value={used} max={s.Limit||1}/> {size(used)} / {size(s.Limit)}</p>
     {[s.Metrics,s.Logs].map((r,i)=><div key={i}>{i?"Loki":"VictoriaMetrics"} · {r.Count} {t("batches","paket")} · {size(r.Bytes)} · {t("oldest","en eski")} {r.Age} s</div>)}</>}
    </article>
   })}</div>
   {b&&<div className="sixbox"><strong>{t("SQLite recovery","SQLite kurtarma")} {badge(b.State)}</strong>
   <p>{b.Count} {t("snapshots","yedek")} · {date(b.At)} · {size(b.Bytes)} · {t("Last restore","Son geri yükleme")} {date(b.Restored)} · {b.Duration} ms</p></div>}
   <h4>{t("Ansible queue","Ansible kuyruğu")} · {current?.filter(j=>["queued","running"].includes(j.State)).length} {t("pending or running","bekleyen veya çalışan")}</h4>
   {current?.map(j=><div className="sixline" key={j.Site+j.Name+j.Control}>{j.Site} / {j.Name} · {j.Control} {badge(j.State)} {date(j.At)}</div>)}
   <details><summary>{t("Recent transitions","Son durum değişiklikleri")} ({data.Jobs.length})</summary>
   {data.Jobs.map((j,i)=><p key={i}>{date(j.At)} · {j.Site} / {j.Name} · {j.Control} #{j.Rev} · {j.State}</p>)}</details>
  </>}
 </section>
}
type DeviceHealth={Site:string;Name:string;Service:string;Metrics:string;Logs:string;MetricAt:number;LogAt:number};
// Agent lab metrics describe the exporter. Jobs describe the dashboard and alert.
function useAgentCoverage(view?: PhysicalView) {
  const enabled = view?.AgentLab === true && view.Org === 1;
  const [report, setReport] = React.useState<Operations>();
  React.useEffect(() => {
    setReport(undefined);
    if (!enabled) return;
    let active = true, timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const data = await getBackendSrv().get<Operations>(base + "msp/servers/1/workspace-operations");
        if (!Array.isArray(data.Health) || !Array.isArray(data.Jobs) ||
            !Number.isFinite(data.At) || Math.abs(Date.now()/1000-data.At)>30) throw Error();
        if (active) setReport(data);
      } catch {
        if (active) setReport(undefined);
      }
      if (active) timer = setTimeout(read, 10000);
    }
    void read();
    return () => { active = false; clearTimeout(timer); };
  }, [enabled]);
  return (view?.Assets ?? []).map(a => {
    if (!enabled || a.Name !== "node-2") return a;
    const current = report && Math.abs(Date.now()/1000-report.At) <= 30 ? report : undefined;
    const matches = current?.Health.filter(h => h.Site === a.Site && h.Name === a.Name);
    const sample = matches?.length === 1 ? matches[0] : undefined;
    const job = current?.Jobs.find(j => j.Site === a.Site && j.Name === a.Name && j.Control === "node_exporter");
    const age = Date.now()/1000 - (sample?.MetricAt ?? 0);
    const fresh = sample?.Metrics === "fresh" && age <= 25 && age >= -5;
    const health = sample && !fresh ? {...sample,Service:"unknown",
      Metrics:sample.Metrics === "fresh" ? "stale" : sample.Metrics} : sample;
    const status = fresh && health?.Service === "up" ? "ok" :
      fresh && health?.Service === "down" ? "failed" : "unknown";
    const Recommendations = a.Recommendations?.flatMap(tip => {
      if (tip.Control !== "node_exporter" || !["add","repair","inspect"].includes(tip.Action)) return [tip];
      if (status === "ok") return [];
      return [{...tip,Status:status,Action:status === "failed" ? "repair" : "inspect",Priority:status === "failed" ? 1 : 3}];
    });
    const Evidence = a.Evidence?.Checks ? {...a.Evidence,Checks:{...a.Evidence.Checks,node_exporter:status}} : a.Evidence;
    return {...a, Evidence, Recommendations, health, jobState:job?.State, exporter:status};
  });
}
function AgentHealth({site,t,row}:{site:string;t:Translator;row?:DeviceHealth}){
 const format=(stamp:number)=>stamp?new Date(stamp*1000).toLocaleString(t("en-GB","tr-TR")):"—";
 const labels:Record<string,string>={up:t("Reachable","Erişilebilir"),down:t("Unreachable","Erişilemiyor"),unknown:t("Unknown","Bilinmiyor"),fresh:t("Fresh","Güncel"),stale:t("Stale","Gecikmiş"),missing:t("No sample","Örnek yok"),quiet:t("No logs in 24h","24 saatte log yok"),available:t("Last event","Son olay"),unavailable:t("Source unavailable","Kaynağa erişilemiyor")};
 if(!row||row.Site!==site)return <p role="status">{t("Waiting for health data","Sağlık verisi bekleniyor")}</p>;
 return <section aria-live="polite" style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(190px,1fr))",gap:12}}>
 {[[t("Service","Servis"),row.Service,"Node Exporter"],[t("Metrics","Metrikler"),row.Metrics,format(row.MetricAt)],["Loki",row.Logs,format(row.LogAt)]].map(([name,state,detail])=>
 <div className="sixbox" key={name}><small>{name}</small><h3 className={["up","fresh","available"].includes(state)?"sixbadge":"sixwarn"}>{labels[state]}</h3><small>{detail}</small></div>)}
 </section>
}

type MonitorTip = {Priority:number;Control:string;Profile:string;Status:string;Action:string}
type MonitorRow={Asset:string;Control:string;Rev:number;Vote:boolean;State:string;UID:string}
function PlanControls({a,control,t}:{a:DiscoveredAsset;control:string;t:Translator}){
 const [book,set]=React.useState<{Rows:MonitorRow[];Editor:boolean}>();
 const [busy,wait]=React.useState(false),[error,fail]=React.useState(false);
 const row=book?.Rows.find(r=>r.Asset===a.ID&&r.Control===control);
 const state=row?.State||"new";
 const path=base+"msp/servers/1/workspace-monitor";
 async function run(Action:string){
   wait(true);fail(false);
   try{
     const api=getBackendSrv();
     const next=(Action==="read"?await api.get<{Rows:MonitorRow[];Editor:boolean}>(path):await api.post(path,{Action,Asset:a.ID,Control:control,Base:row?.Rev||0})) as {Rows:MonitorRow[];Editor:boolean};
     if(!Array.isArray(next.Rows))throw Error();
     set(next);
   }catch{fail(true)}finally{wait(false)}
 }
 const button=(action:string,label:string)=><button disabled={busy} onClick={()=>void run(action)}>{label}</button>;
 React.useEffect(()=>{
   if(busy||!["running","queued"].includes(state))return;
   const timer=setTimeout(()=>void run("read"),3000);
   return ()=>clearTimeout(timer);
 },[busy,state]);
 const status:Record<string,string>={queued:t("Queued","Sırada"),running:t("Running","Çalışıyor"),expired:t("Approval expired","Onay süresi doldu"),pending:t("Simulation passed · independent review","Simülasyon başarılı · bağımsız onay bekliyor"),active:t("Checks passed","Sağlık kontrolleri geçti"),rejected:t("Rejected","Reddedildi"),restored:t("Restored","Geri alındı"),rolled_back:t("Health check failed · rolled back","Sağlık kontrolü başarısız · geri alındı"),blocked:t("Check failed or conflict","Ön kontrol başarısız veya çakışma"),manual:t("Inspect rollback","Geri dönüşü inceleyin")};
 return <div>
 {button("read",book?t("Refresh","Yenile"):t("Ansible plan","Ansible planı"))}
 {error&&<span role="alert">{t("Check access and refresh","Yetkiyi kontrol edin ve yenileyin")}</span>}
 {book&&<><p>{control==="node_exporter"?t("Linux lab · Vault + Alloy · metrics and logs dashboard · availability alert","Linux laboratuvarı · Vault ve Alloy · metrik ve log dashboard’u · erişim alarmı"):t("Lab only · one synthetic check, one dashboard and one alert","Yalnız laboratuvar · bir sentetik kontrol, bir dashboard ve bir alarm")}</p>
 <strong>{status[state]}</strong>
 {state==="active"&&row&&<a href={"/d/"+row.UID} target="_blank" rel="noreferrer"> Dashboard ↗</a>}
 {book.Editor&&["new","expired","restored","rolled_back","rejected","blocked"].includes(state)&&button("simulate",t("Simulate","Simüle et"))}
 {book.Editor&&row?.Vote&&state==="pending"&&<>{button("approve",t("Approve and deploy","Onayla ve uygula"))}{button("reject",t("Reject","Reddet"))}</>}
 {book.Editor&&state==="active"&&button("rollback",t("Roll back","Geri al"))}</>}
 </div>
}

function MonitoringTips({assets,t,open,agents}:{agents?:boolean;assets:DiscoveredAsset[];t:Translator;open?:(id:string)=>void}){
 const [filter,select]=React.useState("all");
 const tips=assets.flatMap(a=>(a.Recommendations??[]).map(tip=>({a,tip}))).sort((x,y)=>x.tip.Priority-y.tip.Priority||x.a.Name.localeCompare(y.a.Name,undefined,{numeric:true}));
 const action = !agents || tips.some(row=>row.tip.Action===filter) ? filter : "all";
 const labels:Record<string,string>={
 identity:t("Resolve device identity first","Önce cihaz kimliğini doğrula"),
 profile:t("Review Vault profile","Kasa profilini incele"),
 repair:t("Repair failed check","Başarısız kontrolü düzelt"),
 inspect:t("Verify coverage","Kapsamı doğrula"),
 add:t("Add missing check","Eksik kontrolü ekle")};
 const controls:Record<string,string>={Security:t("Security log","Güvenlik günlüğü"),sql_backup:t("SQL backup freshness","SQL yedek güncelliği"),syslog:"Syslog",snmp_metrics:"SNMPv3",alerts:t("Alert rules","Alarm kuralları"),metrics:t("Metrics","Metrikler"),sql_metrics:"SQL",iis_metrics:"IIS",http_probe:"HTTP",node_exporter:"Node Exporter",flows:"NetFlow",winrm:"WinRM"};
 if(!tips.length)return null;
 return <section className="sixbox">
 <div className="sixline"><h3>{t("Monitoring recommendations","İzleme önerileri")} · {tips.length}</h3>
 {open&&<select aria-label={t("Filter by action","İşleme göre süz")} value={action} onChange={e=>select(e.target.value)}>
 <option value="all">{t("All actions","Tüm işlemler")}</option>
 {Object.entries(labels).filter(([key])=>tips.some(row=>row.tip.Action===key)).map(([key,value])=><option key={key} value={key}>{value} ({tips.filter(row=>row.tip.Action===key).length})</option>)}</select>}</div>
 <small>{t("Each lab plan needs separate approval.","Her laboratuvar planı ayrı onay gerektirir.")}</small>
 <div style={{maxHeight:315,overflowY:"auto"}}>
 {tips.filter(({tip})=>action==="all"||tip.Action===action).map(({a,tip})=><div className="sixline" key={a.ID+":"+tip.Control}>
 <span className={tip.Priority===1?"sixwarn":""}>P{tip.Priority}</span>
 {open&&<button onClick={()=>open(a.ID)}>{a.Name} ↗</button>}
 <small>{a.Evidence?.Services.join(" · ").toUpperCase()}</small>
 <strong>{controls[tip.Control]||tip.Control}</strong>
 <span>{labels[tip.Action]}</span>
 <small>{agents&&tip.Control==="node_exporter"?"Vault · TLS":tip.Profile.toUpperCase()}</small>
 {open&&(!agents||(tip.Control==="node_exporter"&&a.Name==="node-2"))&&["add","repair"].includes(tip.Action)&&<PlanControls a={a} control={tip.Control} t={t}/>}</div>)}
 </div></section>
}

type SetupRow = {
  Org: number;
  Site: string;
  Rev: number;
  Mode: string;
  Asset: string;
  State: string;
  Author: string;
  Reviewer: string;
  Verified: number;
  Sample: number;
  Ready: boolean;
  Vote: boolean;
};
type SetupBook = { Org: number; Editor: boolean; Rows: SetupRow[] };
function SetupWizard({ view, t, open }: { view: PhysicalView; t: Translator; open: (id: string) => void }) {
  const [book, set] = React.useState<SetupBook>();
  const [site, pick] = React.useState("primary");
  const [mode, choose] = React.useState("plugin");
  const [profile, bind] = React.useState("");
  const [busy, wait] = React.useState(false),
    [failed, fail] = React.useState(false);
  const [cycle, bump] = React.useState(0);
  const agent = view.Assets?.find(a => a.Site === site && a.Name === "node-2");
  const path = base + "msp/servers/" + view.Org + "/workspace-setup";
  function validate(b: SetupBook) {
    if (
      b.Org !== view.Org ||
      !Array.isArray(b.Rows) ||
      b.Rows.length !== 2 ||
      !["primary", "drc"].every((s) =>
        b.Rows.some((r) => r.Org === view.Org && r.Site === s && Number.isSafeInteger(r.Rev)),
      )
    )
      throw Error();
    return b;
  }
  React.useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const b = validate(await getBackendSrv().get<SetupBook>(path));
        if (active) set(b);
      } catch {
        if (active) {
          set(undefined);
          fail(true);
        }
      }
      if (active) timer = setTimeout(read, 5000);
    }
    if (!busy) void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [path, busy, cycle]);
  const x = book?.Rows.find((r) => r.Site === site);
  const reset = !!x && ["new", "stopped", "rejected"].includes(x.State);
  const current = reset ? mode : x?.Mode;
  const ref = "lab-" + site + "-health";
  const [stopping, confirmStop] = React.useState(false);
  const [compare, explain] = React.useState(false);
  async function act(Action: string) {
    if (!x || busy || !book?.Editor) return;
    wait(true);
    fail(false);
    try {
      const result = await getBackendSrv().post(path, {
        Mode: current,
        Site: site,
        Base: x.Rev,
        Action,
        ...(Action === "verify" ? { Profile: profile } : {}),
      });
      set(validate(result as SetupBook));
      bind("");
      confirmStop(false);
      explain(false);
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  const step = ["prepared", "discovered", "verified", "pending", "monitoring"].indexOf(x?.State || "") + 1;
  const labels = [
    t("Install path", "Kurulum"),
    t("Discovery", "Keşif"),
    "Vault",
    t("Proposal", "Öneri"),
    t("Review", "Onay"),
    t("Monitoring", "İzleme"),
  ];
  const editor = book?.Editor === true;
  const time = (n: number) => new Date(n * 1000).toLocaleString(t("en-GB", "tr-TR"));
  const button = (op: string, label: string, blocked = false) => (
    <button disabled={busy || !editor || blocked} onClick={() => void act(op)}>
      {label}
    </button>
  );
  const fresh = x && x.Sample > 0 && Math.abs(Date.now() / 1000 - x.Sample) < 22;
  return (
    <div className="ops6">
      <div className="sixline">
        <div className="sixg">
          {["primary", "drc"].map((s) => (
            <button
              key={s}
              disabled={busy}
              aria-pressed={site === s}
              onClick={() => {
                pick(s);
                bind("");
                confirmStop(false);
                fail(false);
              }}
            >
              {s === "primary" ? "Primary" : "DRC"}
            </button>
          ))}
        </div>
        <button
          disabled={busy}
          onClick={() => {
            fail(false);
            bump((v) => v + 1);
          }}
        >
          {t("Refresh status", "Durumu yenile")}
        </button>
      </div>
      {failed && (
        <p role="alert" className="sixwarn">
          {t(
            "Check the latest state, access and service health before retrying.",
            "Yeniden denemeden önce son durumu, yetkiyi ve servis sağlığını kontrol edin.",
          )}
        </p>
      )}
      {view.AgentLab ? (
        <>
          <div className="sixbox">
            <h3>Linux · {site==="primary"?"Primary":"DRC"} / node-2</h3>
            <p>{t("Alloy collects metrics and logs. Rollback removes only the dashboard and alert.",
              "Alloy metrikleri ve logları toplar. Geri alma yalnızca panoyu ve alarmı kaldırır.")}</p>
          </div>
          <AgentHealth site={site} row={agent?.health} t={t}/>
          {agent && <>
            <MonitoringTips agents key={site} assets={[agent]} t={t} open={open}/>
            {agent.exporter === "ok" && <div className="sixbox">
              <strong>{agent.jobState === "active"
                ? t("Dashboard and alert active","Pano ve alarm etkin")
                : agent.jobState ? t("Review dashboard and alert status","Pano ve alarm durumunu incele")
                : t("Check dashboard and alert coverage","Pano ve alarm kapsamını doğrula")}</strong>
              <PlanControls key={agent.ID} a={agent} control="node_exporter" t={t}/>
            </div>}
          </>}
        </>
      ) : !x ? (
        !failed && <p>{t("Loading…", "Yükleniyor…")}</p>
      ) : (
        <>
          <div className="sixline" aria-label={t("Progress", "İlerleme")}>
            {labels.map((label, i) => (
              <span
                key={label}
                aria-current={i === step ? "step" : undefined}
                style={{
                  fontSize: 13,
                  color: i <= step ? "#84e5ca" : "#a4adc2",
                  fontWeight: i === step ? 700 : 400,
                }}
              >
                {i < step ? "✓" : i + 1} {label}
              </span>
            ))}
          </div>
          {!reset && (
            <div className="sixline">
              <small>{t("Setup paths", "Kurulum seçenekleri")}</small>
              <button aria-expanded={compare} onClick={() => explain(!compare)}>
                {compare
                  ? t("Hide options", "Seçenekleri gizle")
                  : t("Compare options", "Seçenekleri karşılaştır")}
              </button>
            </div>
          )}
          {(reset || compare) && (
            <div className="sixgrid">
              {["plugin", "stack"].map((m) => (
                <button
                  key={m}
                  style={{ whiteSpace: "normal", textAlign: "left", height: "auto", padding: 16 }}
                  disabled={busy || !reset}
                  aria-pressed={current === m}
                  onClick={() => choose(m)}
                >
                  <strong>
                    {m === "plugin" ? t("Existing Grafana", "Mevcut Grafana") : "Docker Compose"}
                  </strong>
                  <p>
                    {m === "plugin"
                      ? t(
                          "Check Grafana, VictoriaMetrics and Loki.",
                          "Grafana, VictoriaMetrics ve Loki erişimini kontrol et.",
                        )
                      : t(
                          "Check the provisioned lab stack including local AI.",
                          "Hazır laboratuvar servislerini yerel AI dahil kontrol et.",
                        )}
                  </p>
                </button>
              ))}
            </div>
          )}
          {reset ? (
            <>
              <div className="sixline">
                <small>
                  {x.State === "rejected"
                    ? t("Rejected", "Reddedildi")
                    : x.State === "stopped"
                      ? t("Stopped", "Durduruldu")
                      : t("No service enrolled", "Henüz servis eklenmedi")}
                </small>
                {button("prepare", t("Check prerequisites", "Ön kontrolleri çalıştır"))}
              </div>
            </>
          ) : (
            <>
              <div className="sixbox">
                <div className="sixline">
                  <h3>{current === "stack" ? "Docker Compose" : t("Existing Grafana", "Mevcut Grafana")}</h3>
                  <small>
                    {t("Revision", "Sürüm")} {x.Rev}
                  </small>
                </div>
                <p className="sixbadge">
                  ✓ Grafana · VictoriaMetrics · Loki {current === "stack" ? "· llama.cpp" : ""}
                </p>
                {step === 1 ? (
                  <>
                    <p>
                      {t(
                        "Inspect the registered sample endpoint on this site.",
                        "Bu sahada kayıtlı örnek servis uç noktasını inceleyin.",
                      )}
                    </p>
                    {button("discover", t("Discover service", "Servisi keşfet"))}
                  </>
                ) : (
                  <>
                    <div className="sixline">
                      <button onClick={() => open(x.Asset)}>
                        {site === "primary" ? "Primary" : "DRC"} · node-1 ↗
                      </button>
                      <small>HTTP · {t("Health endpoint", "Sağlık servisi")}</small>
                    </div>
                    {step === 2 ? (
                      <div className="sixline">
                        <select
                          aria-label={t("Vault profile", "Vault profili")}
                          disabled={!editor || busy}
                          value={profile}
                          onChange={(e) => bind(e.target.value)}
                        >
                          <option value="">{t("Select profile", "Profil seçin")}</option>
                          <option value={ref}>{ref}</option>
                        </select>
                        {button("verify", t("Verify access", "Erişimi doğrula"), profile !== ref)}
                      </div>
                    ) : (
                      <>
                        <p>
                          ✓ Vault · {ref} · {time(x.Verified)}
                        </p>
                        <h3>{t("Service availability", "Servis erişilebilirliği")}</h3>
                        <p>
                          <code>katvero_service_up</code> · {t("Every 5 seconds", "5 saniyede bir")} ·
                          VictoriaMetrics
                        </p>
                        {step === 3 && (
                          <div className="sixg">
                            {button("submit", t("Request independent approval", "Bağımsız onaya gönder"))}
                            {button("prepare", t("Restart setup", "Baştan başla"))}
                          </div>
                        )}
                        {step === 4 && (
                          <>
                            <p>
                              {t("Proposed by", "Öneren")} · {x.Author} · {t("Valid until", "Son geçerlilik")}{" "}
                              {time(x.Verified + 300)}
                            </p>
                            <div className="sixg">
                              {x.Vote ? (
                                <>
                                  {button(
                                    "approve",
                                    t("Approve and monitor", "Onayla ve izlemeye al"),
                                    Date.now() / 1000 > x.Verified + 300,
                                  )}
                                  {button("reject", t("Reject", "Reddet"))}
                                </>
                              ) : (
                                <small>
                                  {t("Waiting for another Editor", "Başka bir Editor onayı bekleniyor")}
                                </small>
                              )}
                              {editor && button("stop", t("Cancel request", "Talebi iptal et"))}
                            </div>
                          </>
                        )}
                        {step === 5 && (
                          <>
                            <div className="sixline">
                              <strong className={fresh && x.Ready ? "sixbadge" : "sixwarn"}>
                                {!fresh
                                  ? t("Waiting for current data", "Güncel ölçüm bekleniyor")
                                  : x.Ready
                                    ? t("Service up", "Servis erişilebilir")
                                    : t("Check failed", "Kontrol başarısız")}
                              </strong>
                              <small>{x.Sample ? time(x.Sample) : "—"}</small>
                            </div>
                            <p>
                              {x.Author} → {x.Reviewer}
                            </p>
                            {editor &&
                              (stopping ? (
                                <div className="sixg">
                                  {button("stop", t("Confirm stop", "Durdurmayı doğrula"))}
                                  <button onClick={() => confirmStop(false)}>{t("Cancel", "Vazgeç")}</button>
                                </div>
                              ) : (
                                <button onClick={() => confirmStop(true)}>
                                  {t("Stop monitoring", "İzlemeyi durdur")}
                                </button>
                              ))}
                          </>
                        )}
                      </>
                    )}
                  </>
                )}
              </div>
            </>
          )}
          <small>
            {t(
              "Lab only. This wizard checks existing services. It never installs software on the device.",
              "Yalnız laboratuvar. Sihirbaz hazır servisleri kontrol eder. Cihaza yazılım kurmaz.",
            )}
          </small>
          <MonitoringTips agents={view.AgentLab} key={site} assets={(view.Assets ?? []).filter(a => a.Site === site)} t={t} open={open} />
        </>
      )}
    </div>
  );
}

function workspacePages(t: Translator) {
  return [
    [
      "desk",
      t("Operations overview", "Operasyon merkezi"),
      "M3 3h7v7H3z M14 3h7v7H14z M3 14h7v7H3z M14 14h7v7H14z",
    ],
    ["desk-operations",t("Management & operations","Yönetim ve Operasyon Merkezi"),"M2 12h5l3-8 4 16 3-8h5"],
    ["desk-setup",t("First setup","İlk kurulum"),"M3 3h18v18H3zM7 12l3 3 7-7"],
    ["desk-ai", t("AI case center", "AI vaka merkezi"), "M3 4h18v13H9l-6 4z M7 10h2l2-3 3 6 2-3h2"],
    ["desk-find", t("Discovery", "Keşif"), "M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M16 16l6 6"],
    ["desk-vault", t("Credential vault", "Kimlik kasası"), "M6 10V7a6 6 0 0 1 12 0v3M4 10h16v11H4zM12 14v3"],
    ["desk-auto", t("Automation", "Otomasyon"), "M3 3h7v6H3zM14 15h7v6h-7zM6 9v9h8M17 4v6m-3-3h6"],
    ["desk-backup", t("Backup & recovery", "Yedekleme ve kurtarma"), "M4 5h16v14H4zM4 12h16M7 8h2M7 15h2"],
    ["desk-config", t("Settings", "Ayarlar"), "M3 6h6m4 0h8M3 17h11m4 0h3M9 4h4v4H9zM14 15h4v4h-4z"],
  ];
}
type DraftStore = Pick<Storage, "getItem" | "setItem">;
function sessionDrafts(): DraftStore {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
  };
}
type WorkspaceAccess = { root: string; editor: boolean };
type ManagedReview = {
  ID: number;
  Asset: string;
  Kind: string;
  Scope: string;
  Actor: string;
  At: number;
  State: string;
  Reviewer: string;
  Decided: number;
  Revision: number;
  CanVote: boolean;
};
type ReviewBook = { Org: number; Editor: boolean; Records: ManagedReview[] };
function useWorkspace(view: PhysicalView, t: Translator) {
  const root = base + "msp/servers/" + view.Org + "/";
  const [book, show] = React.useState<ReviewBook>();
  const [busy, lock] = React.useState(false);
  const [error, warn] = React.useState(false);
  const [confirmed, remember] = React.useState<string[]>([]);
  const [refresh, reload] = React.useState(0);
  React.useEffect(() => {
    if (!view.Management) return;
    let active = true;
    async function load() {
      try {
        const result = await getBackendSrv().get<ReviewBook>(root + "workspace-records");
        if (result.Org !== view.Org || !Array.isArray(result.Records)) throw Error();
        if (active) {
          show(result);
          warn(false);
        }
      } catch {
        if (active) {
          show(undefined);
          warn(true);
        }
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [view.Org, view.Management, view.SyncedAt, refresh]);
  const access = view.Management ? { root, editor: book?.Editor === true } : undefined;
  async function post(data: unknown, confirm = false) {
    if (!access?.editor || busy) return;
    lock(true);
    warn(false);
    try {
      await getBackendSrv().post(root + (confirm ? "confirm" : "workspace-records"), data);
      if (confirm) remember((old) => [...old, (data as { ID: string }).ID]);
      reload((n) => n + 1);
    } catch {
      warn(true);
    } finally {
      lock(false);
    }
  }
  const banner = !access ? null : (
    <div className="sixline">
      <small>
        {!book
          ? t("Checking permissions", "Yetki kontrolü")
          : book.Editor
            ? t("Editor · independent review · no execution", "Editor · bağımsız onay · uygulama kapalı")
            : t("Viewer · read only", "Viewer · salt okunur")}{" "}
        · SQLite
      </small>
      {error && (
        <span role="alert">{t("Check permissions and refresh", "Yetkiyi kontrol edip yenileyin")}</span>
      )}
    </div>
  );
  function decision(Kind: string, Asset: string, Scope: string) {
    if (!book || !access) return null;
    const x = book.Records.find(
      (i) => i.Kind === Kind && i.Asset === Asset && i.Scope === Scope && i.Revision === view.Revision,
    );
    const submit = (Action: string) =>
      post({ Kind, Asset, Scope, Revision: view.Revision, ID: x?.ID || 0, Action });
    if (!x)
      return book.Editor ? (
        <button disabled={busy} onClick={() => submit("submit")}>
          {t("Request review", "İncelemeye gönder")}
        </button>
      ) : null;
    const date = (n: number) => new Date(n * 1000).toLocaleString(t("en-GB", "tr-TR"));
    return (
      <div className="sixline">
        <small>
          {x.State === "approve"
            ? t("Approved", "Onaylandı")
            : x.State === "reject"
              ? t("Rejected", "Reddedildi")
              : t("Pending", "Bekliyor")}{" "}
          · {x.Actor} · {date(x.At)} {x.Reviewer && " → " + x.Reviewer + " · " + date(x.Decided)}
        </small>
        {book.Editor && x.CanVote && (
          <div>
            <button disabled={busy} onClick={() => submit("approve")}>
              {t("Approve", "Onayla")}
            </button>
            <button disabled={busy} onClick={() => submit("reject")}>
              {t("Reject", "Reddet")}
            </button>
          </div>
        )}
      </div>
    );
  }
  return { access, decision, banner, busy, post, confirmed };
}

function WorkspaceSettings({
  t,
  store,
  access,
}: {
  t: Translator;
  store: DraftStore;
  access?: WorkspaceAccess;
}) {
  const [draft, edit] = React.useState(defaultDraft);
  const [history, save] = React.useState<Revision[] | null>(null);
  return (
    <>
      <small>
        {access
          ? t("SQLite history · isolated simulation only", "SQLite geçmişi · yalnız izole simülasyon")
          : t(
              "Simulation only. Saved revisions stay in this customer workspace until you leave it.",
              "Yalnız simülasyon. Kaydedilen sürümler bu müşteri çalışma alanından çıkana kadar saklanır.",
            )}
      </small>
      <Settings
        t={t}
        offline={!access}
        access={access}
        store={store}
        d={draft}
        update={edit}
        versions={history}
        setVersions={save}
      />
    </>
  );
}
type ModuleProps = {
  page: string;
  view: PhysicalView;
  devices: DiscoveredAsset[];
  cases?: Incident[];
  t: Translator;
  open: (id: string) => void;
  store: DraftStore;
  actions?: Labels;
};

function WorkspaceModule(props: ModuleProps) {
  const management = useWorkspace(props.view, props.t);
  return (
    <>
      {management.banner}
      <WorkspaceBody {...props} management={management} />
    </>
  );
}
function WorkspaceBody({
  page,
  view,
  devices,
  cases,
  t,
  open,
  store,
  actions,
  management,
}: ModuleProps & { management: ReturnType<typeof useWorkspace> }) {
  const { access, decision } = management;
  const [q, search] = React.useState("");
  const [filter, select] = React.useState("all");
  const text = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase());
  const site = (a: DiscoveredAsset) => (a.Site === "primary" ? t("Primary","PROD") : "DRC");
  const stamp = (at: number) => new Date(at * 1000).toLocaleString(t("en-GB", "tr-TR"));
  const jump = (a: DiscoveredAsset) => (
    <button onClick={() => open(a.ID)}>
      {site(a)} · {a.Name} ↗
    </button>
  );
  const tools = (options: string[][]) => (
    <div className="sixline">
      <input
        aria-label={t("Search this module", "Modülde ara")}
        placeholder={t("Search…", "Ara…")}
        value={q}
        onChange={(e) => search(e.target.value)}
      />
      <select aria-label={t("Filter", "Filtre")} value={filter} onChange={(e) => select(e.target.value)}>
        {[["all", t("All", "Tümü")], ...options].map(([v, label]) => (
          <option value={v} key={v}>
            {label}
          </option>
        ))}
      </select>
    </div>
  );
  const empty = <small>{t("No matching records", "Eşleşen kayıt yok")}</small>;
  const card = (label: string, value: string | number) => (
    <div className="sixbox">
      <small>{label}</small>
      <strong className="sixval">{value}</strong>
    </div>
  );
  if(page==="desk-operations")return view.AgentLab?<OpsCenter t={t}/>:<p>{t("Lab unavailable","Laboratuvar kullanılamıyor")}</p>;
  if(page==="desk-setup")return view.Management?<SetupWizard view={view} t={t} open={open}/>:<p>{t("Lab unavailable","Laboratuvar kullanılamıyor")}</p>;
  if (page === "desk-config") return <WorkspaceSettings t={t} store={store} access={access} />;
  if (page === "desk-backup") {
    const d = view.Drill;
    if (
      !d ||
      d.Org !== view.Org ||
      d.Revision !== view.Revision ||
      d.Count !== view.Assets?.length ||
      Math.abs(Date.now() / 1000 - d.At) > 1800
    )
      return <p role="alert">{t("No current recovery evidence", "Güncel kurtarma kanıtı yok")}</p>;
    return (
      <>
        <div className="sixbox">
          <div className="sixline">
            <h3>{t("SQLite inventory", "SQLite envanteri")}</h3>
            <span className="sixbadge">{t("Restore verified", "Geri yükleme doğrulandı")}</span>
          </div>
          <p>
            {stamp(d.At)} · {t("All sites", "İki saha")}
          </p>
          {decision("recovery", "inventory", String(d.At))}
          <div className="sixgrid">
            {card(t("Devices", "Cihaz"), d.Count)}
            {card(t("Backup size", "Yedek boyutu"), Math.ceil(d.Bytes / 1024) + " KiB")}
            {card(t("Drill time", "Prova süresi"), d.DurationMS + " ms")}
          </div>
          <p>
            {t(
              "Snapshot → empty database → integrity, ownership and row comparison",
              "Anlık kopya → boş veritabanı → bütünlük, sahiplik ve satır karşılaştırması",
            )}
          </p>
          <small>
            {t(
              "Temporary drill only. No retained backup, case memory or credentials. RPO and RTO are unverified.",
              "Geçici prova. Kalıcı yedek, vaka hafızası ve kimlik bilgileri kapsam dışında. RPO ve RTO doğrulanmadı.",
            )}
          </small>
        </div>
      </>
    );
  }
  if (page === "desk-ai") {
    if (!cases) return <p role="alert">{t("Case memory unavailable", "Vaka hafızasına erişilemiyor")}</p>;
    const shown = cases.filter(
      (c) =>
        (filter === "all" || filter === c.Status) &&
        text([c.Host, c.Site, ...(c.Signals || []), c.Action, trAdvice[c.Action]].join(" ")),
    );
    return (
      <>
        {tools([
          ["firing", t("Firing events", "Alarm olayları")],
          ["resolved", t("Resolved", "Düzeldi")],
        ])}
        {!shown.length && empty}
        {shown.map((c) => {
          const a = devices.filter((x) => x.Site === c.Site && x.Name === c.Host);
          return (
            <div key={c.ID} className="sixbox">
              <div className="sixline">
                {a.length === 1 ? (
                  jump(a[0])
                ) : (
                  <strong>
                    {c.Site} · {c.Host}
                  </strong>
                )}
                <small>{stamp(c.Created)}</small>
              </div>
              <p className={c.Status === "resolved" ? "sixbadge" : "sixwarn"}>
                {c.Status === "resolved" ? t("Resolved", "Düzeldi") : t("Alarm event", "Alarm olayı")} ·{" "}
                {c.Signals?.join(" + ")}
              </p>
              <strong>
                {c.Route === "local" ? t("Local AI", "Yerel AI") : t("Standard analysis", "Standart analiz")}
              </strong>
              <ChainTimeline c={c} t={t} />
              <p>{t(actions?.[c.Action] || c.Action, trAdvice[c.Action] || c.Action)}</p>
              <small>
                {t("Verified precedents", "Doğrulanmış benzer vaka")} · {c.History?.length ?? 0} ·{" "}
                {c.Verified ? t("Operator reviewed", "Operatör inceledi") : t("Unconfirmed", "Doğrulanmadı")}
              </small>
              {!c.Verified && management.confirmed.includes(c.ID) && (
                <p>{t("Feedback saved", "Geri bildirim kaydedildi")}</p>
              )}
              {access?.editor &&
                !management.confirmed.includes(c.ID) &&
                !c.Verified &&
                c.State === "preview" &&
                c.Status === "firing" && (
                  <details>
                    <summary>{t("Record feedback", "Geri bildirim kaydet")}</summary>
                    {[...(c.Options || []), "none"].map((code) => (
                      <button
                        key={code}
                        disabled={management.busy}
                        onClick={() => management.post({ ID: c.ID, Action: code }, true)}
                      >
                        {code === "none"
                          ? t("None helped", "Hiçbiri faydalı olmadı")
                          : t(actions?.[code] || code, trAdvice[code] || code)}
                      </button>
                    ))}
                  </details>
                )}
              {c.Verified && (
                <p>
                  {c.Confirmed === "none"
                    ? t("None helped", "Hiçbiri faydalı olmadı")
                    : t(actions?.[c.Confirmed] || c.Confirmed, trAdvice[c.Confirmed] || c.Confirmed)}
                </p>
              )}
            </div>
          );
        })}
      </>
    );
  }
  const fresh = devices.filter((a) => a.Evidence && !a.Evidence.Stale);
  const warning = fresh.length !== devices.length && (
    <small className="sixwarn">
      {t("Missing or stale evidence", "Eksik veya eski kanıt")} · {devices.length - fresh.length}
    </small>
  );
  if (page === "desk-vault") {
    const rows = fresh.flatMap((a) =>
      Object.entries(a.Evidence?.Profiles || {}).map(([kind, value]) => ({ a, kind, value })),
    );
    const shown = rows.filter(
      (x) =>
        text([x.kind, x.a.Name, x.a.Site, x.value].join(" ")) &&
        (filter === "all" || (filter === "candidate") === x.value.startsWith("candidate:")),
    );
    return (
      <>
        <div className="sixgrid">
          {card(t("Profile mappings", "Profil eşleşmeleri"), rows.length)}
          {card(
            t("Review required", "İnceleme gerekli"),
            rows.filter((x) => !x.value.startsWith("candidate:")).length,
          )}
        </div>
        {access && (
          <div className="sixbox">
            <div className="sixline">
              <h3>HashiCorp Vault</h3>
              <span className="sixbadge">
                {view.VaultProbe
                  ? t("Access test passed", "Erişim testi geçti")
                  : t("Not verified", "Doğrulanmadı")}
              </span>
            </div>
            {!!view.VaultProbe && (
              <>
                <p>{stamp(view.VaultProbe)} · TLS · AppRole</p>
                <p>
                  Ansible · lab-primary-sql
                  <br />
                  {t("Monitor", "İzleme")} · lab-drc-ssh
                </p>
                <small>
                  {t(
                    "Synthetic credentials only. Cross-access denied. Device logins are untested.",
                    "Yalnız örnek kimlikler. Çapraz erişim reddedildi. Cihaz oturumu sınanmadı.",
                  )}
                </small>
              </>
            )}
          </div>
        )}
        {warning}
        <small>
          {t(
            "Suggested references only. Access has not been tested.",
            "Yalnız önerilen referanslar. Erişim sınanmadı.",
          )}
        </small>
        <details className="sixbox">
          <summary>{t("Inspect local vault status report", "Yerel kasa durum raporunu incele")}</summary>
          <Vault offline t={t} />
        </details>
        {tools([
          ["candidate", t("Candidates", "Adaylar")],
          ["review", t("Review", "İncele")],
        ])}
        <div className="sixbox">
          {!shown.length && empty}
          {shown.map(({ a, kind, value }) => (
            <div className="sixrow" key={a.ID + ":" + kind}>
              {jump(a)}
              <small>{kind.toUpperCase()}</small>
              {value.startsWith("candidate:") && decision("profile", a.ID, kind + "|" + value)}
              <span className="sixwarn">
                {value.startsWith("candidate:")
                  ? value.slice(10)
                  : value === "missing"
                    ? t("Missing", "Eksik")
                    : value === "ambiguous"
                      ? t("Multiple candidates", "Birden fazla aday")
                      : t("Review", "İncele")}
              </span>
            </div>
          ))}
        </div>
      </>
    );
  }
  if (page === "desk-auto") {
    const plans = fresh.flatMap((a) => (a.Evidence?.Plan ? [{ a, p: a.Evidence.Plan }] : []));
    const shown = plans.filter(
      ({ a, p }) =>
        (filter === "all" || filter === p.Status) && text([a.Name, a.Site, ...p.Controls].join(" ")),
    );
    return (
      <>
        <div className="sixgrid">
          {card(
            t("Ansible simulations", "Ansible simülasyonları"),
            plans.filter((x) => x.p.Status === "simulated").length,
          )}
          {card(
            t("Held or failed", "Bekleyen veya hatalı"),
            plans.filter((x) => x.p.Status !== "simulated").length,
          )}
        </div>
        {warning}
        <small>
          {t(
            "Isolated check mode. Expand a plan to review verification and rollback steps.",
            "İzole kontrol modu. Doğrulama ve geri dönüş adımları için planı açın.",
          )}
        </small>
        {tools(
          (["simulated", "review", "unsupported", "batch_failed"] as const).map((s) => [
            s,
            coverageStatus(s, t),
          ]),
        )}
        {!shown.length && empty}
        {shown.map(({ a, p }) => (
          <details className="sixbox" key={a.ID}>
            <summary>
              {site(a)} · {a.Name} · {p.Controls.join(", ")} · {coverageStatus(p.Status, t)}
            </summary>
            {p.Status === "simulated" &&
              decision("automation", a.ID, p.Controls.join(",") + "|" + (p.Solution || ""))}
            <CoverageResult plan={p} t={t} />
            {jump(a)}
          </details>
        ))}
      </>
    );
  }
  const shown = devices.filter(
    (a) =>
      text([a.Name, a.Site, a.Kind, a.Sources, ...(a.Evidence?.Services || [])].join(" ")) &&
      (filter === "all" || (filter === "review" ? !!a.Review : filter === a.Kind)),
  );
  return (
    <>
      <div className="sixgrid">
        {card(t("Discovered", "Keşfedilen"), devices.length)}
        {card(t("Identity review", "Kimlik incelemesi"), devices.filter((a) => a.Review).length)}
      </div>
      {warning}
      <small>
        {t("Synchronized inventory · no network scan", "Eşitlenen envanter · ağ taraması yapılmaz")}
      </small>
      {tools([
        ["review", t("Review required", "İnceleme gerekli")],
        ...Array.from(new Set(devices.map((a) => a.Kind))).map((k) => [k, k]),
      ])}
      {!shown.length && empty}
      {shown.map((a) => (
        <details className="sixbox" key={a.ID}>
          <summary>
            {site(a)} · {a.Name} · {kvText(a.Kind,t)} · {a.Sources} {a.Review && " · " + t("Review", "İncele")}
          </summary>
          <p>
            {t("Last seen", "Son görülme")} · {stamp(a.LastSeen)}
          </p>
          {a.Review && decision("discovery", a.ID, a.Site)}
          {a.Review && (
            <p className="sixwarn">
              {a.Review === "AD eşleşmedi" ? t("No AD match", "AD eşleşmedi") : a.Review}
            </p>
          )}
          <MonitoringTips assets={[a]} t={t} />
          <AssetCoverage e={a.Evidence} t={t} />
          {jump(a)}
        </details>
      ))}
    </>
  );
}

function OperationsDesk({ t, go, page }: { page: string; t: Translator; go: (page: string) => void }) {
  const [org, pick] = React.useState(0),
    [site, scope] = React.useState("all"),
    [query, search] = React.useState("");
  const [customers, list] = React.useState<ManagedCustomer[]>([]);
  const [snapshot, set] = React.useState<{
    view: PhysicalView;
    actions?: Labels;
    cases?: Incident[];
    rules?: number;
    at: number;
  }>();
  const store = React.useMemo(sessionDrafts, [org, snapshot?.view.Org]);
  const [selection, selectAsset] = React.useState({ page, id: "" });
  const selected = selection.page === page ? selection.id : "";
  const open = (id: string) => selectAsset({ page, id });
  React.useEffect(() => {
    selectAsset({ page, id: "" });
  }, [page]);
  const [bad, fail] = React.useState(false);
  const [tick, bump] = React.useState(0);
  React.useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const service = getBackendSrv();
        const p = await service.get<Portfolio>(base + "msp");
        if (!active) return;
        if (
          !Array.isArray(p.customers) ||
          !Number.isSafeInteger(p.at) ||
          Math.abs(Date.now() / 1000 - p.at) > 90
        )
          throw Error();
        list(p.customers);
        const id = (org ? p.customers.find((c) => c.Org === org) : p.customers[0])?.Org;
        if (!id || !Number.isSafeInteger(id)) throw Error();
        const view = await service.get<PhysicalView>(trialPath(id));
        if (!active) return;
        if (
          view.Org !== id ||
          !view.Telemetry ||
          !Array.isArray(view.Assets) ||
          view.Stale ||
          view.SourceStale
        )
          throw Error();
        const [events, ledger] = await Promise.allSettled([
          service.get<{ cases: Incident[]; actions?: Labels }>(base + "msp/servers/" + id + "/cases"),
          reviewRequest(id, { op: "list" }),
        ]);
        if (!active) return;
        const latest = new Map<number, ReviewEvent>();
        const reviews =
          ledger.status === "fulfilled" && Array.isArray(ledger.value?.events)
            ? ledger.value.events
            : undefined;
        for (const e of reviews || []) {
          if ((latest.get(e.id)?.version ?? -1) < e.version) latest.set(e.id, e);
        }
        set({
          view,
          actions: events.status === "fulfilled" ? events.value?.actions : undefined,
          cases:
            events.status === "fulfilled" && Array.isArray(events.value?.cases)
              ? events.value.cases
              : undefined,
          rules: reviews
            ? Array.from(latest.values()).filter((x) => x.state === "pending").length
            : undefined,
          at: Date.now(),
        });
        fail(false);
      } catch {
        if (active) {
          set(undefined);
          fail(true);
        }
      }
      if (active) timer = setTimeout(load, 30000);
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [org, tick]);
  const all = useAgentCoverage(page === "desk-operations" ? undefined : snapshot?.view);
  const devices = all.filter((a) => site === "all" || site === a.Site);
  const cases = snapshot?.cases?.filter((c) => site === "all" || site === c.Site);
  const match = (a: DiscoveredAsset) => cases?.filter((c) => c.Host === a.Name && c.Site === a.Site);
  const asset = devices.find((a) => a.ID === selected);
  const issue = (a: DiscoveredAsset) => Object.values(a.Evidence?.Checks || {}).includes("failed");
  const missing = (a: DiscoveredAsset) => Object.values(a.Evidence?.Checks || {}).includes("missing");
  const visible = devices
    .filter((a) => (a.Name + " " + a.Kind + " " + a.Site).toLowerCase().includes(query.toLowerCase().trim()))
    .sort(
      (a, b) =>
        (match(b)?.length || 0) - (match(a)?.length || 0) ||
        Number(issue(b)) - Number(issue(a)) ||
        a.Name.localeCompare(b.Name),
    );
  const heading = workspacePages(t).find((row) => row[0] === page)?.[1];
  return (
    <section className="ops6" aria-label={heading}>
      <style>{opsStyle}</style>
      <div className="sixline">
        <span className="sixbadge">
          ● {t("Lab · simulated devices", "Laboratuvar · örnek cihazlar")} · {"2.0.0-rc.1.1"}
        </span>
        <div className="sixg">
          <select
            aria-label={t("Customer", "Müşteri")}
            value={org || customers[0]?.Org || 0}
            onChange={(e) => {
              pick(+e.target.value);
              set(undefined);
              open("");
              search("");
              scope("all");
            }}
          >
            {customers.map((c) => (
              <option key={c.Org} value={c.Org}>
                {c.Name}
              </option>
            ))}
          </select>
          <button onClick={() => bump((x) => x + 1)}>{t("Refresh", "Yenile")}</button>
        </div>
      </div>
      {bad ? (
        <p role="alert">
          {t("Inventory unavailable or stale", "Envantere erişilemiyor veya envanter güncel değil")}
        </p>
      ) : !snapshot ? (
        <p role="status">{t("Loading…", "Yükleniyor…")}</p>
      ) : asset ? (
        <>
          <div className="sixline">
            <button onClick={() => open("")}>← {heading}</button>
            <small>{kvText(asset.Kind,t)}</small>
          </div>
          <DeviceSignals key={asset.ID} view={snapshot.view} asset={asset} t={t} />
        </>
      ) : (
        <>
          {page !== "desk-operations" && page !== "desk-config" && page !== "desk-setup" && page !== "desk-backup" && (
            <div className="sixline">
              <div className="sixg">
                {["all", "primary", "drc"].map((s) => (
                  <button
                    key={s}
                    aria-pressed={site === s}
                    onClick={() => {
                      scope(s);
                      search("");
                      open("");
                    }}
                  >
                    {s === "all" ? t("All sites", "İki saha") : s === "primary" ? "Primary" : "DRC"} ·{" "}
                    {all.filter((a) => s === "all" || a.Site === s).length}
                  </button>
                ))}
              </div>
              <small>
                {t("Updated", "Güncellendi")} {new Date(snapshot.at).toLocaleTimeString(t("en-GB", "tr-TR"))}
              </small>
            </div>
          )}
          {page !== "desk" ? (
            <WorkspaceModule
              key={page + ":" + snapshot.view.Org + ":" + site}
              page={page}
              view={{...snapshot.view,Assets:all}}
              devices={devices}
              cases={cases}
              actions={snapshot.actions}
              t={t}
              open={open}
              store={store}
            />
          ) : (
            <>
              <div className="sixline"><button onClick={()=>go("desk-setup")}>{t("First setup","İlk kurulum")} →</button></div>
              <div className="sixgrid">
                {[
                  [t("Devices", "Cihaz"), devices.length, "#80dcff"],
                  [t("Cases", "Vakalar"), cases?.length ?? "—", "#c2a9ff"],
                  [
                    t("Failed check¹", "Hatalı kontrol¹"),
                    devices.some((a) => a.Evidence?.Checks) ? devices.filter(issue).length : "—",
                    "#ff9494",
                  ],
                  [
                    t("Missing check¹", "Eksik kontrol¹"),
                    devices.some((a) => a.Evidence?.Checks) ? devices.filter(missing).length : "—",
                    "#f2c57c",
                  ],
                ].map(([label, value, color]) => (
                  <div className="sixbox" key={label}>
                    <small>{label}</small>
                    <b className="sixval" style={{ color: String(color) }}>
                      {value}
                    </b>
                  </div>
                ))}
              </div>
              <small>
                {t(
                  "¹ Devices with at least one affected check. Unknown or stale evidence",
                  "¹ En az bir kontrolü etkilenen cihazlar. Kanıtı eksik veya eski cihaz",
                )}{" "}
                ·{" "}
                {
                  devices.filter(
                    (a) =>
                      !a.Evidence ||
                      a.Evidence.Stale ||
                      !a.Evidence.Checks ||
                      Object.values(a.Evidence.Checks).includes("unknown"),
                  ).length
                }
              </small>
              <div className="sixg">
                <button onClick={() => go("msp")}>
                  {t("Case memory & inventory", "Vaka hafızası ve envanter")} ↗
                </button>
                <button onClick={() => go("topology")}>
                  {t("Topology & rules", "Topoloji ve kurallar")} · {snapshot.rules ?? "—"}{" "}
                  {t("pending across sites", "iki sahada bekleyen")} ↗
                </button>
              </div>
              <div className="sixbox">
                <div className="sixline">
                  <h3>{t("Device signals", "Cihaz ölçümleri")}</h3>
                  <input
                    aria-label={t("Search devices", "Cihaz ara")}
                    placeholder={t("Device or type", "Cihaz veya tür")}
                    value={query}
                    onChange={(e) => search(e.target.value)}
                  />
                </div>
                <small>
                  {t(
                    "Sorted by cases, then failed checks. Select a device for metrics and logs.",
                    "Önce vakası olanlar, ardından kontrolü başarısız olanlar. Metrik ve loglar için cihaz seçin.",
                  )}
                </small>
                <div style={{ maxHeight: 440, overflowY: "auto" }}>
                  {!visible.length && <p>{t("No matches", "Eşleşme yok")}</p>}
                  {visible.map((a) => (
                    <button key={a.ID} className="sixrow" onClick={() => open(a.ID)}>
                      <strong>{a.Name}</strong>
                      <small>
                        {a.Site === "primary" ? t("Primary","PROD") : "DRC"} · {kvText(a.Kind,t)}
                      </small>
                      <span className={issue(a) || missing(a) ? "sixwarn" : ""}>
                        {issue(a)
                          ? t("Check failed", "Kontrol hatası")
                          : missing(a)
                            ? t("Missing checks", "Eksik kontrol")
                            : !a.Evidence?.Checks || Object.values(a.Evidence.Checks).includes("unknown")
                              ? t("Unknown", "Bilinmiyor")
                              : t("Checked", "Kontrol edildi")}
                      </span>
                      <span>
                        {match(a)?.length ?? "—"} {t("cases", "vaka")} ›
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

function SiteInventory({
  view,
  t,
  mapStart,
}: {
  view: PhysicalView;
  t: Translator;
  mapStart?: boolean;
}) {
  const [traffic, showTraffic] = React.useState(!!mapStart && !!view.FlowLab);
  const [map, showMap] = React.useState(!!mapStart);
  const [detail, openAsset] = React.useState("");
  const [site, select] = React.useState("all");
  const [query, search] = React.useState("");
  const assets = useAgentCoverage(view);
  const [filter, setFilter] = React.useState("all");
  React.useEffect(() => {
    if (
      filter.startsWith("plan-") &&
      !assets.some(
        (a) =>
          (site === "all" || a.Site === site) &&
          a.Evidence?.Plan?.Status === filter.slice(5),
      )
    )
      setFilter("all");
  }, [assets, site, filter]);
  const issues = (a: DiscoveredAsset, status: string) =>
    status === "all" ||
    (status === "alternatives" && !!a.Evidence?.Plan?.Lab?.Alternative) ||
    (status === "archive" && !!a.Archived) ||
    (status === "measured" &&
      (!!a.History?.length || !!a.Evidence?.Plan?.Lab?.Checks?.length)) ||
    (status === "recovery" &&
      (!!a.ArchivedRollbacks ||
        !!a.History?.some(
          (r) => r.State === "rolled_back" || r.State === "rollback_failed",
        ) ||
        !!a.Evidence?.Plan?.Lab?.Checks?.some(
          (c) => c.Phase === "restored",
        ))) ||
    (status.startsWith("plan-") &&
      status.slice(5) === a.Evidence?.Plan?.Status) ||
    (status === "review"
      ? Object.values(a.Evidence?.Profiles ?? {}).some(
          (p) => !p.startsWith("candidate:"),
        )
      : (status === "unknown" && (!a.Evidence || a.Evidence.Stale)) ||
        Object.values(a.Evidence?.Checks ?? {}).includes(status));
  const when = (stamp: number) =>
    new Date(stamp * 1000).toLocaleString(t("en-GB", "tr-TR"));
  const visible = assets.filter(
    (a) =>
      (site === "all" || site === a.Site) &&
      issues(a, filter) &&
      [
        a.Name,
        kvText(a.Kind,t),
        a.Kind,
        a.Sources,
        a.ID,
        a.Evidence?.IP,
        ...(a.Evidence?.Services ?? []),
        ...Object.values(a.Evidence?.Profiles ?? {}),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const reviews: Record<string, string> = {
    "AD istisnası": "AD exception",
    "AD eşleşmedi": "AD match missing",
    "VM eşleşmedi": "VM match missing",
    "Kimlik çakışması": "Identity conflict",
    "Adres eşleşti · doğrula": "Address matched · review required",
    "VM adresi doğrulandı": "VM address confirmed",
  };
  if (traffic && view.FlowLab)
    return (
      <section>
        <div className="tools">
          <button
            onClick={() => {
              showTraffic(false);
              showMap(false);
              openAsset("");
            }}
          >
            ← {t("Device inventory", "Cihaz envanteri")}
          </button>
          <button
            onClick={() => {
              showTraffic(false);
              showMap(true);
              openAsset("");
            }}
          >
            {t("Inventory relationships", "Envanter ilişkileri")}
          </button>
        </div>
        <NamedTraffic
          view={view}
          t={t}
          inspect={(id) => {
            select("all");
            setFilter("all");
            search("");
            showMap(true);
            openAsset(id);
            showTraffic(false);
          }}
        />
      </section>
    );
  return (
    <section>
      {view.FlowLab && (
        <button className="kf-primary" onClick={() => showTraffic(true)}>
          {t("Akvorado flow map", "Akvorado akış haritası")}
        </button>
      )}
      {view.IncidentEnabled && <CustomerIncidents key={view.Org} org={view.Org} t={t} />}
      {assets.some((a) => a.Gate) && (
        <section>
          <h3>
            {t(
              "Autonomy and Permission Management",
              "Otonomi ve Yetki Yönetimi",
            )}{" "}
            · SQL
          </h3>
          {assets.map(
            (a) =>
              a.Gate && (
                <div key={a.ID}>
                  <strong>
                    {a.Name} · {a.Site==="primary"?t("Primary","PROD"):"DRC"}
                  </strong>
                  <CandidateGate gate={a.Gate} org={view.Org} t={t} />
                </div>
              ),
          )}
        </section>
      )}
      <p className={view.SourceStale ? "high" : "low"}>
        {view.SourceStale
          ? t("Source overdue", "Kaynak gecikti")
          : t("Source updated", "Kaynak güncellendi")}{" "}
        · {when(view.SourceAt!)}
      </p>
      <p className={view.Stale ? "high" : "low"}>
        {view.Stale
          ? t("Sync overdue", "Eşitleme gecikti")
          : t("Last sync", "Son eşitleme")}{" "}
        · {when(view.SyncedAt!)}
      </p>
      <div className="tools">
        {[
          ["all", t("All sites", "Tüm lokasyonlar")],
          ["primary", t("Primary","PROD")],
          ["drc", "DRC"],
        ].map(([key, label]) => (
          <button
            key={key}
            aria-pressed={site === key}
            onClick={() => select(key)}
          >
            {label +
              " (" +
              assets.filter((a) => key === "all" || a.Site === key).length +
              ")"}
          </button>
        ))}
        <select
          aria-label={t("Monitoring coverage", "İzleme kapsamı")}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          {["measured", "recovery", "archive", "alternatives"].includes(
            filter,
          ) && (
            <option value={filter}>
              {filter === "alternatives"
                ? t("Alternative simulations", "Alternatif simülasyonlar")
                : filter === "archive"
                  ? t("Archived devices", "Arşiv kaydı olan cihazlar")
                  : filter === "measured"
                    ? t("Service results", "Servis sonuçları")
                    : t("Rollback history", "Geri dönüş geçmişi")}
            </option>
          )}
          {filter.startsWith("plan-") && (
            <option value={filter}>
              {t("Ansible simulation", "Ansible simülasyonu")}
            </option>
          )}
          {[
            ["all", t("All devices", "Tüm cihazlar")],
            ["missing", t("Missing controls", "Eksik kontroller")],
            ["failed", t("Failed controls", "Başarısız kontroller")],
            ["unknown", t("No evidence", "Kanıt yok")],
            ["review", t("Review profiles", "Profilleri incele")],
          ].map(([value, label]) => (
            <option key={value} value={value}>
              {label} (
              {
                assets.filter(
                  (a) =>
                    (site === "all" || a.Site === site) && issues(a, value),
                ).length
              }
              )
            </option>
          ))}
        </select>
        <input
          aria-label={t("Find device", "Cihaz ara")}
          placeholder={t("Find device", "Cihaz ara")}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      <p>
        {t(
          "Discovered devices · No credential verification history",
          "Keşfedilen cihazlar · Kimlik doğrulama geçmişi yok",
        )}
      </p>
      {assets.some((a) => a.Evidence?.Plan) && (
        <div className="tools">
          <strong>{t("Ansible simulation", "Ansible simülasyonu")}</strong>
          {(
            ["simulated", "review", "batch_failed", "unsupported"] as const
          ).map((status) => {
            const count = assets.filter(
              (a) =>
                (site === "all" || a.Site === site) &&
                a.Evidence?.Plan?.Status === status,
            ).length;
            return count ? (
              <button
                key={status}
                aria-pressed={filter === "plan-" + status}
                onClick={() =>
                  setFilter(
                    filter === "plan-" + status ? "all" : "plan-" + status,
                  )
                }
              >
                {coverageStatus(status, t) + " (" + count + ")"}
              </button>
            ) : null;
          })}
        </div>
      )}
      {assets.some((a) => a.Archived || issues(a, "measured")) && (
        <div className="tools">
          <strong>{t("Lab interventions", "Laboratuvar müdahaleleri")}</strong>
          {[
            ["measured", t("Service results", "Servis sonuçları")],
            ["archive", t("Archived devices", "Arşiv kaydı olan cihazlar")],
            ["recovery", t("Rollback history", "Geri dönüş geçmişi")],
            ...(assets.some((a) => issues(a, "alternatives"))
              ? [
                  [
                    "alternatives",
                    t("Alternative simulations", "Alternatif simülasyonlar"),
                  ],
                ]
              : []),
          ].map(([id, title]) => (
            <button
              key={id}
              aria-pressed={filter === id}
              onClick={() => setFilter(filter === id ? "all" : id)}
            >
              {title +
                " (" +
                assets.filter(
                  (a) => (site === "all" || a.Site === site) && issues(a, id),
                ).length +
                ")"}
            </button>
          ))}
        </div>
      )}
      {!visible.length && (
        <p>{t("No matching devices", "Eşleşen cihaz yok")}</p>
      )}
      <div className="tools">
        <button
          aria-pressed={!map}
          onClick={() => {
            showMap(false);
            openAsset("");
          }}
        >
          {t("Cards", "Kartlar")}
        </button>
        <button
          aria-pressed={map}
          onClick={() => {
            showMap(true);
            openAsset("");
          }}
        >
          {t("Connection map", "Bağlantı haritası")}
        </button>
        {detail && (
          <button onClick={() => openAsset("")}>
            {t("Back to map", "Haritaya dön")}
          </button>
        )}
      </div>
      {map && !visible.some((a) => a.ID === detail) && visible.length > 0 ? (
        <FleetMap
          t={t}
          open={openAsset}
          nodes={visible.map((a) => ({
            id: a.ID,
            name: a.Name,
            site: a.Site === "primary" ? t("Primary","PROD") : "DRC",
            address: a.Evidence?.IP || "",
            service: kvServices(a.Evidence?.Services ?? [],t,a.Kind),
            tone: issues(a, "failed")
              ? "critical"
              : issues(a, "missing")
                ? "attention"
                : "unknown",
            status: kvText(a.Kind,t),
          }))}
        />
      ) : (
        <div className="kf-assets">
          {visible
            .filter((a) => !map || a.ID === detail)
            .map((a) => (
              <details key={a.ID} open={map || undefined}>
                <summary>
                  <FleetIcon /> {a.Name} ·{" "}
                  {a.Site === "primary" ? t("Primary","PROD") : "DRC"} · {kvText(a.Kind,t)}
                  {a.Evidence && (
                    <>
                      {" "}
                      {a.Evidence.IP ? " · "+a.Evidence.IP : ""} ·{" "}
                      {kvServices(a.Evidence.Services,t,a.Kind)}
                    </>
                  )}
                  {a.Evidence?.Plan && (
                    <span>
                      {" "}
                      ·{" "}
                      {a.Evidence.Plan.Lab
                        ? decisionLabel(a.Evidence.Plan.Lab.State, t)
                        : coverageStatus(a.Evidence.Plan.Status, t)}
                    </span>
                  )}
                  {issues(a, "missing") && (
                    <span> · {t("Missing", "Eksik")}</span>
                  )}
                  {issues(a, "failed") && (
                    <span className="high"> · {t("Failed", "Başarısız")}</span>
                  )}
                </summary>

                <DeviceCard asset={a} assets={assets} t={t}/>
                {view.Telemetry && !view.SourceStale && !view.Stale && <SignalButton view={view} asset={a} t={t}/>}
                {!!a.Advice?.length && <CaseAdvice items={a.Advice} t={t} />}
                {!!a.Archived ? (
                  <DeviceArchive
                    key={view.Org + "-" + a.ID}
                    asset={a}
                    org={view.Org}
                    t={t}
                  />
                ) : (
                  !!a.History?.length && (
                    <RunComparison runs={a.History} t={t} />
                  )
                )}
                <MonitoringTips assets={[a]} t={t} />
          <AssetCoverage e={a.Evidence} t={t} />
                <p>
                  {t("Discovery sources", "Keşif kaynakları")} ·{" "}
                  {a.Sources.split(",").join(", ")}
                </p>
                <p>
                  {t("First seen", "İlk görülme")} · {when(a.FirstSeen)}
                </p>
                <p>
                  {t("Last seen", "Son görülme")} · {when(a.LastSeen)}
                </p>
                {a.Review && (
                  <p>{t(reviews[a.Review] || "Review required", a.Review)}</p>
                )}
                <small>
                  {t("Source ID", "Kaynak kimliği")} · {a.ID}
                </small>
              </details>
            ))}
        </div>
      )}
    </section>
  );
}

function PublishedInventory({officeReview="",aiOnly=false,
  org,
  t,
  mapStart,
}: {
  org: number;
  t: Translator;
  mapStart?: boolean; aiOnly?:boolean; officeReview?:string;
}) {
  const [view, set] = React.useState<PhysicalView>();
  const [error, fail] = React.useState(false);
  React.useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const v = await getBackendSrv().get<PhysicalView>(trialPath(org));
        if (
          v.Org !== org ||
          v.Editable ||
          !v.SyncedAt ||
          !Array.isArray(v.Events) ||
          v.Events.some((e) => e.org !== org)
        )
          throw Error();
        if (active) {
          set(v);
          fail(false);
        }
      } catch {
        if (active) {
          set(undefined);
          fail(true);
        }
      }
      if (active) timer = setTimeout(poll, 5000);
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [org]);
  if (!view)
    return (
      <p role="status">
        {error
          ? t("Inventory unavailable", "Envantere erişilemiyor")
          : t("Loading…", "Yükleniyor…")}
      </p>
    );
  if(officeReview)return <OfficeReviews start={officeReview} view={view} t={t}/>;
  if(aiOnly)return view.Assets && !view.Stale && !view.SourceStale ? <CaseList assets={view.Assets} t={t}/> : <p>{t("Waiting for current inventory","Güncel envanter bekleniyor")}</p>;
  if (view.Assets)
    return <SiteInventory view={view} t={t} mapStart={mapStart} />;
  const rows = [...view.Events].reverse();
  const when = (ms: number) => new Date(ms).toLocaleString(t("en-GB", "tr-TR"));
  return (
    <section>
      <p role="status" className={view.Stale ? "high" : "low"}>
        {view.Stale
          ? t("Stale data", "Veri gecikti")
          : t("Last sync", "Son eşitleme")}{" "}
        · {when(view.SyncedAt! * 1000)}
      </p>
      {!rows.length && (
        <p>{t("No verification history", "Doğrulama geçmişi yok")}</p>
      )}
      {Array.from(new Set(rows.map((e) => e.address))).map((address) => {
        const checks = rows.filter((e) => e.address === address);
        const linked = checks.find((e) => e.state === "eligible");
        return (
          <details key={address}>
            <summary>
              {address} · {linked?.profile || t("Unverified", "Doğrulanmadı")} ·{" "}
              {when(checks[0].at)}
            </summary>
            {checks.map((e, i) => (
              <div className="line" key={i}>
                <span>{when(e.at)}</span>
                <span>{e.profile}</span>
                <strong>
                  {e.state === "eligible"
                    ? t("Verified", "Doğrulandı")
                    : e.state === "failed"
                      ? t("Failed", "Başarısız")
                      : t("Read back", "Okundu")}
                </strong>
              </div>
            ))}
          </details>
        );
      })}
    </section>
  );
}

function ModuleChecks({t}: {t: Translator}) {
  const [customers, list] = React.useState<ManagedCustomer[]>([]);
  const [org, select] = React.useState(0);
  const [tick, refresh] = React.useState(0);
  const [failed, error] = React.useState(false);
  const [result, show] = React.useState<(number | null)[]>([]);
  const [stamp, at] = React.useState(0);
  React.useEffect(() => {
    let active = true;
    async function inspect() {
      error(false);
      show([]);
      at(0);
      try {
        const portfolio = await getBackendSrv().get<Portfolio>(base+"msp");
        if (!active) return;
        if (!Array.isArray(portfolio.customers) || !Number.isSafeInteger(portfolio.at) ||
            Math.abs(Date.now()/1000-portfolio.at)>90) throw Error();
        list(portfolio.customers);
        const customer = org ? portfolio.customers.find(c=>c.Org===org) : portfolio.customers[0];
        if (!customer || !Number.isSafeInteger(customer.Org)) throw Error();
        const id=customer.Org;
        const url=base+"msp/servers/"+id+"/";
        const view=await getBackendSrv().get<PhysicalView>(url+"physical");
        if (!active) return;
        if (view.Org!==id || view.Stale || view.SourceStale || !Array.isArray(view.Assets)) throw Error();
        const checked=async (test:()=>Promise<number>)=>{
          try {return await test()} catch {return null}
        };
        const counts=await Promise.all([
          view.Assets.length,
          view.FlowLab ? checked(async()=>{
            const f=await getBackendSrv().get<CustomerFrame>(url+"flows");
            if(f.Org!==id || f.Revision!==view.Revision || !validWindow(f.Window) ||
               f.Window.end < Date.now()/1000-150 || f.Window.end > Date.now()/1000+10 ||
               f.Window.rows.some(r=>!Object.prototype.hasOwnProperty.call(f.IDs,r[3]) || !Object.prototype.hasOwnProperty.call(f.IDs,r[4]))) throw Error();
            return f.Window.rows.length;
          }) : null,
          view.IncidentEnabled ? checked(async()=>{
            const data=await getBackendSrv().get<{cases:Incident[]}>(url+"cases");
            if(!Array.isArray(data.cases)) throw Error();
            return data.cases.length;
          }) : null,
          view.ReviewEnabled ? checked(async()=>{
            const data=await reviewRequest(id,{op:"list"});
            if(!Array.isArray(data.events)) throw Error();
            return data.events.length;
          }) : null
        ]);
        if(active){show(counts);at(Date.now())}
      } catch {if(active) error(true)}
    }
    void inspect();
    return ()=>{active=false};
  },[org,tick]);
  const labels=[t("Inventory","Envanter"),t("Flow groups","Akış grupları"),t("Cases","Vakalar"),t("Rule history","Kural geçmişi")];
  return <section aria-live="polite">
    <p>Katvero {baseline.plugin} · {t("Read-only snapshot","Salt okunur anlık kontrol")} {stamp?new Date(stamp).toLocaleTimeString():""}</p>
    <select aria-label={t("Workspace","Müşteri")} value={org||customers[0]?.Org||0}
      onChange={e=>{show([]);at(0);select(Number(e.target.value))}}>
      {customers.map(c=><option key={c.Org} value={c.Org}>{c.Name}</option>)}
    </select>{" "}
    <button disabled={!failed && !stamp} onClick={()=>refresh(n=>n+1)}>{t("Check again","Tekrar kontrol et")}</button>
    {failed?<p role="alert">{t("Customer or current inventory unavailable.","Müşteri veya güncel envanter doğrulanamadı.")}</p>:
    <div style={{display:"grid",gap:12,margin:"20px 0",gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))"}}>
      {labels.map((label,i)=><div key={i} style={{border:"1px solid #365368",borderRadius:14,padding:18,background:"#122838",color:"#eef6ff"}}>
        <strong>{label}</strong>
        <div style={{fontSize:30,margin:"14px 0"}}>{result[i]??"—"}</div>
        <span style={{color:result[i]==null?"#ffd795":"#78e1bf"}}>{!stamp?t("Checking…","Kontrol ediliyor…"):result[i]==null?t("Not verified","Doğrulanamadı"):t("Readable","Okunabiliyor")}</span>
      </div>)}
    </div>}
    <p>{t("Counts reflect accessible records. No model calls, simulations, approvals or changes are triggered.",
      "Sayılar erişilebilen kayıtları gösterir. Bu kontrol modeli, simülasyonu veya onay sürecini çalıştırmaz. Ayarları değiştirmez.")}</p>
  </section>
}

function MSPCenter({
  t,
  published,
  section,
}: {
  t: Translator;
  published?: boolean;
  section: string;
}) {
  const [grid, showGrid] = React.useState(true);
  const [data, show] = React.useState<Portfolio>();
  const [busy, wait] = React.useState(false);
  const [error, fail] = React.useState(false);
  const [query, search] = React.useState("");
  const [filter, select] = React.useState("all");
  const [revision, bump] = React.useState(0);
  const colors = {
    critical: "#ff9595",
    attention: "#f6c575",
    unknown: "#becce1",
    healthy: "#78e1bf",
  };
  const labels: Labels = {
    critical: t("Critical", "Kritik"),
    attention: t("Attention", "İncelenmeli"),
    unknown: t("Unknown", "Bilinmiyor"),
    healthy: t("Healthy", "Sağlıklı"),
  };
  React.useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      wait(true);
      try {
        const res = await getBackendSrv().get<Portfolio>(base + "msp");
        if (
          !Number.isSafeInteger(res.at) ||
          Math.abs(Date.now() / 1000 - res.at) > 90 ||
          !Array.isArray(res.customers) ||
          res.customers.some(
            (r) =>
              !Object.prototype.hasOwnProperty.call(colors, r.Status) ||
              (r.Health && r.Org !== r.Health.Org),
          )
        )
          throw Error();
        if (active) {
          show(res);
          fail(false);
        }
      } catch {
        if (active) {
          show(undefined);
          fail(true);
        }
      } finally {
        if (active) {
          wait(false);
          timer = setTimeout(read, 30000);
        }
      }
    }
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [revision]);
  const rows = data?.customers || [];
  const profiles = responseCatalog(t);
  const count = (r: ManagedCustomer) =>
    Object.values(r.Stats?.Critical || {}).reduce((a, b) => a + b, 0);
  const pending = (r: ManagedCustomer) =>
    (r.Stats?.Pending || 0) + (r.Stats?.Approved || 0);
  const visible = rows.filter(
    (r) =>
      (r.Name + " #" + r.Org)
        .toLowerCase()
        .includes(query.trim().toLowerCase()) &&
      (filter === "all" ||
        filter === r.Status ||
        (filter === "pending" && pending(r) > 0) ||
        (filter === "breach" && breach(r))),
  );
  function breach(r: ManagedCustomer) {
    const h = r.Health;
    return !!(r.Stats?.Missed || h?.RPOExceeded || h?.RTOExceeded);
  }
  const span = (n: number) =>
    n < 0
      ? "—"
      : n < 60
        ? n + t("s", " sn")
        : n < 3600
          ? Math.floor(n / 60) +
            t("m", " dk") +
            (n % 60 ? " " + (n % 60) + t("s", " sn") : "")
          : Math.floor(n / 3600) +
            t("h", " sa") +
            " " +
            Math.floor((n % 3600) / 60) +
            t("m", " dk");
  const ago = (stamp: number) =>
    stamp ? span(Math.max(0, (data?.at || 0) - stamp)) : "—";
  const percent = (a: number, b: number) =>
    b ? Math.round((a / b) * 100) + "%" : "—";
  const [selected, focusCustomer] = React.useState<number>();
  const customer = rows.find((r) => r.Org === selected);
  const factors: Labels = {
    critical: t("Critical cases", "Kritik vakalar"),
    late: t("Late response", "Geciken yanıt"),
    due: t("Last quarter of SLA", "SLA süresinin son çeyreği"),
    history: t("Previous or current breach", "Son 30 günde ihlal"),
    pause: t("Paused queue", "Duran kuyruk"),
    plans: t("Plans to review", "İncelenecek planlar"),
    service: t("Service issue", "Servis sorunu"),
    backup: t("Backup alert", "Yedek uyarısı"),
    proof: t("Missing backup or drill", "Yedek veya prova kaydı eksik"),
    capacity: t("Full within 30 days", "30 gün içinde dolum"),
  };
  const [kind, scenario] = React.useState("disk");
  const [targets, pick] = React.useState<number[]>([]);
  const [running, run] = React.useState(false);
  const [result, report] = React.useState<string>("");
  const eligible = rows.filter((r) => r.Insight?.Checks?.includes(kind));
  const chosen = eligible.filter((r) => targets.includes(r.Org));
  async function check() {
    if (
      !chosen.length ||
      chosen.length > 5 ||
      running ||
      chosen.length !== targets.length
    )
      return;
    run(true);
    report("");
    try {
      const answer = (await getBackendSrv().post(
        base + "msp/check/" + kind + "/" + chosen.map((r) => r.Org).join("-"),
        {},
      )) as Record<string, string>;
      report(
        chosen
          .map(
            (r) =>
              r.Name +
              " · " +
              (answer[r.Org] === "checked"
                ? t("Checked", "Doğrulandı")
                : answer[r.Org] === "blocked"
                  ? t("Blocked", "Engellendi")
                  : t("Failed", "Başarısız")),
          )
          .join("  /  "),
      );
    } catch {
      report(
        t(
          "Check failed. Refresh permissions.",
          "Simülasyon başarısız. Yetkileri yenileyin.",
        ),
      );
    } finally {
      run(false);
    }
  }
  const batch = rows.some((r) => r.Insight?.Checks?.length) && (
    <details style={{ margin: "16px 0" }}>
      <summary style={{ cursor: "pointer", color: "#8deacb" }}>
        {t("Ansible · Batch simulation", "Ansible · Toplu simülasyon")}
      </summary>
      <div className="tools">
        <select
          aria-label={t("Scenario", "Senaryo")}
          disabled={running}
          value={kind}
          onChange={(e) => {
            scenario(e.target.value);
            pick([]);
            report("");
          }}
        >
          {Object.entries(profiles)
            .filter(
              ([k]) =>
                rows.some((r) => r.Insight?.Checks?.includes(k)) || k === kind,
            )
            .map(([k, v]) => (
              <option key={k} value={k}>
                {v.name}
              </option>
            ))}
        </select>
        {eligible.map((r) => (
          <label key={r.Org}>
            <input
              type="checkbox"
              disabled={
                running || (!targets.includes(r.Org) && chosen.length >= 5)
              }
              checked={targets.includes(r.Org)}
              onChange={() => {
                pick([
                  ...chosen.filter((c) => c !== r).map((c) => c.Org),
                  ...(targets.includes(r.Org) ? [] : [r.Org]),
                ]);
                report("");
              }}
            />
            {r.Name}
          </label>
        ))}
        <button
          disabled={
            running || !chosen.length || chosen.length !== targets.length
          }
          onClick={check}
        >
          {running
            ? t("Checking…", "Kontrol ediliyor…")
            : t("Simulate", "Simüle et")}
        </button>
      </div>
      <small>
        {t(
          "Up to five authorized lab fixtures. No deployment.",
          "En fazla beş yetkili test ortamında yalnızca plan kontrolü yapılır.",
        )}
      </small>
      <p role="status">{result}</p>
    </details>
  );
  function details(r: ManagedCustomer) {
    const a = r.Insight,
      f = r.Health?.Capacity;
    const s = r.Stats,
      h = r.Health;
    const due = s?.OldestUnanswered
      ? s.OldestUnanswered + r.SLA - data!.at
      : null;
    const line = (title: string, value: React.ReactNode) => (
      <div
        className="line"
        style={{ padding: "7px 0", borderBottom: "1px solid #284159" }}
      >
        <small>{title}</small>
        <strong>{value}</strong>
      </div>
    );
    const status = (ok?: boolean) =>
      ok == null ? (
        "—"
      ) : ok ? (
        <span className="low">{t("Available", "Erişilebilir")}</span>
      ) : (
        <span className="high">{t("Check", "Kontrol gerekli")}</span>
      );
    return (
      <section aria-label={r.Name}>
        <div className="line">
          <button onClick={() => focusCustomer(undefined)}>
            ← {t("All customers", "Tüm müşteriler")}
          </button>
          <span style={{ color: colors[r.Status] }}>● {labels[r.Status]}</span>
        </div>
        <h2 style={{ marginTop: 20 }}>
          {r.Name}{" "}
          <small>
            #{r.Org} · {t("Customer details", "Müşteri detayları")}
          </small>
        </h2>
        <DeviceInventory
          mapStart={section === "topology"}
          customer={r.Name}
          key={r.Org}
          org={r.Org}
          t={t}
        />
        <div
          className="flow"
          style={{
            gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,300px),1fr))",
          }}
        >
          {a && (
            <article>
              <h3>{t("Operational risk", "Operasyonel risk")}</h3>
              <b style={{ color: "#ffd08b" }}>{a.Risk ?? "—"} / 100</b>
              {a.Factors?.map((f) => (
                <div key={f.Code}>
                  {line(factors[f.Code] || f.Code, "+" + f.Points)}
                </div>
              ))}
              <small>
                {t(
                  "Rule-based score, capped at 100",
                  "Kural tabanlı puan, üst sınır 100",
                )}
              </small>
            </article>
          )}
          <article>
            <h3>{t("Disk forecast", "Disk tahmini")}</h3>
            {f ? (
              <>
                {line(t("Usage", "Kullanım"), f.Used + "%")}
                {line(t("Daily change (pp)", "Günlük değişim (puan)"), f.Daily)}
                {line(
                  t("Estimated full", "Tahmini dolum"),
                  f.Days == null
                    ? t("No growth", "Artış yok")
                    : f.Days + t(" days", " gün"),
                )}
                <small>
                  {f.Samples}{" "}
                  {t(
                    "daily observations · linear trend",
                    "günlük ölçüm · doğrusal eğilim",
                  )}
                </small>
              </>
            ) : (
              t("Insufficient data", "Yetersiz veri")
            )}
          </article>
          {a && (
            <article>
              <h3>{a.Brand || r.Name}</h3>
              {line(t("Lab package", "Laboratuvar paketi"), a.Package)}
              {line(
                t("Valid until", "Geçerlilik sonu"),
                new Date(a.Until * 1000).toLocaleDateString(
                  t("en-GB", "tr-TR"),
                ),
              )}
              {line(
                t("Plan access", "Plan erişimi"),
                a.Until <= data!.at
                  ? t("Expired", "Süresi doldu")
                  : a.Checks?.length
                    ? t("Simulation", "Simülasyon")
                    : t("Read only", "Salt okunur"),
              )}
              {s &&
                h &&
                [7, 30].map((days) => {
                  const p = days === 7 ? s.Week : s;
                  if (!p) return null;
                  const hits = p.Hits + (days === 7 ? h.WeekHits : h.Hits),
                    votes =
                      p.Reviews + (days === 7 ? h.WeekReviews : h.Reviews);
                  const content = [
                    (a.Brand || r.Name) +
                      " · " +
                      r.Name +
                      " · " +
                      days +
                      t(" days", " gün"),
                    new Date(data!.at * 1000).toISOString(),
                    t("Risk", "Risk") + " " + (a.Risk ?? "—") + "/100",
                    "SLA " +
                      percent(p.Met, p.Met + p.Missed) +
                      " (" +
                      p.Met +
                      "/" +
                      (p.Met + p.Missed) +
                      ")",
                    "AI " +
                      percent(hits, votes) +
                      " (" +
                      hits +
                      "/" +
                      votes +
                      ")",
                    t("Current snapshot", "Anlık durum"),
                    labels[r.Status],
                    t("Critical cases", "Kritik vaka") + " " + count(r),
                    t("Waiting", "Bekleyen") + " " + pending(r),
                    "RPO " + span(h.Age) + " / " + span(h.RPO),
                    "RTO " +
                      (h.LastDrill ? span(h.Duration) : "—") +
                      " / " +
                      span(h.RTO),
                  ].join("\n");
                  return (
                    <a
                      key={days}
                      download={"katvero-" + r.Org + "-" + days + "d.txt"}
                      href={
                        "data:text/plain;charset=utf-8," +
                        encodeURIComponent(content)
                      }
                    >
                      {days + t("-day report", " günlük rapor")} ↓
                    </a>
                  );
                })}
            </article>
          )}
          <article>
            <h3>{t("Critical cases", "Kritik vakalar")}</h3>
            {s
              ? count(r)
                ? Object.entries(s.Critical).map(([k, n]) => (
                    <div key={k}>
                      {line(profiles[k as ResponseKey]?.name || k, n)}
                    </div>
                  ))
                : t("None", "Yok")
              : "—"}
            {line(
              t("Oldest case age", "En eski vaka yaşı"),
              ago(s?.Oldest || 0),
            )}
            {s?.Critical.disk && (
              <p>
                {t(
                  "Compare volume usage and recent growth. Check backup integrity before planning expansion.",
                  "Birim kullanımını ve son büyümeyi karşılaştırın. Genişletme planından önce yedek bütünlüğünü kontrol edin.",
                )}
              </p>
            )}
          </article>
          <article>
            <h3>{t("Response SLA", "Yanıt SLA")}</h3>
            {line(t("Target", "Hedef"), span(r.SLA))}
            {line(t("Awaiting response", "Yanıt bekliyor"), s?.Awaiting ?? "—")}
            {line(
              due !== null && due < 0
                ? t("Overdue", "Gecikme")
                : t("Remaining", "Kalan süre"),
              due === null ? "—" : span(Math.abs(due)),
            )}
            {line(
              t("Met / missed · 30 days", "Karşılanan / aşılan · 30 gün"),
              s ? s.Met + " / " + s.Missed : "—",
            )}
          </article>
          <article>
            <h3>{t("Service checks", "Servis kontrolleri")}</h3>
            {line("LLM", status(h?.Model))}
            {line(t("Case memory", "Vaka hafızası"), status(h?.Memory))}
            {line("Ansible", status(h?.Ansible))}
            {line(
              t("AI matches · 30 days", "AI isabeti · 30 gün"),
              s && h ? h.Hits + s.Hits + " / " + (h.Reviews + s.Reviews) : "—",
            )}
          </article>
          <article>
            <h3>{t("Interventions", "Müdahaleler")}</h3>
            {line(
              t("Queue", "Kuyruk"),
              s
                ? s.Paused
                  ? t("Paused", "Duraklatıldı")
                  : t("Active", "Aktif")
                : "—",
            )}
            {line(
              t("Queued / running", "Sırada / çalışıyor"),
              s ? s.Queue + " / " + s.Running : "—",
            )}
            {line(
              t("Needs approval / ready", "Onay bekliyor / hazır"),
              s ? s.Pending + " / " + s.Approved : "—",
            )}
            {line(t("Expired", "Süresi doldu"), s?.Expired ?? "—")}
            {line(
              t("Oldest plan age", "En eski plan yaşı"),
              ago(s?.OldestPlan || 0),
            )}
          </article>
          <article>
            <h3>{t("Recovery", "Kurtarma")}</h3>
            {line(
              t("Copy age / RPO", "Kopya yaşı / RPO"),
              h ? span(h.Age) + " / " + span(h.RPO) : "—",
            )}
            {line(
              t("Drill / RTO", "Prova / RTO"),
              h
                ? (h.LastDrill || h.Drilling ? span(h.Duration) : "—") +
                    " / " +
                    span(h.RTO)
                : "—",
            )}
            {line(
              t("Last successful drill", "Son başarılı prova"),
              h?.LastDrill
                ? new Date(h.LastDrill * 1000).toLocaleString(
                    t("en-GB", "tr-TR"),
                  )
                : t("No evidence", "Kayıt yok"),
            )}
            {line(t("Backup alerts", "Yedek uyarıları"), h?.Alerts ?? "—")}
          </article>
        </div>
      </section>
    );
  }
  const summary = [
    [t("Customers", "Müşteri"), rows.length],
    [
      t("Critical cases", "Kritik vaka"),
      rows.reduce((n, r) => n + count(r), 0),
    ],
    [
      t("Waiting for action", "Müdahale bekleyen"),
      rows.reduce((n, r) => n + pending(r), 0),
    ],
    [
      t("Customers over target", "Hedefi aşan müşteri"),
      rows.filter(breach).length,
    ],
    [
      t("Incomplete data", "Eksik veri"),
      rows.filter((r) => !r.Stats || !r.Health).length,
    ],
  ];
  if (data?.inventoryOnly) {
    const current = customer ?? rows[0];
    return (
      <article>
        <div className="line">
          <h2>{t("Customer inventory", "Müşteri envanteri")}</h2>
          <button disabled={busy} onClick={() => bump((n) => n + 1)}>
            {t("Refresh inventory", "Envanteri yenile")}
          </button>
        </div>
        <p>
          {t(
            "Read-only · Checks for changes every 5 seconds.",
            "Salt okunur · Değişiklikler 5 saniyede bir kontrol edilir.",
          )}
        </p>
        <div className="tools">
          {rows.map((r) => (
            <button
              key={r.Org}
              aria-pressed={r.Org === current?.Org}
              onClick={() => focusCustomer(r.Org)}
            >
              {r.Name}
            </button>
          ))}
        </div>
        {current && published && (
          <PublishedInventory
            mapStart={section === "topology"}
            key={current.Org + "-" + revision}
            org={current.Org}
            t={t}
          />
        )}
        {current && !published && (
          <OfflineCustomerRecords
            key={current.Org + "-" + revision}
            org={current.Org}
            t={t}
          />
        )}
      </article>
    );
  }
  return (
    <>
      <div className="line">
        <small>
          {t(
            "Lab · Refreshes every 30 seconds",
            "30 saniyede bir yenilenir",
          )}{" "}
          {data &&
            " · " +
              new Date(data.at * 1000).toLocaleTimeString(t("en-GB", "tr-TR"))}
        </small>
        <button disabled={busy} onClick={() => bump((n) => n + 1)}>
          {t("Refresh portfolio", "Müşterileri yenile")}
        </button>
      </div>
      {error && (
        <p role="alert">
          {t(
            "Current data unavailable. Check access and connectivity.",
            "Güncel veri alınamadı. Yetkiyi ve bağlantıyı kontrol edin.",
          )}
        </p>
      )}
      {!data && busy && (
        <p role="status">
          {t("Checking customers…", "Müşteriler kontrol ediliyor…")}
        </p>
      )}
      {customer && details(customer)}

      {data && !customer && (
        <>
          <div className="totals">
            {summary.map(([label, value], i) => (
              <article key={label}>
                <small>{label}</small>
                <b
                  style={{
                    color: i === 1 && value ? colors.critical : "#e4edf7",
                  }}
                >
                  {value}
                </b>
              </article>
            ))}
          </div>
          {rows.some((r) => !r.Stats || !r.Health) && (
            <p role="alert">
              {t(
                "Totals cover available data only.",
                "Toplamlara yalnızca erişilebilen veriler dahildir.",
              )}
            </p>
          )}
          <div className="tools">
            <input
              aria-label={t("Find customer", "Müşteri ara")}
              placeholder={t("Customer name or #ID", "Müşteri adı veya #ID")}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <select
              aria-label={t("Filter customers", "Müşterileri filtrele")}
              value={filter}
              onChange={(e) => select(e.target.value)}
            >
              {Object.entries({
                all: t("All customers", "Tüm müşteriler"),
                ...labels,
                pending: t("Waiting for action", "Müdahale bekleyen"),
                breach: t("Target breached", "Hedef aşıldı"),
              }).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <small>
              {visible.length} / {rows.length}
            </small>
          </div>
          <div className="tools">
            <button aria-pressed={grid} onClick={() => showGrid(true)}>
              {t("Customer cards", "Müşteri kartları")}
            </button>
            <button aria-pressed={!grid} onClick={() => showGrid(false)}>
              {t("SLA table", "SLA tablosu")}
            </button>
          </div>
          {!visible.length ? (
            <p>{t("No matching customers", "Eşleşen müşteri yok")}</p>
          ) : grid ? (
            <div className="kf-grid">
              {visible.map((r) => {
                const s = r.Stats,
                  h = r.Health;
                return (
                  <article key={r.Org}>
                    <div className="kf-line">
                      <div className="kf-name">
                        <FleetIcon kind="site" />
                        <button onClick={() => focusCustomer(r.Org)}>
                          {r.Name} →
                        </button>
                      </div>
                      <span className="kf-pill">
                        <i data-tone={r.Status} />
                        {labels[r.Status]}
                      </span>
                    </div>
                    <div className="kf-info">
                      <div>
                        <small>{t("Critical", "Kritik")}</small>
                        <strong>{s ? count(r) : "—"}</strong>
                      </div>
                      <div>
                        <small>{t("Pending", "Bekleyen")}</small>
                        <strong>{s ? pending(r) : "—"}</strong>
                      </div>
                      <div>
                        <small>AI</small>
                        <strong>
                          {percent(
                            (h?.Hits || 0) + (s?.Hits || 0),
                            (h?.Reviews || 0) + (s?.Reviews || 0),
                          )}
                        </strong>
                      </div>
                    </div>
                    <div className="kf-line">
                      <small>
                        SLA · {s ? percent(s.Met, s.Met + s.Missed) : "—"}
                      </small>
                      <small className={breach(r) ? "medium" : ""}>
                        {h
                          ? "RPO " + span(h.Age) + " · RTO " + span(h.Duration)
                          : t("No health data", "Sağlık verisi yok")}
                      </small>
                    </div>
                    {section === "topology" && (
                      <button onClick={() => focusCustomer(r.Org)}>
                        {t("Show map", "Haritayı göster")}
                      </button>
                    )}
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="wrap">
              <table
                style={{ minWidth: 890, fontVariantNumeric: "tabular-nums" }}
              >
                <thead>
                  <tr>
                    {[
                      t("Customer", "Müşteri"),
                      t("Cases", "Vakalar"),
                      t("Response SLA", "Yanıt SLA"),
                      "RPO",
                      "RTO",
                      t("AI match", "AI isabeti"),
                      t("Interventions", "Müdahaleler"),
                    ].map((k) => (
                      <th key={k}>{k}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((r) => {
                    const s = r.Stats,
                      h = r.Health;
                    const misses = h
                      ? [
                          !h.Model && "LLM",
                          !h.Memory && t("Memory", "Hafıza"),
                          !h.Ansible && "Ansible",
                        ]
                          .filter(Boolean)
                          .join(", ")
                      : t("Worker unknown", "İşleyici belirsiz");
                    const hits = (h?.Hits || 0) + (s?.Hits || 0),
                      reviews = (h?.Reviews || 0) + (s?.Reviews || 0);
                    const due = s?.OldestUnanswered
                      ? r.SLA + s.OldestUnanswered - data.at
                      : null;
                    return (
                      <tr key={r.Org}>
                        <td>
                          <button
                            style={{ color: "#8deacb" }}
                            onClick={() => focusCustomer(r.Org)}
                          >
                            {r.Name} →
                          </button>
                          <br />
                          <span style={{ color: colors[r.Status] }}>
                            ● {labels[r.Status]}
                          </span>
                          {r.Insight && (
                            <small>Risk · {r.Insight.Risk ?? "—"}/100</small>
                          )}
                          {misses && (
                            <div>
                              <small>
                                {misses} · {t("unverified", "doğrulanamadı")}
                              </small>
                            </div>
                          )}
                          {s?.Paused && (
                            <div>{t("Queue paused", "Kuyruk durdu")}</div>
                          )}
                          {!!h?.Alerts && (
                            <div>
                              {t("Backup alerts", "Yedek uyarısı")} · {h.Alerts}
                            </div>
                          )}
                        </td>
                        <td>
                          {s ? (
                            <>
                              {Object.entries(s.Critical).map(([k, n]) => (
                                <div key={k}>
                                  {profiles[k as ResponseKey]?.name || k} × {n}
                                </div>
                              ))}
                              {count(r) ? (
                                <small>
                                  {t("Oldest", "En eski")} · {ago(s.Oldest)}
                                </small>
                              ) : (
                                t("None", "Yok")
                              )}
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          {span(r.SLA)}
                          <br />
                          {s && (
                            <>
                              <small>
                                {percent(s.Met, s.Met + s.Missed)} · {s.Met}/
                                {s.Met + s.Missed}
                              </small>
                              {!!s.Awaiting && (
                                <div>
                                  {t("Due", "Yanıt bekliyor")} · {s.Awaiting}
                                </div>
                              )}
                              {due !== null && (
                                <div
                                  style={{
                                    color:
                                      due < 0
                                        ? colors.critical
                                        : colors.attention,
                                  }}
                                >
                                  {span(Math.abs(due))}{" "}
                                  {due < 0
                                    ? t("late", "gecikti")
                                    : t("left", "kaldı")}
                                </div>
                              )}
                            </>
                          )}
                        </td>
                        <td
                          style={{
                            color: h?.RPOExceeded ? colors.critical : undefined,
                          }}
                        >
                          {h?.RPOExceeded && h.Age < 0
                            ? t("Missing copy", "Kopya eksik")
                            : h
                              ? span(h.Age)
                              : "—"}
                          <br />
                          <small>
                            {h?.RPO
                              ? "/ " + span(h.RPO)
                              : h
                                ? t("No target", "Hedef yok")
                                : "—"}
                          </small>
                        </td>
                        <td
                          style={{
                            color: h?.RTOExceeded ? colors.critical : undefined,
                          }}
                        >
                          {h?.Drilling && t("Running · ", "Sürüyor · ")}
                          {h?.LastDrill || h?.Drilling || h?.Duration
                            ? span(h.Duration)
                            : "—"}
                          <br />
                          <small>
                            {h?.RTO
                              ? "/ " + span(h.RTO)
                              : h
                                ? t("No target", "Hedef yok")
                                : "—"}
                          </small>
                          {!!h?.LastDrill && (
                            <div>
                              <small>
                                {t("Success", "Başarı")} ·{" "}
                                {new Date(
                                  h.LastDrill * 1000,
                                ).toLocaleDateString(t("en-GB", "tr-TR"))}
                              </small>
                            </div>
                          )}
                        </td>
                        <td>
                          {s && h ? (
                            <>
                              {percent(hits, reviews)}
                              <br />
                              <small>
                                {hits} / {reviews}
                              </small>
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          {s ? (
                            <>
                              {t("Approval", "Onay")} · {s.Pending}
                              <br />
                              {t("Start", "Başlatma")} · {s.Approved}
                              <br />
                              <small>
                                {t("Queue", "Kuyruk")} {s.Queue} ·{" "}
                                {t("Running", "Çalışan")} {s.Running}
                              </small>
                              {!!s.Expired && (
                                <div>
                                  {t("Expired", "Süresi doldu")} · {s.Expired}
                                </div>
                              )}
                              {!!s.OldestPlan && (
                                <div>
                                  <small>
                                    {t("Oldest", "En eski")} ·{" "}
                                    {ago(s.OldestPlan)}
                                  </small>
                                </div>
                              )}
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {batch}
          <small>
            {t(
              "30 days · SLA measures first decision or automatic start. AI match counts reviewed first recommendations, excluding retrospective advice. RPO and RTO show copy age and drill duration against targets. A dash means insufficient evidence.",
              "30 gün · SLA ilk karar veya otomatik başlatmaya kadar geçen süreyi ölçer. AI isabeti operatörün değerlendirdiği ilk önerileri kapsar. Geriye dönük öneriler hariçtir. RPO ve RTO, kopya yaşını ve prova süresini hedeflerle karşılaştırır. Çizgi, veri yetersizliğini gösterir.",
            )}
          </small>
        </>
      )}
    </>
  );
}

type Board = {
  tenantPlan?: import('./infrastructure').Plan;
  telemetry?: boolean;
  inventoryOnly?: boolean;
  msp?: boolean;
  organization?: OrganizationInfo;
  labPerformance?: boolean;
  role: string;
  reviews: Review[];
};
const layout = `
.kat .kvservers{border-block:1px solid #294259;margin:16px 0;padding:16px 0}
.kat .kvmodal{color:#e4edf7;background:#101f30;border:1px solid #38536d;border-radius:18px;box-shadow:0 24px 80px #0009;padding:24px;width:min(550px,94vw);max-height:90vh;margin:auto;overflow:auto}
.kat .kvmodal::backdrop{background:#050c18bd;backdrop-filter:blur(4px)}
.kat .kvmodal h2{font-size:22px;margin:12px 0 20px}
.kat .kvservers input,.kat .kvmodal select{padding:10px 12px;border:1px solid #3a526b;background:#091726;border-radius:8px;color:#edf6ff;font:inherit;min-width:0}
.kat .kvservers .kvfield input,.kat .kvmodal select{width:100%}
.kat .kvsteps,.kat .kvcols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:12px}
.kat .kvcols{grid-template-columns:repeat(auto-fit,minmax(155px,1fr));margin:0}
.kat .kvsteps span{font-size:13px;color:#aac1d7;border-bottom:3px solid #2f475e;padding:0 0 8px}
.kat .kvsteps [aria-current]{border-color:#54e0bf;color:#87f1d5}
.kat .kvtags,.kat .kvrow,.kat .kvrow>div:last-child{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.kat .kvtags{margin:8px 0;max-height:130px;overflow:auto}
.kat .kvtags span,.kat .kvtags button{font-size:12px;padding:4px 10px;border-radius:20px}
.kat .kvtags span{color:#a9e9ea;background:#183d49}
.kat .kvsummary{overflow-wrap:anywhere;padding:10px 0}
.kat .kvrow{justify-content:space-between;border-top:1px solid #294259;padding:10px 0}
.kat .kvrow>div{min-width:0}
.kat .kvmodal .tools{justify-content:space-between;border-top:1px solid #294259;padding-top:16px;margin-bottom:0}

.kat{color:#e4edf7;font:14px/1.55 system-ui}.kat button,.kat select{color:#dce7ef;background:#102536;border:1px solid #30495a;border-radius:8px;padding:8px 14px;font:inherit;cursor:pointer}
.kat nav,.kat .tools{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:18px 0}
.kat .active,.kat button:hover{background:#94f4d7;color:#102337}.kat button:disabled{opacity:.5}
.kat .totals,.kat .flow{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin:20px 0}
.kat article{padding:16px;border:1px solid #284159;border-radius:12px;background:#102032}
.kat article b{display:block;font-size:27px}.kat article h3{font-size:16px;margin:10px 0;color:#e6eff9}
.kat small{display:block;color:#a3b9d0;font-size:12px}.kat .high,.kat .blocked,.kat .rejected{color:#ff948a}
.kat .medium,.kat .waiting,.kat .pending{color:#ffcd80}.kat .low,.kat .aligned,.kat .approved,.kat a{color:#8deacb}
.kat .wrap{overflow-x:auto}.kat table{width:100%;text-align:left;border-collapse:collapse}.kat th,.kat td{padding:13px 9px;border-bottom:1px solid #294258}.kat th{color:#a8bdd0}
.kat .bar{margin-top:6px;display:flex;background:#26374a;height:5px;border-radius:4px;overflow:hidden;min-width:75px}
.kat p{max-width:94ch}.kat a{display:inline-block;margin:10px 20px 10px 0}
.kat{--ink:#0A1320;--mint:#54E0BF;background:var(--ink);border:1px solid #25374b;display:grid;grid-template-columns:218px minmax(0,1fr);min-height:620px;border-radius:18px;overflow:hidden;container-type:inline-size}
.kat *{box-sizing:border-box}.kat nav{display:flex;align-items:stretch;flex-direction:column;justify-content:flex-start;gap:5px;margin:0;background:#0f1d2e;padding:24px 14px;border-right:1px solid #213247}
.kat nav button{display:flex;gap:11px;align-items:center;text-align:left;background:transparent;color:#bed0e3;border-color:transparent;padding:11px}
.kat nav button.active,.kat nav button:hover{background:#17373d;color:var(--mint)}
.kat button:focus-visible,.kat a:focus-visible{outline:3px solid #80adff;outline-offset:2px}
.kat nav .kvlang{color:#54e0bf;padding:4px 12px;font-weight:600}.kat .kvchecks{display:grid;grid-template-columns:1fr 1fr;column-gap:26px}.kat .kvtest .kvpair{font-size:13px}.kat .kvtest td,.kat .kvtest th{white-space:nowrap;font-size:13px}.kat .kvtest select{max-width:100%}.kat .kvtest input{width:180px}
@container(max-width:950px){.kat .kvchecks{grid-template-columns:1fr}}
.kat .kvrevision{margin:12px 0;padding:12px;border:1px solid #294359;border-radius:10px}.kat .kvrevision p{font-size:13px}.kat .kvconfig{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:18px;align-items:start}
.kat .kvconfig article{min-width:0;padding:22px}.kat .kvconfig h3{margin:8px 0 18px;font-size:18px}
.kat .kvconfig fieldset{padding:0;border:0;min-width:0}.kat .kvconfig fieldset:disabled{opacity:.55}
.kat .kvcheck{display:flex;align-items:center;gap:10px;margin:14px 0;cursor:pointer}
.kat .kvcheck input{accent-color:#54e0bf;width:17px;height:17px;padding:0}
.kat .kvfield{display:grid;gap:6px;color:#b8cce2;margin:16px 0;font-size:13px}
.kat .kvfield input{min-width:0;width:100%}.kat .kvconfig select{width:100%}
.kat .kvprovider{border-bottom:1px solid #294359}.kat .kvconfig .kvpair{margin-bottom:8px}
.kat .kvconfig a{font-weight:650;text-decoration:underline;text-underline-offset:4px}
.kat .kvsettings .tools{gap:6px}.kat .kvsettings .tools button{padding:7px 11px}
@container(max-width:920px){.kat .kvconfig{grid-template-columns:1fr}}
.kat .kvpair{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid #294359;flex-wrap:wrap}
.kat .kvlist{max-height:540px;overflow:auto;padding:3px}
.kat .workspace{grid-template-columns: minmax(0,1fr) minmax(0,1fr)}
.kat .workspace>*{min-width:0;overflow-wrap:anywhere}
.kat input,.kat select,.kat label,.kat button{max-width:100%}
.kat nav{gap:2px}.kat nav button{padding:8px 11px}
.kat .brand{display:flex;align-items:center;gap:9px;color:white;font-size:23px;letter-spacing:-1px;font-weight:670;margin:0 8px 4px}
.kat .eyebrow{font-size:11px;letter-spacing:1.6px;text-transform:uppercase;color:#a5b9cf;font-weight:650}
.kat nav .eyebrow{margin:16px 12px 6px}.kat .content{overflow-wrap:anywhere;padding:clamp(16px,3cqw,40px);min-width:0}
.kat .headline{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:24px}
.kat .headline h2{font-size:26px;letter-spacing:-.8px;margin:0}.kat .mode{border:1px solid #33485d;border-radius:30px;padding:5px 12px;color:#bed1ea;font-size:12px}
.kat .hero{position:relative;isolation:isolate;overflow:hidden;background:linear-gradient(115deg,#11253b 40%,#123841);padding:28px;margin:18px 0;border-color:#27515d}
.kat .hero svg{position:absolute;right:0;top:0;height:100%;width:43%;z-index:-1}
.kat .hero .eyebrow{color:var(--mint)}.kat .hero h3{font-size:clamp(24px,3cqw,36px);line-height:1.18;letter-spacing:-1px;margin:12px 0}
.kat .hero p{margin:0 0 22px;color:#c4d5e4;max-width:65%}.kat .hero button{background:var(--mint);font-weight:650;color:#082126;border:none;padding:11px 18px}.kat .hero button:hover{background:#9cf5dc}
.kat .insights{display:grid;grid-template-columns:1fr 1.25fr;gap:18px}
.kat .insights article{padding:20px;min-width:0}.kat .insights h3{margin:0 0 18px;font-size:17px}
.kat .ring{width:144px;aspect-ratio:1;border-radius:50%;display:grid;place-items:center;margin:20px auto}
.kat .ring div{background:#102032;border-radius:50%;width:80%;aspect-ratio:1;display:grid;align-content:center;text-align:center}
.kat .ring b{font-size:32px;line-height:1.2}.kat .legend{display:flex;align-items:center;gap:9px;padding:4px;color:#cad8ea}
.kat .legend i{height:9px;width:9px;border-radius:3px}.kat .legend strong{margin-left:auto}
.kat .queue{display:block;width:100%;text-align:left;background:#12263a;border-color:#294359;margin:0 0 10px;padding:14px}
.kat .queue strong{float:right;color:#ffcd80}.kat .queue:hover{background:#1a3246;color:white;border-color:#54e0bf}
.kat .queue .bar{height:4px;margin:12px 0}.kat .queue i{background:#ffcd80}.kat .queue small{color:#b8cce2}
.kat .flow{grid-template-columns:repeat(auto-fit,minmax(min(235px,100%),1fr))}
@container(max-width:900px){.kat .workspace{grid-template-columns:1fr}.kat .kvlist{max-height:260px}.kat .insights{grid-template-columns:1fr}.kat .hero svg{opacity:.35}.kat .hero p{max-width:none}}
@media(max-width:800px){.kat{grid-template-columns:1fr}.kat nav{flex-direction:row;flex-wrap:wrap;padding:12px}.kat nav .eyebrow{display:none}.kat nav button{padding:6px;font-size:13px}.kat .brand{width:100%;margin:0 0 8px}.kat .hero{padding:18px}.kat .hero svg{display:none}}
.sb.kf{padding:0;background:#090d15}
.kf .kat{--mint:#55d6ef;--edge:#253142;--ink:#090e16;border:0;border-radius:0;min-height:100vh;color:#e5ebf5;background:var(--ink);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.kf .kat nav{background:#0e151f;border-color:var(--edge);padding:20px 12px}
.kf .kat nav .brand{font-size:22px;letter-spacing:-.7px;margin:0 7px 20px}
.kf .kat nav button{background:transparent;border-color:transparent;color:#9fb0c6;font-size:13px;min-height:38px}
.kf .kat nav button.active,.kf .kat nav button:hover{background:#103041;color:#66ddf8;box-shadow:inset 3px 0 #44cdea}
.kf .kat .content{padding:clamp(14px,2.2cqw,32px);container-type:inline-size}
.kf .kat .headline{border-bottom:1px solid var(--edge);padding-bottom:17px;margin-bottom:18px}
.kf .kat .headline h2{font-size:23px;letter-spacing:-.55px}
.kf .kat .mode{background:#111e2a;color:#a1c7df;border-color:#2c3b4b}
.kf .kat article:not(.hero){background:#111925;border-color:var(--edge);border-radius:11px;min-width:0}
.kf .kat .hero{background:radial-gradient(circle,#27384b 1px,transparent 1px) 0 0/17px 17px,#0f1b29;border:1px solid #274357}
.kf .kat .hero svg{opacity:.6}
.kf .kat .hero button,.kf .kat button.kf-primary{background:#53d8f6;color:#062232;border-color:#53d8f6;font-weight:600}
.kf .kat .totals{grid-template-columns:repeat(auto-fit,minmax(min(134px,100%),1fr));margin:15px 0}
.kf .kat .totals article{padding:13px 16px;border-top:2px solid #4fbbd4}
.kf .kat select{height:auto!important;min-height:38px;line-height:1.4!important}
.kf .kat .totals article:nth-child(2){border-top-color:#f78192}
.kf .kat .totals article:nth-child(3){border-top-color:#eab762}
.kf .kat .totals b{font-size:24px;font-variant-numeric:tabular-nums}
.kf .kat button:not(nav button,.hero button,.kf-primary,.kv-auth button),.kf .kat input:not([type=checkbox],[type=radio]),.kf .kat select{background:#141e2d;color:#d9e5f5;border:1px solid #2c3a4e;padding:8px 12px;border-radius:7px;max-width:100%}
.kf .kat button:not(nav button,.kv-auth button):is(:hover,[aria-pressed=true],.active){color:#7fe6fb;background:#133044;border-color:#307b96}
.kf .kat button:focus-visible,.kf summary:focus-visible,.kf .kat input:focus-visible{outline:2px solid #68dcfa;outline-offset:2px}
.kf .kat .wrap{border:1px solid var(--edge);border-radius:10px}
.kf .kat th{background:#151f2d;font-size:12px;font-weight:500}
.kf .kat td{border-color:var(--edge);font-size:13px}
.kf .kat tr:hover{background:#151f2f}
.kf .kat .kf-line,.kf .kat .kf-name{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.kf .kat .kf-line{justify-content:space-between}
.kf .kat .kf-grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(255px,100%),1fr));margin:16px 0}
.kf .kat .kf-grid article{background:#101a28;display:flex;flex-direction:column;gap:12px}
.kf .kat .kf-grid article:hover{border-color:#3b748e}
.kf .kat .kf-name>svg,.kf .kat .kf-service svg,.kf .kat .kf-site svg{color:#60d6f6;flex:none}
.kf .kat .kf-name button:not(nav button,.kv-auth button){padding:0;background:none;border:0;color:#e7f3fc;text-align:left;font-size:15px;font-weight:600}
.kf .kat .kf-name button:hover{text-decoration:underline}
.kf .kat .kf-info{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(90px,100%),1fr));gap:9px;border-top:1px solid var(--edge);padding-top:12px;margin-top:auto;font-variant-numeric:tabular-nums}
.kf .kat .kf-info strong{display:block;font-size:16px;font-weight:550}
.kf .kat .kf-pill{display:inline-flex;align-items:center;gap:7px;font-size:12px;color:#c9d5e7;background:#182435;border-radius:16px;padding:4px 9px}
.kf .kat i[data-tone]{width:8px;height:8px;border-radius:50%;display:inline-block;background:#90a0b4}
.kf .kat i[data-tone=critical]{background:#ff7589}.kf .kat i[data-tone=attention]{background:#ffc367}.kf .kat i[data-tone=healthy]{background:#4eddb0}
.kf .kat .kt{background:#101c2b;border:1px solid #314458;border-radius:14px;overflow:hidden;padding:14px;margin:12px 0;scroll-margin-top:60px}
.kf .kat .kt-scroll{overflow:auto;margin:14px -14px -14px;background:radial-gradient(#24344a 1px,transparent 1px) 0 0/16px 16px,#09111e}
.kt-reviews{margin:12px 0;padding:14px;background:#101e30;border:1px solid #30516b;border-radius:12px}
.kt-history{max-height:290px;overflow:auto}.kt-history article{padding:12px;overflow-wrap:anywhere;margin:8px 0;background:#14263b;border-radius:8px}
.kt-reviews input{flex:1;min-width:165px}
.kt-wire{cursor:pointer}.kt-wire:hover,.kt-wire:focus-visible{opacity:1}.kt-wire:is(:hover,:focus-visible,[aria-pressed=true]) .kt-ink{stroke:#ffcf80;stroke-width:5}
.kf .kat .kt-edge{margin-top:12px}.kf .kat .kt-edge th{position:sticky;top:0;background:#18283a}
.kf .kat .kt-intent{margin:12px 0;background:#122839;border:1px solid #326078;padding:12px;border-radius:10px}
.kf .kat .kt-panel{padding-top:10px}
.kf .kat .kt-panel th{position:sticky;top:0;background:#18283a}
.kf .kat .kt button.kt-node{position:absolute;transform:translate(-50%,-50%);width:20.48%;height:64px;padding:5px;background:#122439;border-radius:11px;box-shadow:0 5px 12px #0005}
.kf .kat .kt button.kt-node:hover,.kf .kat .kt button.kt-node[aria-pressed=true]{background:#1c4054;box-shadow:0 0 18px #50cdf644;color:white}
.kf .kat .kt-node strong,.kf .kat .kt-node small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
.kf .kat .kt-node strong{white-space:normal;overflow-wrap:anywhere;line-height:15px;max-height:30px}
.kf .kat .kt-node small{font-size:11px;margin-top:4px}
.kf .kat .kf-map{border:1px solid #26384d;border-radius:10px;overflow:hidden;margin:14px 0;background:#101a28}
.kf .kat .kf-map>.kf-line{padding:12px 16px}
.kf .kat .kf-canvas{overflow:auto;max-height:560px;background:radial-gradient(#263346 .85px,transparent 1px) 0 0/15px 15px,#090f18;padding:18px}
.kf .kat .kf-link{display:grid;grid-template-columns:1fr minmax(165px,28%) 1fr;min-width:555px;margin:12px 0;align-items:center}
.kf .kat .kf-link>span{position:relative;display:block;text-align:center;color:#7fddf4;line-height:2;font-size:13px}
.kf .kat .kf-link>span:has(button){line-height:3}.kf .kat .kf-link>span:has(button):before{top:58%}.kf .kat .kf-link>span:has(button):after{top:calc(58% - 4px)}.kf .kat .kf-link>span button{font-size:13px;line-height:1.2;margin-bottom:7px}.kf .kat .kf-link>span:before{content:"";position:absolute;top:52%;left:0;right:3px;border-top:1px solid #3ca2c8}
.kf .kat .kf-link>span:after{content:"";position:absolute;top:calc(52% - 4px);right:0;border-left:8px solid #4bd5ef;border-block:5px solid transparent}
.kf .kat .kf-group{display:grid;grid-template-columns:19% 81%;align-items:start;margin:0 0 1em}
.kf .kat .kf-site,.kf .kat .kf-service{display:flex;align-items:center;gap:.5em;background:#112636;border:1px solid #28566d;color:#ace8fe;padding:.7em;border-radius:9px;overflow:hidden}
.kf .kat .kf-site{margin-top:.65em;min-height:4.7em;flex-wrap:wrap;position:sticky;top:0}
.kf .kat .kf-site small{width:100%}
.kf .kat .kf-branch{height:6em;display:grid;grid-template-columns:14% 47% 12% 27%;position:relative;align-items:center}
.kf .kat .kf-branch>svg{position:absolute;width:100%;height:100%;pointer-events:none;stroke:#385873;stroke-width:1.5}
.kf .kat .kf-branch[data-focus=true]>svg{stroke:#53dcf4;stroke-width:2}
.kf .kat .kf-branch .kf-node{grid-column:2;text-align:left;height:4.7em;font-size:inherit}
.kf .kat .kf-node i{margin-right:8px}
.kf .kat .kf-node strong,.kf .kat .kf-node small,.kf .kat .kf-service span{display:inline-block;max-width:87%;vertical-align:middle;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.kf .kat .kf-node small{display:block;margin-left:16px}
.kf .kat .kf-service{grid-column:4;background:#181f34;border-color:#394367;color:#c6cafa;font-size:.9em}
.kf .kat .kf-setup{border-top:1px solid #263346;margin-top:18px;padding:12px 0}
.kf .kat summary{cursor:pointer;color:#a8c9e5}
.kf .kat .kf-assets{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(265px,100%),1fr));gap:10px}
.kf .kat .kf-assets>details{padding:15px;border:1px solid #2a3849;border-radius:10px;background:#111c2a}
.kf .kat .kf-assets>details[open]{grid-column:1/-1;border-color:#4285a5}
.kf .kat .kf-assets>details>summary{color:#dbe8f5;font-weight:550}
.kf .kat .kf-device{padding:16px;border-radius:10px;background:#132334;border:1px solid #284358;margin:14px 0}
@container(max-width:620px){.kf .kat .kf-grid{grid-template-columns:1fr}.kf .kat .kf-line{gap:7px}.kf .kat .kf-line input{width:100%}}
`;
type Labels = Record<string, string>;
type Translator = (en: string, tr: string) => string;
const sites = ["primary", "drc"];
const profiles = ["vcenter-reader", "ad-reader", "cmdb-reader"];
type VaultReport = { format: string; generated: number; configured: boolean[] };
function Vault({ t, offline }: { t: Translator; offline: boolean }) {
  const [report, set] = React.useState<VaultReport>();
  const [invalid, fail] = React.useState(false);
  async function load(file?: File) {
    set(undefined);
    fail(false);
    if (!file) return;
    try {
      if (file.size > 2048) throw Error();
      const r = JSON.parse(await file.text());
      if (
        Object.keys(r).sort().join() !== "configured,format,generated" ||
        r.format !== "katvero-vault-1" ||
        !Number.isSafeInteger(r.generated) ||
        r.generated <= 0 ||
        r.generated > Date.now() / 1000 + 300 ||
        !Array.isArray(r.configured) ||
        r.configured.length !== 6 ||
        r.configured.some((v: unknown) => typeof v !== "boolean")
      )
        throw Error();
      set(r);
    } catch {
      fail(true);
    }
  }
  return (
    <>
      <article>
        <h3>{t("Reader references", "Okuma profilleri")}</h3>
        <p>
          {t(
            "Import only the status-json report from the local vault utility. Never select a key, backup or credential file.",
            "Yalnızca kasa aracının status-json raporunu seçin. Anahtar, yedek veya kimlik bilgisi dosyası seçmeyin.",
          )}
        </p>
        <div className="tools">
          <label>
            {t("Status report", "Durum raporu")}{" "}
            <input
              type="file"
              accept=".json"
              onChange={(e) => void load(e.target.files?.[0])}
            />
          </label>
          {report && (
            <button onClick={() => set(undefined)}>
              {t("Clear", "Temizle")}
            </button>
          )}
        </div>
        {invalid && (
          <p role="alert" className="high">
            {t("Invalid status report.", "Durum raporu geçersiz.")}
          </p>
        )}
        <small>
          {report
            ? t("Unverified snapshot", "Doğrulanmamış anlık görüntü") +
              " · " +
              new Date(report.generated * 1000).toLocaleString(
                t("en-GB", "tr-TR"),
              )
            : t(
                "No report loaded. Status unknown.",
                "Rapor yüklenmedi. Durum bilinmiyor.",
              )}
        </small>
      </article>
      <div className="flow">
        {sites.map((site, i) => (
          <article key={site}>
            <h3>{site === "primary" ? "Primary" : "DRC"}</h3>
            {profiles.map((p, j) => (
              <div className="kvpair" key={p}>
                {p}
                <span className={report?.configured[i * 3 + j] ? "low" : ""}>
                  {!report
                    ? t("Unknown", "Bilinmiyor")
                    : report.configured[i * 3 + j]
                      ? t("Present", "Tanımlı")
                      : t("Absent", "Tanımsız")}
                </span>
              </div>
            ))}
          </article>
        ))}
      </div>
      <small>
        {t(
          "Presence does not prove access. Creation, rotation and recovery stay on the host. Leaving this view discards the report.",
          "Profilin varlığı erişimi doğrulamaz. Oluşturma, yenileme ve kurtarma sunucuda kalır. Ekrandan çıkınca rapor temizlenir.",
        )}
      </small>
      {offline && <small>{t("Offline demo", "Çevrimdışı örnek")}</small>}
    </>
  );
}
async function readAssets() {
  const snapshot = "tlast_over_time(signalbrief_inventory_snapshot[35m])";
  const selector = (metric: string) => {
    const series = "signalbrief_inventory_" + metric + "[35m]";
    return (
      "(last_over_time(" +
      series +
      ") and (tlast_over_time(" +
      series +
      ") == scalar(" +
      snapshot +
      ")))"
    );
  };
  const expr = ["record", "detail"]
    .map((k) => "label_set(" + selector(k) + ', "kv_series", "' + k + '")')
    .join(" or ");
  const response = await getBackendSrv().get<{
    status: string;
    data: { result: { metric: Labels }[] };
  }>(
    "/api/datasources/proxy/uid/victoria_metrics/api/v1/query?query=" +
      encodeURIComponent(expr),
  );
  if (response.status !== "success" || !response.data.result.length)
    throw Error();
  const records = new Map<string, Labels>(),
    details = new Map<string, Labels>();
  for (const { metric: m } of response.data.result) {
    if (
      !sites.includes(m.site) ||
      !m.ref ||
      !m.asset ||
      !["record", "detail"].includes(m.kv_series)
    )
      throw Error();
    const key = JSON.stringify([m.site, m.ref, m.asset, m.kind]);
    const map = m.kv_series === "record" ? records : details;
    if (map.has(key)) throw Error();
    map.set(key, m);
  }
  if (!records.size) throw Error();
  return Array.from(
    records,
    ([key, r]) => ({ ...details.get(key), ...r }) as Labels,
  );
}
function Assets({
  offline,
  discovery,
  t,
  simulate,
  seed,
  switchView,
}: {
  seed: { host: string; site: string };
  switchView: () => void;
  offline: boolean;
  discovery: boolean;
  t: Translator;
  simulate: (kind: string) => void;
}) {
  const english: Labels = {
    "VM eşleşmedi": "Unmatched VM",
    "AD istisnası": "AD exception",
    "AD eşleşmedi": "Unmatched AD record",
    "Kimlik çakışması": "Identity conflict",
    "Adres eşleşti": "Address matched",
    doğrula: "verify",
    "VM adresi doğrulandı": "VM address verified",
    "Kontrol başarısız": "Check failed",
    "VM + hedef": "VM + target",
    "VM metriği": "VM metric",
    Hedef: "Target",
    "Kanıt yok": "No evidence",
    Eşleşmedi: "No match",
    Bilinmiyor: "Unknown",
    "Kayıt var": "Observed",
    Gözlenmedi: "Not observed",
    "Kontrol geçti": "Check passed",
    "Envanter kaydı": "Inventory record",
    Doğrulanmadı: "Unverified",
    Açık: "On",
    Kapalı: "Off",
    Askıda: "Suspended",
    "Bağımsız yönetim kararını koru": "Preserve independent management",
    "Önce kimliği doğrula": "Verify identity first",
    "Başarısız hedef kontrolünü incele": "Inspect failed target check",
    "Metrik hedefini ve etiketleri doğrula": "Verify metric target and labels",
    "Son olay ve iletimi karşılaştır": "Compare latest event with delivery",
    "Windows kapsam kontrollerini incele": "Review Windows coverage checks",
    "Log ve alarmı bağlı VM üzerinden değerlendir":
      "Check logs and alerts on the parent VM",
    "Log beklentisini ve kaynak etiketini doğrula":
      "Verify log expectation and source label",
    "Kuralın hedef seçimini kontrol et": "Check rule target selection",
    "Son görüntüde kapalı": "Off in last snapshot",
    "Güç durumunu doğrula": "Verify power state",
    "açıldığında tekrar değerlendir": "review after power on",
    "Eksik veri kaynağını kontrol et": "Check missing data source",
    "Ek öneri yok": "No further suggestions",
  };
  const turkish: Labels = {
    ready: "Hazır",
    held: "Beklemede",
    offline: "Kapalı",
    unverified: "Doğrulanmadı",
    unknown: "Bilinmiyor",
    switch: "Anahtar",
  };
  const localize = (s: string) =>
    s
      .split(" · ")
      .map((x) =>
        t(
          Object.hasOwnProperty.call(english, x)
            ? english[x]
            : x.replace(/(\d\/3) kanal$/, "$1 channels"),
          Object.hasOwnProperty.call(turkish, x) ? turkish[x] : x,
        ),
      )
      .join(" · ");
  const [rows, set] = React.useState<Labels[]>([]);
  const [error, fail] = React.useState(false);
  const [loading, wait] = React.useState(true);
  const [site, scope] = React.useState(seed.site);
  const [view, filter] = React.useState("");
  const [query, search] = React.useState(seed.host);
  const [revision, reload] = React.useState(0);
  const [selected, pick] = React.useState("");
  React.useEffect(() => {
    let active = true;
    wait(true);
    fail(false);
    set([]);
    const data = offline
      ? Promise.resolve(
          Object.entries(catalog.fixtures).map(
            ([asset, v]): Labels => ({
              asset,
              ref: asset,
              site: v.site,
              kind: v.kind,
              sources: t("Lab", "Laboratuvar"),
              change: v.state === "unverified" ? "new" : "—",
              review:
                v.state === "unverified"
                  ? t("Check identity", "Kimliği doğrula")
                  : "—",
              automation: v.state,
              logs:
                v.kind === "windows" && v.state === "ready"
                  ? (v.current.channels as string[]).join(", ")
                  : "—",
              advice:
                v.state === "ready"
                  ? t(
                      "Compare lab profile",
                      "Laboratuvar profilini karşılaştır",
                    )
                  : t("Excluded from simulation", "Simülasyon dışı"),
            }),
          ),
        )
      : readAssets();
    data
      .then((r) => {
        if (active) set(r);
      })
      .catch(() => {
        if (active) fail(true);
      })
      .finally(() => {
        if (active) wait(false);
      });
    return () => {
      active = false;
    };
  }, [revision, offline]);
  const review = (r: Labels) =>
    !!r.review &&
    !["—", "AD istisnası", "VM adresi doğrulandı"].includes(r.review);
  const changed = (r: Labels) =>
    ["new", "returned", "changed"].includes(r.change);
  const scoped = rows.filter(
    (r) =>
      (!site || r.site === site) &&
      [r.asset, r.kind, r.sources]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const shown = scoped
    .filter((r) =>
      view === "review" ? review(r) : view === "changed" ? changed(r) : true,
    )
    .sort(
      (a, b) =>
        Number(review(b)) - Number(review(a)) ||
        Number(changed(b)) - Number(changed(a)) ||
        a.asset.localeCompare(b.asset),
    );
  const key = (r: Labels) => r.site + "/" + r.ref;
  const item = shown.find((r) => key(r) === selected) || shown[0];
  const changes: Labels = {
    new: t("New", "Yeni"),
    changed: t("Changed", "Değişti"),
    returned: t("Returned", "Yeniden görüldü"),
  };
  return (
    <>
      <p className="muted">
        {offline
          ? t(
              "Synthetic lab inventory. Separate from the grouped review.",
              "Örnek laboratuvar cihazları. Ana ekrandaki anonim gruplardan bağımsızdır.",
            )
          : t(
              "Latest inventory snapshot within 35 minutes.",
              "Son 35 dakika içindeki en güncel envanter görüntüsü.",
            )}{" "}
        {discovery &&
          t(
            "Passive reconciliation only. Changes cover present records over 24 hours.",
            "Pasif kaynak karşılaştırması. Değişim filtresi son 24 saatte değişen ve hâlen görülen kayıtları gösterir.",
          )}
      </p>
      <div className="tools">
        <input
          type="search"
          aria-label={t("Search assets", "Cihaz ara")}
          placeholder={t("Device, type or source", "Cihaz, tür veya kaynak")}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label={t("Site", "Saha")}
          value={site}
          onChange={(e) => scope(e.target.value)}
        >
          <option value="">{t("All sites", "Tüm sahalar")}</option>
          <option value="primary">Primary</option>
          <option value="drc">DRC</option>
        </select>
        {!offline && (
          <button disabled={loading} onClick={() => reload((n) => n + 1)}>
            {t("Refresh snapshot", "Görüntüyü yenile")}
          </button>
        )}
      </div>
      {loading ? (
        <p role="status">{t("Loading…", "Yükleniyor…")}</p>
      ) : error ? (
        <p role="alert">
          {t(
            "No usable snapshot. Check datasource access and freshness.",
            "Kullanılabilir görüntü yok. Veri kaynağı erişimini ve güncelliğini kontrol edin.",
          )}
        </p>
      ) : (
        <>
          <div className="tools">
            {[
              ["", t("All", "Tümü"), scoped.length],
              [
                "review",
                t("Identity review", "Kimlik kontrolü"),
                scoped.filter(review).length,
              ],
              [
                "changed",
                t("Changes · 24h", "Değişim · 24 sa"),
                scoped.filter(changed).length,
              ],
            ].map(([k, l, n]) => (
              <button
                key={k}
                className={view === k ? "active" : ""}
                onClick={() => filter(String(k))}
              >
                {l} · {n}
              </button>
            ))}
          </div>
          <div className="workspace">
            <div className="kvlist">
              {!shown.length && (
                <p>{t("No matching records", "Eşleşen kayıt yok")}</p>
              )}
              {shown.map((r) => (
                <button
                  key={key(r)}
                  className={"row " + (item === r ? "chosen" : "")}
                  onClick={() => pick(key(r))}
                >
                  <div className="line">
                    <strong>{r.asset}</strong>
                    <small>{r.site.toUpperCase()}</small>
                  </div>
                  <small>
                    {localize(r.kind)} ·{" "}
                    {discovery ? r.sources : localize(r.automation || "—")}
                  </small>
                  {discovery && (
                    <span className={review(r) ? "medium" : ""}>
                      {changes[r.change] || "—"} · {localize(r.review || "—")}
                    </span>
                  )}
                </button>
              ))}
            </div>
            {item && (
              <aside>
                <small>
                  {item.site.toUpperCase()} / {localize(item.kind)}
                </small>
                <h2>{item.asset}</h2>
                {(discovery
                  ? [
                      [t("Sources", "Kaynaklar"), item.sources],
                      [t("Identity", "Kimlik"), item.review],
                      [t("Change", "Değişim"), changes[item.change]],
                      [t("Parent VM", "Bağlı VM"), item.parent],
                      [t("Relation", "İlişki"), item.relation],
                    ]
                  : [
                      [t("Metric", "Metrik"), item.signal],
                      [
                        offline ? t("Channels", "Kanallar") : "Loki · 6h",
                        item.logs,
                      ],
                      [t("Rules", "Kurallar"), item.rules],
                      [t("Automation", "Otomasyon"), item.automation],
                      [t("Power", "Güç"), item.power],
                    ]
                ).map(([label, v]) => (
                  <div className="kvpair" key={label}>
                    <small>{label}</small>
                    {localize(v || "—")}
                  </div>
                ))}
                <div className="accent">
                  {item.advice
                    ? localize(item.advice)
                    : t("No evidence available", "İzleme kanıtı bulunamadı")}
                </div>
                <div className="tools">
                  <button onClick={switchView}>
                    {discovery
                      ? t("Monitoring coverage", "İzleme kapsamı")
                      : t("Discovery evidence", "Keşif bulguları")}
                  </button>
                  {offline && item.automation === "ready" && (
                    <button onClick={() => simulate(item.asset)}>
                      {t("Simulate in lab", "Laboratuvarda simüle et")}
                    </button>
                  )}
                </div>
              </aside>
            )}
          </div>
        </>
      )}
    </>
  );
}

const providerNames = {
  local: "llama.cpp",
  openai: "OpenAI",
  azure: "Azure OpenAI",
  anthropic: "Anthropic",
  gemini: "Gemini",
};
type ProviderID = keyof typeof providerNames;
const providerIds = Object.keys(providerNames) as ProviderID[];
function defaultDraft() {
  return {
    format: "katvero-draft-1",
    providers: ["local"] as ProviderID[],
    models: {
      local: "local",
      openai: "",
      azure: "",
      anthropic: "",
      gemini: "",
    },
    cloudConsent: false,
    mountedLocal: true,
    azureResource: "",
    metrics: "victoria_metrics",
    logs: "loki",
    enrich: true,
    ttl: 90,
    pending: 120,
    editorSubmit: true,
    editorLow: true,
    execution: "simulation",
    delivery: "grafana-email",
    selfApproval: false,
    highAdmins: 2,
  };
}
type Draft = ReturnType<typeof defaultDraft>;
function checkDraft(d: Draft, t: Translator) {
  const errors: string[] = [];
  const base = defaultDraft();
  const keys = (o: object) => JSON.stringify(Object.keys(o).sort());
  if (
    !d ||
    d.format !== base.format ||
    keys(d) !== keys(base) ||
    Object.keys(base).some(
      (k) => typeof d[k as keyof Draft] !== typeof base[k as keyof Draft],
    ) ||
    !d.models ||
    keys(d.models) !== keys(base.models) ||
    !Array.isArray(d.providers) ||
    new Set(d.providers).size !== d.providers.length ||
    d.providers.some((id) => !providerIds.includes(id)) ||
    d.execution !== "simulation" ||
    d.delivery !== "grafana-email" ||
    d.selfApproval ||
    d.highAdmins !== 2
  )
    return [
      t(
        "Invalid format or unsafe policy.",
        "Biçim veya güvenlik politikası geçersiz.",
      ),
    ];
  const allowed = (s: string) =>
    typeof s === "string" &&
    !/^(sk-|AIza|gh[pousr]_|github_pat_|eyJ|AKIA|xox[baprs]-)/i.test(s);
  for (const id of providerIds) {
    const model = d.models[id];
    if (
      !allowed(model) ||
      (d.providers.includes(id) ? !model : model !== "") ||
      (model &&
        (!/^[a-zA-Z0-9_.:/-]{1,128}$/.test(model) || model.includes("://")))
    )
      errors.push(
        providerNames[id] +
          t(" · Check the model identifier.", " · Model adını kontrol edin."),
      );
  }
  if (d.providers.some((id) => id !== "local") && !d.cloudConsent)
    errors.push(
      t("Cloud consent is required.", "Bulut sağlayıcısı için izin gerekli."),
    );
  if (
    !allowed(d.azureResource) ||
    (d.providers.includes("azure")
      ? !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(d.azureResource)
      : d.azureResource !== "")
  )
    errors.push(
      t("Check the Azure resource name.", "Azure kaynak adını kontrol edin."),
    );
  if (
    [d.metrics, d.logs].some(
      (v) => !allowed(v) || !/^[a-zA-Z0-9_-]{1,40}$/.test(v),
    ) ||
    d.metrics === d.logs
  )
    errors.push(
      t(
        "Use distinct Grafana UIDs, 1–40 letters, digits, _ or -.",
        "Farklı Grafana UID değerleri girin. 1–40 harf, rakam, _ veya - kullanın.",
      ),
    );
  if (d.enrich && !d.providers.length)
    errors.push(
      t(
        "Choose a provider or disable enrichment.",
        "Sağlayıcı seçin veya AI önerisini kapatın.",
      ),
    );
  if (
    !Number.isSafeInteger(d.ttl) ||
    !Number.isSafeInteger(d.pending) ||
    d.ttl < 10 ||
    d.pending < 0 ||
    d.ttl > 86400 ||
    d.pending > 86400 ||
    (d.enrich && d.ttl >= d.pending)
  )
    errors.push(
      t(
        "Hint lifetime must be at least 10 seconds and shorter than the existing pending period. Use standard mail for immediate alerts.",
        "Öneri süresi en az 10 saniye ve mevcut bekleme süresinden kısa olmalı. Anlık alarmlarda standart e-posta kullanın.",
      ),
    );
  return errors;
}
type Revision = {
  id: number;
  at: number;
  actor: string;
  source: number;
  draft: Draft;
};
const historyKey = "katvero.settings.v1";
function readHistory(raw: unknown, t: Translator): Revision[] {
  if (
    !Array.isArray(raw) ||
    raw.length > 50 ||
    raw.some(
      (r, i) =>
        !r ||
        !Number.isSafeInteger(r.id) ||
        r.id < 1 ||
        (i && r.id !== raw[i - 1].id - 1) ||
        !Number.isSafeInteger(r.at) ||
        typeof r.actor !== "string" ||
        !Number.isSafeInteger(r.source) ||
        r.source < 0 ||
        r.source >= r.id ||
        checkDraft(r.draft, t).length,
    )
  )
    throw Error();
  return raw;
}
function differences(a: Draft, b: Draft) {
  return (Object.keys(a) as (keyof Draft)[]).filter((k) =>
    k === "models"
      ? providerIds.some((id) => a.models[id] !== b.models[id])
      : JSON.stringify(a[k]) !== JSON.stringify(b[k]),
  );
}
function Connections({
  d,
  t,
  offline,
}: {
  d: Draft;
  t: Translator;
  offline: boolean;
}) {
  const [results, set] = React.useState<Labels>({});
  const [running, run] = React.useState("");
  const targets = [
    ...d.providers.map((id) => [id, providerNames[id]]),
    ["metrics", "VictoriaMetrics"],
    ["logs", "Loki"],
  ];
  async function test(id: string) {
    if (offline) {
      set((r) => ({ ...r, [id]: "offline" }));
      return;
    }
    const data = id === "metrics" || id === "logs";
    if (
      !data &&
      !await askOperator(
        t(
          "Send a synthetic test to the provisioned model? Cloud requests may incur charges.",
          "Tanımlı modele örnek test gönderilsin mi? Bulut çağrısı ücretli olabilir.",
        ),
      )
    )
      return;
    run(id);
    let result = "fail";
    try {
      if (data) {
        const uid = id === "metrics" ? d.metrics : d.logs;
        const meta = await getBackendSrv().get<{ type: string }>(
          "/api/datasources/uid/" + encodeURIComponent(uid),
        );
        if (
          id === "logs"
            ? meta.type !== "loki"
            : !["prometheus", "victoriametrics-metrics-datasource"].includes(
                meta.type,
              )
        )
          throw Error();
        const health = await getBackendSrv().get<{ status: string }>(
          "/api/datasources/uid/" + encodeURIComponent(uid) + "/health",
        );
        if (health.status === "OK") result = "ok";
      } else {
        const res = (await getBackendSrv().post(base + "settings/test", {
          provider: id,
          draft: d,
        })) as { ok: boolean };
        if (res.ok === true) result = "ok";
      }
    } catch {
      result = "fail";
    } finally {
      run("");
      set((r) => ({ ...r, [id]: result }));
    }
  }
  return (
    <>
      <small>
        {offline
          ? t(
              "Offline validation only. No connections are made.",
              "Çevrimdışı ön kontrol. Ağ bağlantısı kurulmaz.",
            )
          : t(
              "On demand only. Grafana checks source health. Model tests use synthetic data and existing provisioning.",
              "Yalnız istek üzerine çalışır. Grafana kaynak sağlığını kontrol eder. Model testi örnek veri ve mevcut sunucu tanımlarını kullanır.",
            )}
      </small>
      {targets.map(([id, name]) => (
        <div key={id} className="kvpair">
          <strong>{name}</strong>
          <button
            aria-label={name + " " + t("test", "testi")}
            disabled={!!running || !!checkDraft(d, t).length}
            onClick={() => void test(id)}
          >
            {running === id
              ? t("Testing…", "Sınanıyor…")
              : offline
                ? t("Preflight", "Ön kontrol")
                : t("Test connection", "Bağlantıyı test et")}
          </button>
          <small role="status">
            {running === id
              ? ""
              : results[id] === "ok"
                ? t("Connected", "Bağlantı başarılı")
                : results[id] === "fail"
                  ? t(
                      "Failed. Check configuration, access and service health.",
                      "Başarısız. Tanımı, erişimi ve servis sağlığını kontrol edin.",
                    )
                  : results[id] === "offline"
                    ? t(
                        "Format valid. Connection unverified.",
                        "Biçim geçerli. Bağlantı doğrulanmadı.",
                      )
                    : t("Not tested", "Test edilmedi")}
          </small>
        </div>
      ))}
      <small>
        {t(
          "No email or Ansible task is sent.",
          "E-posta gönderilmez ve Ansible görevi başlatılmaz.",
        )}
      </small>
    </>
  );
}

type ServiceCheck = {
  service: string;
  status: string;
  attempts: number;
  ms?: number;
};
function demoChecks(d: Draft, mode: string): ServiceCheck[] {
  return ["grafana", "metrics", "logs", ...(d.enrich ? d.providers : [])].map(
    (service) => {
      const status =
        mode === "outage" && service === "grafana"
          ? "http"
          : mode === "timeout" && service === "logs"
            ? "timeout"
            : mode === "invalid" && service === "metrics"
              ? "invalid"
              : "ok";
      return {
        service,
        status,
        attempts:
          status !== "ok" || (mode === "retry" && service === "grafana")
            ? 2
            : 1,
      };
    },
  );
}
function CheckResults({
  step,
  t,
  offline,
}: {
  step: Step;
  t: Translator;
  offline: boolean;
}) {
  const service: Labels = {
    ...providerNames,
    grafana: "Grafana",
    logs: "Loki",
    metrics: "VictoriaMetrics",
  };
  const status: Labels = {
    ok: t("Healthy", "Sağlıklı"),
    invalid: t("Invalid response", "Geçersiz yanıt"),
    unconfigured: t("Lab not configured", "Laboratuvar tanımsız"),
    http: t("HTTP error", "HTTP hatası"),
    timeout: t("Timed out", "Zaman aşımı"),
    unreachable: t("Unreachable", "Erişilemiyor"),
  };
  const rows = (checks: ServiceCheck[]) =>
    checks.map((c) => (
      <div key={c.service} className="kvpair">
        <strong>{service[c.service] || c.service}</strong>
        <span className={c.status === "ok" ? "low" : "high"}>
          {status[c.status] || "—"}
        </span>
        <small>
          {c.attempts} {t("attempts", "deneme")}
          {c.ms !== undefined ? " · " + c.ms + " ms" : ""}
        </small>
      </div>
    ));
  if (!step.checks?.length && !step.recovery?.length) return null;
  const recovered = step.recovery?.every((c) => c.status === "ok");
  return (
    <div className="kvrevision">
      <h3>
        {t("Service checks", "Servis kontrolleri")} · v{step.target}
      </h3>
      <small>
        {offline
          ? t("Simulated outcomes", "Simülasyon sonuçları")
          : t("Isolated lab sockets", "Yalıtılmış laboratuvar soketleri")}
      </small>
      {step.checks?.length ? (
        rows(step.checks)
      ) : (
        <p>
          {t(
            "Write or readback failed before service checks.",
            "Servis kontrolünden önce yazma veya okuma başarısız oldu.",
          )}
        </p>
      )}
      {step.state === "rolledBack" &&
        (step.recovery?.length ? (
          <>
            <p
              className={recovered ? "low" : "high"}
              role={recovered ? "status" : "alert"}
            >
              {recovered
                ? t("Previous revision healthy", "Önceki sürüm sağlıklı")
                : t(
                    "Settings restored. Service failure persists.",
                    "Ayarlar geri alındı. Servis arızası sürüyor.",
                  )}{" "}
              · v{step.active}
            </p>
            <details>
              <summary>
                {t("Post-rollback checks", "Geri dönüş kontrolleri")}
              </summary>
              {rows(step.recovery)}
            </details>
          </>
        ) : (
          <p>
            {t(
              "No previous version to check.",
              "Kontrol edilecek önceki sürüm yok.",
            )}
          </p>
        ))}
    </div>
  );
}

type Step = {
  checks?: ServiceCheck[];
  recovery?: ServiceCheck[];
  seq: number;
  target: number;
  active: number;
  owner: string;
  votes: string[];
  required: number;
  state: string;
  expires: number;
  actor: string;
  at: number;
};
type Lab = Step & { history: Step[]; current: Draft | null; canVote: boolean };
const labKey = historyKey + ".lab";
function localLab(
  head: Revision,
  t: Translator,
  action: string,
  seq: number,
  fail: boolean,
  mode: string,
  store: DraftStore = window.localStorage,
): Lab {
  const saved = readHistory(
    JSON.parse(store.getItem(historyKey) ?? "[]"),
    t,
  )[0];
  if (
    !saved ||
    saved.id !== head.id ||
    differences(saved.draft, head.draft).length
  )
    throw Error();
  const prior: Lab | null = JSON.parse(
    store.getItem(labKey) ?? "null",
  );
  const current = prior?.current || null;
  if (current && checkDraft(current, t).length) throw Error();
  const now = Math.floor(Date.now() / 1000);
  const changes = current ? differences(current, head.draft) : [];
  const high =
    !current ||
    changes.some(
      (k) =>
        [
          "cloudConsent",
          "azureResource",
          "metrics",
          "logs",
          "editorSubmit",
          "editorLow",
          "enrich",
          "providers",
        ].includes(k) ||
        (k === "models" && head.draft.cloudConsent),
    );
  const history = prior?.history || [];
  let v: Step = {
    seq: prior?.seq || 0,
    target: head.id,
    active: prior?.active || 0,
    votes: [],
    state: "ready",
    actor: "",
    owner: "",
    at: 0,
    expires: 0,
    required: high ? 2 : 1,
  };
  if (prior?.target === head.id) {
    const { history: _, current: __, canVote: ___, ...step } = prior;
    v = step;
  }
  if (current && !changes.length) v.state = "applied";
  if (v.state === "pending" && v.expires <= now) v.state = "expired";
  let next = current;
  if (action) {
    if (seq !== v.seq) throw Error();
    v.actor = "demo";
    if (
      action === "submit" &&
      ["ready", "rolledBack", "expired"].includes(v.state)
    ) {
      v.state = "pending";
      v.expires = now + 86400;
      delete v.checks;
      delete v.recovery;
      v.owner = "demo";
      v.votes = [];
    } else if (
      v.state === "pending" &&
      (action === "approve" || action === "reject")
    ) {
      v.actor = "Demo Admin " + (v.votes.length + 1);
      if (action === "reject") v.state = "rejected";
      else {
        v.votes = [...v.votes, v.actor];
        if (v.votes.length === v.required) {
          const candidate = JSON.parse(JSON.stringify(head.draft));
          if (fail) candidate.execution = "invalid";
          else v.checks = demoChecks(candidate, mode);
          if (
            checkDraft(candidate, t).length ||
            differences(candidate, head.draft).length ||
            v.checks?.some((c) => c.status !== "ok")
          ) {
            v.state = "rolledBack";
            if (current)
              v.recovery = demoChecks(
                current,
                mode === "outage" ? "outage" : "ok",
              );
          } else {
            next = candidate;
            v.active = head.id;
            v.state = "applied";
          }
        }
      }
    } else throw Error();
    v.seq++;
    v.at = now;
    history.unshift(v);
  }
  const result = {
    ...v,
    history: history.slice(0, 50),
    current: next,
    canVote: v.state === "pending",
  };
  if (action) store.setItem(labKey, JSON.stringify(result));
  return result;
}
function ActiveLab({ d, t }: { d: Draft; t: Translator }) {
  const [delay, set] = React.useState(20);
  const provider = d.providers[0];
  const hint =
    d.enrich && provider && delay < d.pending && d.pending - delay <= d.ttl;
  return (
    <details>
      <summary>
        {t("Test the active lab policy", "Etkin laboratuvar politikasını dene")}
      </summary>
      <p>
        {t(
          "Synthetic warning · one AI hint, no refresh",
          "Örnek uyarı · tek AI önerisi, yenileme yok",
        )}
      </p>
      <label className="kvfield">
        {t("Hint arrival (seconds)", "Önerinin geliş süresi (saniye)")}
        <input
          type="number"
          min={0}
          value={delay}
          onChange={(e) => set(Math.max(0, Number(e.target.value)))}
        />
      </label>
      <div className="accent">
        {hint
          ? providerNames[provider] + " → Grafana Email"
          : t("Standard Grafana email", "Standart Grafana e-postası")}
      </div>
      <small>
        {t("Pending time / lifetime", "Bekleme / geçerlilik")} · {d.pending} /{" "}
        {d.ttl} s
      </small>
      <small>
        VictoriaMetrics · {d.metrics} / Loki · {d.logs}
      </small>
      <small>
        Editor ·{" "}
        {d.editorSubmit
          ? t("May submit", "Talep açabilir")
          : t("Cannot submit", "Talep açamaz")}{" "}
        ·{" "}
        {d.editorLow
          ? t("Low-risk vote enabled", "Düşük risk oyu açık")
          : t("Voting disabled", "Oy kapalı")}
      </small>
    </details>
  );
}

function Rollout({
  access,
  store,
  head,
  t,
  offline,
  labels,
  showValue,
}: {
  access?:WorkspaceAccess;
  store?:DraftStore;
  head: Revision;
  t: Translator;
  offline: boolean;
  labels: Record<keyof Draft, string>;
  showValue: (v: unknown) => string;
}) {
  const [lab, set] = React.useState<Lab>();
  const [busy, wait] = React.useState(false);
  const [error, warn] = React.useState(false);
  const [fault, inject] = React.useState(false);
  const [mode, setMode] = React.useState("ok");
  async function perform(action = "") {
    if (action && (!lab || (access&&!access.editor))) return;
    wait(true);
    warn(false);
    try {
      const path = access?access.root+"workspace-rollout":base + "settings/rollout";
      const res = offline
        ? localLab(head, t, action, lab?.seq || 0, fault, mode,store)
        : action
          ? ((await getBackendSrv().post(path, {
              target: head.id,
              seq: lab?.seq,
              action,
            })) as Lab)
          : await getBackendSrv().get<Lab>(path);
      if (
        res.target !== head.id ||
        !Array.isArray(res.history) ||
        (res.current && checkDraft(res.current, t).length)
      )
        throw Error();
      set(res);
    } catch {
      warn(true);
      set(undefined);
    } finally {
      wait(false);
    }
  }
  React.useEffect(() => {
    void perform();
  }, []);
  const state: Labels = {
    ready: t("Ready for review", "İncelemeye hazır"),
    pending: t("Pending approval", "Onay bekliyor"),
    applied: t("Active in lab", "Laboratuvarda etkin"),
    rejected: t(
      "Rejected · save a new revision",
      "Reddedildi · yeni sürüm kaydedin",
    ),
    rolledBack: t(
      "Verification failed · rolled back",
      "Doğrulama başarısız · geri alındı",
    ),
    expired: t("Review expired", "Onay süresi doldu"),
  };
  const changes = lab?.current
    ? differences(lab.current, head.draft)
    : (Object.keys(head.draft) as (keyof Draft)[]);
  const affected = [
    [
      ["providers", "models", "cloudConsent", "azureResource", "mountedLocal"],
      t("AI routing and data sharing", "AI yönlendirmesi ve veri paylaşımı"),
    ],
    [
      ["metrics", "logs"],
      t(
        "Inventory, monitoring evidence and log queries",
        "Envanter, izleme kanıtları ve log sorguları",
      ),
    ],
    [
      ["ttl", "pending", "enrich"],
      t("Warning enrichment and timing", "Uyarı önerileri ve zamanlama"),
    ],
    [
      ["editorSubmit", "editorLow"],
      t("Editor submission and voting rights", "Editor talep ve oy yetkileri"),
    ],
  ] as [string[], string][];
  return (
    <>
      <small>
        {offline
          ? t(
              "Offline rehearsal with simulated reviewers. No permissions granted.",
              "Çevrimdışı prova. Onaylayanlar temsilidir. Yetki verilmez.",
            )
          : t(
              "Isolated SQLite lab only. Author and requester cannot vote.",
              "Yalnız yalıtılmış SQLite laboratuvarı. Sürümü kaydeden ve talebi açan oy veremez.",
            )}
      </small>
      <div className="tools">
        <button disabled={busy} onClick={() => void perform()}>
          {t("Refresh status", "Durumu yenile")}
        </button>
      </div>
      {error && (
        <p className="high" role="alert">
          {t(
            "Unable to confirm state. Reload saved versions.",
            "Durum doğrulanamadı. Kayıtlı sürümleri yenileyin.",
          )}
        </p>
      )}
      {lab && (
        <>
          <div className="accent">
            <b>
              {lab.active ? "v" + lab.active : "∅"} → v{head.id}
            </b>
            <strong
              role="status"
              className={lab.state === "rolledBack" ? "high" : "mint"}
            >
              {state[lab.state]}
            </strong>
            {lab.state !== "applied" && (
              <small>
                {lab.required === 2
                  ? t("High risk", "Yüksek risk")
                  : t("Medium risk", "Orta risk")}{" "}
                · {lab.votes.length}/{lab.required} {access?"Editor":"Admin"}
              </small>
            )}
            {lab.state === "pending" && (
              <small>
                {t("Until", "Son tarih")}{" "}
                {new Date(lab.expires * 1000).toLocaleString(
                  t("en-GB", "tr-TR"),
                )}
              </small>
            )}
          </div>
          <CheckResults step={lab} t={t} offline={offline} />
          {lab.current && <ActiveLab d={lab.current} t={t} />}
          <h3>{t("Pre-application impact", "Uygulama öncesi etki")}</h3>
          {!lab.current && (
            <p>
              {t(
                "Initial setup. On failure the lab stays empty.",
                "İlk kurulum. Hata durumunda laboratuvar boş kalır.",
              )}
            </p>
          )}
          {affected
            .filter(([keys]) => changes.some((k) => keys.includes(k)))
            .map(([, title]) => (
              <p key={title}>· {title}</p>
            ))}
          {changes.length === 0 ? (
            <p>{t("No changes", "Değişiklik yok")}</p>
          ) : (
            <details open={!!lab.current}>
              <summary>
                {changes.length} {t("fields", "alan")}
              </summary>
              {changes.map((k) => (
                <div className="kvpair" key={k}>
                  <small>{labels[k]}</small>
                  {lab.current ? showValue(lab.current[k]) : "—"} →{" "}
                  {showValue(head.draft[k])}
                </div>
              ))}
            </details>
          )}
          {["ready", "rolledBack", "expired"].includes(lab.state) && (
            <div className="tools">
              <button
                className="primary"
                disabled={busy||(access&&!access.editor)}
                onClick={() => void perform("submit")}
              >
                {t("Request approval", "Onaya gönder")}
              </button>
            </div>
          )}
          {lab.state === "pending" && (
            <>
              <p>
                {t(
                  "Final approval applies the saved revision in the lab. Failed readback or service checks restore the previous state.",
                  "Son onay kayıtlı sürümü laboratuvara uygular. Okuma veya servis kontrolleri başarısız olursa önceki duruma dönülür.",
                )}
              </p>
              {offline && (
                <label className="kvcheck">
                  <input
                    type="checkbox"
                    checked={fault}
                    onChange={(e) => inject(e.target.checked)}
                  />
                  {t(
                    "Simulate verification failure",
                    "Doğrulama hatası oluştur",
                  )}
                </label>
              )}
              {offline && !fault && (
                <label className="kvfield">
                  {t("Lab service scenario", "Laboratuvar servis senaryosu")}
                  <select
                    aria-label={t(
                      "Lab service scenario",
                      "Laboratuvar servis senaryosu",
                    )}
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                  >
                    <option value="ok">
                      {t("All healthy", "Tümü sağlıklı")}
                    </option>
                    <option value="retry">
                      {t(
                        "Grafana recovers on retry",
                        "Grafana ikinci denemede düzelir",
                      )}
                    </option>
                    <option value="timeout">
                      {t("Loki timeout", "Loki zaman aşımı")}
                    </option>
                    <option value="invalid">
                      {t("Invalid metrics response", "Geçersiz metrik yanıtı")}
                    </option>
                    <option value="outage">
                      {t(
                        "Persistent Grafana outage",
                        "Kalıcı Grafana kesintisi",
                      )}
                    </option>
                  </select>
                </label>
              )}
              {lab.canVote && (!access||access.editor) ? (
                <div className="tools">
                  <button
                    disabled={busy}
                    className="primary"
                    onClick={() => void perform("approve")}
                  >
                    {lab.votes.length + 1 === lab.required
                      ? t(
                          "Approve and apply in lab",
                          "Onayla ve laboratuvara uygula",
                        )
                      : t("Approve revision", "Sürümü onayla")}
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => void perform("reject")}
                  >
                    {t("Reject revision", "Sürümü reddet")}
                  </button>
                </div>
              ) : (
                <small>
                  {t(
                    access?"Waiting for an independent Editor.":"Waiting for another Admin.",
                    access?"Bağımsız Editor bekleniyor.":"Başka bir Admin bekleniyor.",
                  )}
                </small>
              )}
            </>
          )}
          <h3>{t("Application history", "Uygulama geçmişi")}</h3>
          {lab.history.map((v) => (
            <div className="kvpair" key={v.seq}>
              v{v.target} · {state[v.state]}
              {v.checks?.length || v.recovery?.length ? (
                <details>
                  <summary>{t("Check details", "Kontrol ayrıntıları")}</summary>
                  <CheckResults step={v} t={t} offline={offline} />
                </details>
              ) : null}
              <small>
                {v.actor} ·{" "}
                {new Date(v.at * 1000).toLocaleString(t("en-GB", "tr-TR"))} ·{" "}
                {v.votes.length}/{v.required}
              </small>
            </div>
          ))}
        </>
      )}
    </>
  );
}

function Settings({
  access,
  store,
  offline,
  versions,
  setVersions,
  t,
  d,
  update,
}: {
  t: Translator;
  access?:WorkspaceAccess;
  store?:DraftStore;
  d: Draft;
  update: (d: Draft) => void;
  offline: boolean;
  versions: Revision[] | null;
  setVersions: (v: Revision[]) => void;
}) {
  const [part, select] = React.useState("local");
  const [scenario, simulate] = React.useState("ok");
  const [role, asRole] = React.useState("Editor");
  const [notice, status] = React.useState("");
  const errors = checkDraft(d, t);
  const [saving, waitSave] = React.useState(false);
  const [message, inform] = React.useState("");
  const [restore, preview] = React.useState(0);
  const history = versions || [];
  const head = history[0];
  const dirty = differences(d, head?.draft || defaultDraft()).length > 0;
  const localRead = () =>
    readHistory(JSON.parse((store??window.localStorage).getItem(historyKey) ?? "[]"), t);
  async function syncDraft(save: boolean, source = 0) {
    if (save && access&&!access.editor)return;
    if (save && (!versions || (!source && errors.length))) return;
    waitSave(true);
    inform("");
    status("");
    try {
      const rev = head?.id || 0;
      let next: Revision[];
      if (offline) {
        next = localRead();
        if (save) {
          if ((next[0]?.id || 0) !== rev) throw Error();
          const draft = source ? next.find((v) => v.id === source)?.draft : d;
          if (!draft || checkDraft(draft, t).length) throw Error();
          const entry = {
            id: rev + 1,
            at: Math.floor(Date.now() / 1000),
            actor: "offline",
            source,
            draft,
          };
          next = [entry, ...next].slice(0, 50);
          (store??window.localStorage).setItem(historyKey, JSON.stringify(next));
        }
      } else {
        const response = save
          ? await getBackendSrv().post(
              access?access.root+"workspace-settings":base + "settings",
              source ? { base: rev, source } : { base: rev, draft: d },
            )
          : await getBackendSrv().get(access?access.root+"workspace-settings":base + "settings");
        next = readHistory(response, t);
        if (save && (!next.length || next[0].id !== rev + 1)) throw Error();
      }
      setVersions(next);
      update(next[0]?.draft || defaultDraft());
      preview(0);
      inform(save ? (source ? "restored" : "saved") : "");
    } catch {
      inform("failed");
    } finally {
      waitSave(false);
    }
  }
  React.useEffect(() => {
    if (!versions) void syncDraft(false);
  }, []);
  const labels: Record<keyof Draft, string> = {
    format: "Format",
    providers: t("Provider order", "Sağlayıcı sırası"),
    models: t("Models", "Modeller"),
    cloudConsent: t("Cloud consent", "Bulut izni"),
    mountedLocal: t("Socket", "Soket"),
    azureResource: "Azure",
    metrics: "VictoriaMetrics",
    logs: "Loki",
    enrich: t("AI hints", "AI önerileri"),
    ttl: t("Hint lifetime", "Öneri süresi"),
    pending: t("Pending time", "Bekleme süresi"),
    editorSubmit: t("Editor submission", "Editor talebi"),
    editorLow: t("Low risk vote", "Düşük risk oyu"),
    execution: "Ansible",
    delivery: "Grafana Email",
    selfApproval: t("Self approval", "Kendi talebini onaylama"),
    highAdmins: "Admin",
  };
  const summary = (a: Draft, b: Draft) =>
    differences(a, b)
      .map((k) => labels[k])
      .join(" · ") || t("No difference", "Fark yok");
  const showValue = (v: unknown) =>
    typeof v === "boolean"
      ? v
        ? t("On", "Açık")
        : t("Off", "Kapalı")
      : Array.isArray(v)
        ? v.join(", ") || "—"
        : typeof v === "object" && v
          ? Object.values(v).filter(Boolean).join(", ") || "—"
          : String(v) || "—";
  const change = (fields: Partial<Draft>) => {
    inform("");
    status("");
    update({ ...d, ...fields });
  };
  function enable(id: ProviderID, on: boolean) {
    change({
      providers: on
        ? [...d.providers, id]
        : d.providers.filter((k) => k !== id),
      models: { ...d.models, [id]: on && id === "local" ? "local" : "" },
      ...(id === "azure" ? { azureResource: "" } : {}),
    });
  }
  const flag = (label: string, value: boolean, set: (v: boolean) => void) => (
    <label className="kvcheck">
      <input
        type="checkbox"
        checked={value}
        aria-label={label}
        onChange={(e) => set(e.target.checked)}
      />
      {label}
    </label>
  );
  const field = (
    label: string,
    value: string | number,
    set: (v: string) => void,
  ) => (
    <label className="kvfield">
      {label}
      <input
        aria-label={label}
        type={typeof value === "number" ? "number" : "text"}
        autoComplete="off"
        spellCheck={false}
        value={value}
        maxLength={128}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
  function provider(id: ProviderID) {
    const active = d.providers.includes(id);
    return (
      <div key={id} className="kvprovider">
        {flag(providerNames[id], active, (on) => enable(id, on))}
        {active && (
          <>
            {field(
              id === "azure"
                ? t("Deployment", "Dağıtım adı")
                : providerNames[id] + t(" model", " modeli"),
              d.models[id],
              (v) => change({ models: { ...d.models, [id]: v } }),
            )}
            {id === "azure" &&
              field(
                t("Azure resource", "Azure kaynağı"),
                d.azureResource,
                (v) => change({ azureResource: v }),
              )}
          </>
        )}
      </div>
    );
  }
  async function load(file?: File) {
    if (!file) return;
    try {
      if (file.size > 8192) throw Error();
      const input = JSON.parse(await file.text());
      if (input.format !== "katvero-draft-1" || checkDraft(input, t).length)
        throw Error();
      update(input);
      inform("");
      status("loaded");
    } catch {
      status("error");
    }
  }
  const tabs = [
    ["local", t("Local LLM", "Yerel LLM")],
    ["cloud", t("Cloud AI", "Bulut AI")],
    ["sources", t("Data sources", "Veri kaynakları")],
    ["mail", t("Notifications", "Bildirimler")],
    ["roles", t("Permissions", "Yetkiler")],
    ["connections", t("Connections", "Bağlantılar")],
    ["history", t("Version history", "Sürüm geçmişi")],
    ["rollout", t("Review & apply", "Onay ve uygulama")],
  ];
  const route = scenario === "primary" ? d.providers.slice(1) : d.providers;
  const assisted =
    d.enrich && ["ok", "primary"].includes(scenario) && route.length > 0;
  const names = d.providers.map((id) => providerNames[id]);
  return (
    <div className="kvsettings">
      <p className="muted">
        {store ? t("Never enter credentials.","Gizli bilgi girmeyin.") : offline
          ? t(
              "Saved in this browser only. Never enter credentials.",
              "Yalnız bu tarayıcıda saklanır. Gizli bilgi girmeyin.",
            )
          : t(
              "Organization drafts. Saving does not apply live changes. Never enter credentials.",
              "Kuruluş taslakları. Kayıt canlıya uygulanmaz. Gizli bilgi girmeyin.",
            )}
      </p>
      <div className="kvpair">
        <strong>
          {head ? "v" + head.id : t("No saved version", "Kayıtlı sürüm yok")}{" "}
          {dirty ? t("· Unsaved", "· Kaydedilmedi") : ""}
        </strong>
        <button
          className="primary"
          disabled={
            (access&&!access.editor)||!versions || saving || errors.length > 0 || (!!head && !dirty)
          }
          onClick={() => void syncDraft(true)}
        >
          {t("Save version", "Sürümü kaydet")}
        </button>
        <button
          disabled={saving}
          onClick={async () => {
            if (
              !dirty ||
              await askOperator(
                t(
                  "Discard edits and reload?",
                  "Düzenlemeler bırakılsın ve kayıtlar yenilensin mi?",
                ),
              )
            )
              void syncDraft(false);
          }}
        >
          {t("Reload", "Yenile")}
        </button>
      </div>
      <div role="status" className={message === "failed" ? "medium" : "low"}>
        {saving
          ? t("Reading or saving…", "Okunuyor veya kaydediliyor…")
          : message === "failed"
            ? t(
                "Storage unavailable or version conflict. Export edits and reload.",
                "Depolama sorunu veya sürüm çakışması. Düzenlemeleri indirip yenileyin.",
              )
            : message === "saved"
              ? t("Version saved.", "Sürüm kaydedildi.")
              : message === "restored"
                ? t(
                    "Restored as a new version.",
                    "Yeni sürüm olarak geri yüklendi.",
                  )
                : ""}
      </div>
      <div className="tools">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            aria-pressed={part === id}
            className={part === id ? "active" : ""}
            onClick={() => select(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <fieldset
        disabled={saving}
        style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
      >
        <div className="kvconfig">
          <article>
            <h3>{tabs.find((x) => x[0] === part)?.[1]}</h3>
            {part === "rollout" &&
              (!head || dirty ? (
                <p>
                  {t(
                    "Save changes or reload the latest revision first.",
                    "Önce değişiklikleri kaydedin veya son sürümü yenileyin.",
                  )}
                </p>
              ) : (
                <Rollout
                  access={access}
                  store={store}
                  key={head.id}
                  head={head}
                  t={t}
                  offline={offline}
                  labels={labels}
                  showValue={showValue}
                />
              ))}
            {part === "connections" && (
              <Connections
                key={JSON.stringify(d)}
                t={t}
                d={d}
                offline={offline||!!access}
              />
            )}
            {part === "history" && (
              <>
                <small>
                  {t(
                    "Latest 50 versions. Restoring adds a version without deleting newer changes.",
                    "Son 50 sürüm. Geri yükleme sonraki değişiklikleri silmeden yeni sürüm ekler.",
                  )}
                </small>
                {!head && (
                  <p>
                    {t(
                      "Save your first version to begin.",
                      "Başlamak için ilk sürümü kaydedin.",
                    )}
                  </p>
                )}
                {history.map((v, i) => (
                  <div key={v.id} className="kvrevision">
                    <div className="kvpair">
                      <strong>
                        v{v.id} {v.source ? "↩ v" + v.source : ""}
                      </strong>
                      <small>
                        {v.actor} ·{" "}
                        {new Date(v.at * 1000).toLocaleString(
                          t("en-GB", "tr-TR"),
                        )}
                      </small>
                    </div>
                    <p>
                      {history[i + 1]
                        ? summary(v.draft, history[i + 1].draft)
                        : t(
                            "Oldest displayed version",
                            "Gösterilen en eski sürüm",
                          )}
                    </p>
                    <button
                      onClick={() => preview(restore === v.id ? 0 : v.id)}
                    >
                      {restore === v.id
                        ? t("Close", "Kapat")
                        : t("Compare with draft", "Taslakla karşılaştır")}
                    </button>
                    {restore === v.id && (
                      <>
                        {!differences(d, v.draft).length && (
                          <small>{t("Matches draft", "Taslakla aynı")}</small>
                        )}
                        {differences(d, v.draft).map((k) => (
                          <p key={k}>
                            <small>{labels[k]}</small>
                            {showValue(d[k])} → {showValue(v.draft[k])}
                          </p>
                        ))}
                        {i > 0 && (!access||access.editor) && (
                          <button
                            disabled={saving}
                            onClick={async () => {
                              if (
                                await askOperator(
                                  t(
                                    "Replace the draft with this version and save a new revision?",
                                    "Taslak bu sürümle değiştirilsin ve yeni kayıt oluşturulsun mu?",
                                  ),
                                )
                              )
                                void syncDraft(true, v.id);
                            }}
                          >
                            {t("Restore version", "Sürümü geri yükle")}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                ))}
              </>
            )}
            {part === "local" && (
              <>
                {provider("local")}
                {d.providers.includes("local") && (
                  <>
                    {flag(
                      t(
                        "Use mounted Unix socket",
                        "Bağlı Unix soketini kullan",
                      ),
                      d.mountedLocal,
                      (v) => change({ mountedLocal: v }),
                    )}
                    <small>
                      {d.mountedLocal
                        ? t(
                            "The host environment takes precedence over the mounted socket.",
                            "Sunucu ortamındaki soket ayarı bağlı soketten önceliklidir.",
                          )
                        : t(
                            "The host must supply the socket.",
                            "Soket sunucu ortamında tanımlanmalı.",
                          )}
                    </small>
                  </>
                )}
                <p>
                  {t(
                    "Use the model alias served by llama.cpp. This does not download or start a model.",
                    "llama.cpp tarafından sunulan model adını kullanın. Model indirilmez veya başlatılmaz.",
                  )}
                </p>
              </>
            )}
            {part === "cloud" && (
              <>
                {flag(
                  t("Allow cloud analysis", "Bulut analizine izin ver"),
                  d.cloudConsent,
                  (on) =>
                    on
                      ? change({ cloudConsent: true })
                      : change({
                          cloudConsent: false,
                          providers: d.providers.filter((id) => id === "local"),
                          models: {
                            ...defaultDraft().models,
                            local: d.models.local,
                          },
                          azureResource: "",
                        }),
                )}
                <small>
                  {t(
                    "Only signal and verified check codes. Keys stay in Grafana secureJsonData. Revoking consent removes cloud choices.",
                    "Yalnız sinyal ve kontrol kodları paylaşılır. Anahtarlar Grafana secureJsonData içinde kalır. İzni kaldırmak bulut seçimlerini temizler.",
                  )}
                </small>
                <fieldset disabled={!d.cloudConsent}>
                  {providerIds.slice(1).map(provider)}
                </fieldset>
              </>
            )}
            {part === "sources" && (
              <>
                {field("VictoriaMetrics UID", d.metrics, (v) =>
                  change({ metrics: v }),
                )}
                {field("Loki UID", d.logs, (v) => change({ logs: v }))}
                <p>
                  {t(
                    "Use Grafana data source identifiers. Inventory and metrics use VictoriaMetrics. Log evidence and notification hints use Loki.",
                    "Grafana veri kaynağı kimliklerini kullanın. Envanter ve metrikler VictoriaMetrics’e, log kanıtları ve bildirim önerileri Loki’ye bağlıdır.",
                  )}
                </p>
                <small>
                  {t(
                    "Draft changes do not redirect existing queries.",
                    "Taslak mevcut sorguların hedefini değiştirmez.",
                  )}
                </small>
              </>
            )}
            {part === "mail" && (
              <>
                {flag(
                  t(
                    "Add AI hints to eligible warnings",
                    "Uygun uyarılara AI önerisi ekle",
                  ),
                  d.enrich,
                  (v) =>
                    change({
                      enrich: v,
                      ...(!v &&
                      (!Number.isSafeInteger(d.ttl) ||
                        d.ttl < 10 ||
                        d.ttl > 86400 ||
                        !Number.isSafeInteger(d.pending) ||
                        d.pending < 0 ||
                        d.pending > 86400)
                        ? { ttl: 90, pending: 120 }
                        : {}),
                    }),
                )}
                {d.enrich && (
                  <>
                    {field(
                      t("Hint lifetime (s)", "Öneri süresi (sn)"),
                      d.ttl,
                      (v) => change({ ttl: Number(v) }),
                    )}
                    {field(
                      t(
                        "Existing pending period (s)",
                        "Mevcut bekleme süresi (sn)",
                      ),
                      d.pending,
                      (v) => change({ pending: Number(v) }),
                    )}
                  </>
                )}
                <p>
                  {t(
                    "Keep critical and security alerts on standard Grafana email. Do not extend pending time for AI.",
                    "Kritik ve güvenlik alarmları standart Grafana e-postasında kalır. AI için alarm bekleme süresini uzatmayın.",
                  )}
                </p>
                <small>
                  {t(
                    "Single sender · Grafana Email. Plugin SMTP off. Delivery depends on Grafana and SMTP availability.",
                    "Tek gönderici Grafana Email. Eklenti SMTP kapalı. Teslim için Grafana ve SMTP çalışmalıdır.",
                  )}
                </small>
              </>
            )}
            {part === "roles" && (
              <>
                {flag(
                  t("Editor may submit", "Editor talep açabilir"),
                  d.editorSubmit,
                  (v) => change({ editorSubmit: v }),
                )}
                {flag(
                  t(
                    "Editor may approve low risk",
                    "Editor düşük riski onaylayabilir",
                  ),
                  d.editorLow,
                  (v) => change({ editorLow: v }),
                )}
                <p>
                  {t(
                    "Simulate a different reviewer",
                    "Talep eden dışında bir kullanıcı seçin",
                  )}
                </p>
                <div className="tools">
                  {["Viewer", "Editor", "Admin"].map((r) => (
                    <button
                      key={r}
                      className={role === r ? "active" : ""}
                      onClick={() => asRole(r)}
                    >
                      {r}
                    </button>
                  ))}
                </div>
                {[
                  [
                    t("Submit", "Talep"),
                    role === "Admin" || (role === "Editor" && d.editorSubmit),
                  ],
                  [
                    t("Low risk", "Düşük risk"),
                    role === "Admin" || (role === "Editor" && d.editorLow),
                  ],
                  [t("Medium risk", "Orta risk"), role === "Admin"],
                  [
                    t("High risk · 1 of 2", "Yüksek risk · 2 oydan 1’i"),
                    role === "Admin",
                  ],
                ].map(([l, ok]) => (
                  <div className="kvpair" key={String(l)}>
                    {l}
                    <span className={ok ? "low" : "muted"}>
                      {ok ? t("Allowed", "İzinli") : t("Denied", "Kapalı")}
                    </span>
                  </div>
                ))}
                <small>
                  {t(
                    "No self-approval. High risk requires two other Admins. No execution.",
                    "Kendi talebini onaylama kapalı. Yüksek risk için iki ayrı Admin gerekir. Çalıştırma kapalı.",
                  )}
                </small>
              </>
            )}
            {["local", "cloud"].includes(part) && (
              <>
                <h3>{t("Provider priority", "Sağlayıcı önceliği")}</h3>
                {d.providers.map((id, i) => (
                  <div className="kvpair" key={id}>
                    {i + 1} · {providerNames[id]}
                    {i > 0 && (
                      <button
                        aria-label={
                          providerNames[id] + t(" move up", " yukarı taşı")
                        }
                        onClick={() => {
                          const p = [...d.providers];
                          [p[i - 1], p[i]] = [p[i], p[i - 1]];
                          change({ providers: p });
                        }}
                      >
                        ↑ {t("Move up", "Yukarı taşı")}
                      </button>
                    )}
                  </div>
                ))}
              </>
            )}
          </article>
          <article>
            <span className="eyebrow">{t("PREVIEW", "ÖNİZLEME")}</span>
            <h3>{t("Notification path", "Bildirim akışı")}</h3>
            <select
              aria-label={t("Scenario", "Senaryo")}
              value={scenario}
              onChange={(e) => simulate(e.target.value)}
            >
              {Object.entries({
                ok: t("Normal warning", "Normal uyarı"),
                primary: t("First model unavailable", "İlk model erişilemiyor"),
                down: t("All models unavailable", "Tüm modeller kapalı"),
                plugin: t("Plugin unavailable", "Eklenti kapalı"),
                critical: t("Critical or security", "Kritik veya güvenlik"),
              }).map(([k, v]) => (
                <option value={k} key={k}>
                  {v}
                </option>
              ))}
            </select>
            <div aria-live="polite">
              {errors.length ? (
                errors.map((e) => (
                  <p key={e} className="medium">
                    {e}
                  </p>
                ))
              ) : (
                <>
                  <div className="accent">
                    <strong>
                      {assisted
                        ? providerNames[route[0]] + " → Grafana Email"
                        : t(
                            "Standard Grafana email",
                            "Standart Grafana e-postası",
                          )}
                    </strong>
                    <small>
                      {assisted
                        ? t(
                            "If the hint arrives in time",
                            "Öneri zamanında ulaşırsa",
                          )
                        : t("Without AI hints", "AI önerisi olmadan")}
                    </small>
                  </div>
                  <span className="low">
                    {t("Draft checks passed", "Taslak kontrolleri geçti")}
                  </span>
                </>
              )}
            </div>
            <div className="kvpair">
              {t("Models", "Modeller")}
              <small>{names.join(" → ") || "—"}</small>
            </div>
            <div className="kvpair">
              {t("Ansible", "Ansible")}
              <small>{t("Simulation only", "Yalnız simülasyon")}</small>
            </div>
            <p>
              {t(
                "Save a version before leaving. Download a separate JSON copy if needed.",
                "Çıkmadan önce sürümü kaydedin. İsterseniz ayrıca JSON kopyasını indirin.",
              )}
            </p>
            {!errors.length && (
              <a
                download="katvero-draft.json"
                href={
                  "data:application/json;charset=utf-8," +
                  encodeURIComponent(JSON.stringify(d, null, 2))
                }
              >
                {t("Download draft", "Taslağı indir")} ↓
              </a>
            )}
            <label className="kvfield">
              {t("Import draft", "Taslak yükle")}
              <input
                type="file"
                accept=".json"
                aria-label={t("Import draft", "Taslak yükle")}
                onChange={(e) => {
                  void load(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </label>
            <button
              onClick={() => {
                update(defaultDraft());
                inform("");
                status("defaults");
              }}
            >
              {t("Restore defaults", "Örnek ayarlara dön")}
            </button>
            <p role="status">
              {notice === "loaded"
                ? t(
                    "Draft loaded into this session.",
                    "Taslak bu oturuma yüklendi.",
                  )
                : notice === "error"
                  ? t(
                      "File rejected. Draft unchanged.",
                      "Dosya reddedildi. Taslak korunuyor.",
                    )
                  : notice === "defaults"
                    ? t("Defaults restored.", "Örnek ayarlar geri yüklendi.")
                    : ""}
            </p>
          </article>
        </div>
      </fieldset>
    </div>
  );
}

const labPreview = !!(window as Window & { katveroLab?: boolean }).katveroLab;
type LabJob = { state: string; done: number; seconds: number };
async function labRequest(
  path: "job" | "report" | "failures" | "schedule" | `schedule/${number}`,
  start = false,
) {
  if (labPreview) {
    const response = await fetch("/" + path, {
      method: start ? "POST" : "GET",
      headers: { "X-Katvero": "lab" },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw Error();
    return response.json();
  }
  return start
    ? getBackendSrv().post(base + "verification/" + path, {})
    : getBackendSrv().get(base + "verification/" + path);
}
const causes: Record<string, [string, string]> = {
  docker: [
    "Local Docker socket unavailable.",
    "Yerel Docker soketi bulunamadı.",
  ],
  checksum: ["Model checksum mismatch.", "Model özeti eşleşmedi."],
  timeout: [
    "The step timed out. Check readiness and Docker CPU and memory limits.",
    "Adım zaman aşımına uğradı. Servis hazırlığını ve Docker işlemci ve bellek sınırlarını kontrol edin.",
  ],
  missing: [
    "Required executable or file missing. Check the worker PATH and lab dependencies.",
    "Gerekli program veya dosya bulunamadı. Çalıştırıcının PATH ayarını ve bağımlılıklarını kontrol edin.",
  ],
  assertion: [
    "The observed result differed from the test expectation.",
    "Gözlenen sonuç test beklentisiyle uyuşmadı.",
  ],
  http: [
    "A service returned an unexpected HTTP status. Check the lab endpoint and permissions.",
    "Servis beklenmeyen bir HTTP durumu döndürdü. Laboratuvar adresini ve yetkilerini kontrol edin.",
  ],
  snapshot: [
    "Service evidence is missing or inconsistent. Review the health matrix.",
    "Servis ölçümü eksik veya tutarsız. Sağlık tablosunu inceleyin.",
  ],
  marker: [
    "The process exited without the expected checkpoint. Check the runner version.",
    "Beklenen adım kaydı alınamadı. Test çalıştırıcısının sürümünü kontrol edin.",
  ],
  exit: [
    "The command failed. Exact cause unknown.",
    "Komut başarısız oldu. Kesin neden bilinmiyor.",
  ],
  cleanup: [
    "Compose cleanup failed. Inspect only this test project.",
    "Compose temizliği başarısız oldu. Yalnız ilgili test projesini inceleyin.",
  ],
};
const fixes: Record<string, [string, string]> = {
  ui: [
    "Run npm test and check TypeScript and UI assertions.",
    "npm test ile TypeScript ve arayüz kontrollerini inceleyin.",
  ],
  backend: [
    "Run go test ./... with Go 1.25.",
    "Go 1.25 ile go test ./... çalıştırın.",
  ],
  network: [
    "Verify Compose, image availability and internal network isolation.",
    "Compose erişimini, imajları ve iç ağ yalıtımını kontrol edin.",
  ],
  grafana: [
    "Check Grafana startup and database health.",
    "Grafana başlangıcını ve veritabanı sağlığını kontrol edin.",
  ],
  plugin: [
    "Check the lab plugin build and provisioning.",
    "Laboratuvar eklenti derlemesini ve kurulum ayarlarını inceleyin.",
  ],
  logs: [
    "Check Loki readiness and storage.",
    "Loki hazırlığını ve depolama alanını kontrol edin.",
  ],
  local: [
    "Verify model load and llama.cpp memory limits.",
    "Model yüklemesini ve llama.cpp bellek sınırını inceleyin.",
  ],
  metrics: [
    "Check metric ingestion and the Grafana proxy query.",
    "Metrik yazımını ve Grafana üzerinden yapılan sorguyu kontrol edin.",
  ],
  logQuery: [
    "Verify Loki ingestion, timestamps and source UID.",
    "Loki yazımını, zaman damgasını ve kaynak UID değerini kontrol edin.",
  ],
  inference: [
    "Verify the local model alias and response grammar.",
    "Yerel model takma adını ve yanıt biçimini kontrol edin.",
  ],
  votes: [
    "Check independent roles and duplicate vote rejection.",
    "Bağımsız rolleri ve mükerrer oy reddini inceleyin.",
  ],
  activation: [
    "Verify both approvals and all four health probes.",
    "İki onayı ve dört servis kontrolünü doğrulayın.",
  ],
  rollback: [
    "Only Loki should fail. Check restoration of revision 1.",
    "Yalnız Loki başarısız olmalı. İlk sürüme dönüşü doğrulayın.",
  ],
  recovery: [
    "Check the Loki restart and readiness probe.",
    "Loki yeniden başlatma ve hazırlık kontrolünü inceleyin.",
  ],
  retry: [
    "Verify fresh votes and healthy services.",
    "Yeni oyları ve servis sağlığını doğrulayın.",
  ],
  restart: [
    "Check Grafana restart and plugin initialization.",
    "Grafana yeniden başlatmasını ve eklenti yüklemesini inceleyin.",
  ],
  history: [
    "Check SQLite persistence and the active revision after restart.",
    "Yeniden başlatma sonrası SQLite kalıcılığını ve etkin sürümü inceleyin.",
  ],
  cleanup: [
    "Check remaining containers and volumes for this lab project only.",
    "Yalnız bu laboratuvar projesinin kalan konteyner ve birimlerini kontrol edin.",
  ],
};

type RunRecord = {
  reasons?: Labels;
  at: number;
  seconds: number;
  tests: Labels;
  versions: Labels;
  snapshots: Record<string, Labels>;
};
const baseline: Labels = JSON.parse("{\"grafana\":\"13.3.2\",\"logs\":\"3.7.11\",\"metrics\":\"v1.157.0\",\"local\":\"1643806f19c1\",\"plugin\":\"2.0.0-rc.1.1\"}");
const testNames: Record<string, [string, string]> = {
  ui: ["Interface and permissions", "Arayüz ve yetkiler"],
  backend: ["Go backend", "Go arka ucu"],
  network: [
    "Model preparation and Docker isolation",
    "Model hazırlığı ve Docker ağ yalıtımı",
  ],
  grafana: ["Grafana startup", "Grafana başlangıcı"],
  plugin: ["Katvero API", "Katvero API"],
  logs: ["Loki readiness", "Loki hazırlığı"],
  local: ["llama.cpp readiness", "llama.cpp hazırlığı"],
  metrics: ["Metric write and query", "Metrik yazma ve sorgulama"],
  logQuery: ["Log ingestion and query", "Log iletimi ve sorgulama"],
  inference: ["Constrained model response", "Sınırlandırılmış model yanıtı"],
  votes: ["Approval restrictions", "Onay kısıtlamaları"],
  activation: ["First activation", "İlk etkinleştirme"],
  rollback: ["Loki outage and rollback", "Loki kesintisi ve geri dönüş"],
  recovery: ["Loki recovery", "Loki kurtarma"],
  retry: ["Reapproval and activation", "Tekrar onay ve etkinleştirme"],
  restart: ["Grafana restart", "Grafana yeniden başlatma"],
  history: [
    "SQLite history after restart",
    "Yeniden başlatma sonrası SQLite geçmişi",
  ],
  cleanup: ["Lab cleanup", "Laboratuvar temizliği"],
};
const serviceNames: Labels = {
  grafana: "Grafana",
  logs: "Loki",
  metrics: "VictoriaMetrics",
  local: "llama.cpp",
  plugin: "Katvero",
};
const phases = ["activation", "rollback", "retry"];
function validationRuns(raw: unknown): RunRecord[] {
  const data = raw as { format: string; runs: RunRecord[] };
  const sameKeys = (a: object, b: object) =>
    JSON.stringify(Object.keys(a).sort()) ===
    JSON.stringify(Object.keys(b).sort());
  if (
    data.format !== "kv-tests-1" ||
    !Array.isArray(data.runs) ||
    data.runs.length > 20
  )
    throw Error();
  for (const row of data.runs) {
    if (
      !Number.isSafeInteger(row.at) ||
      row.at < 1 ||
      row.at > Date.now() / 1000 + 300 ||
      !Number.isFinite(row.seconds) ||
      row.seconds < 0 ||
      !sameKeys(row.tests, testNames) ||
      Object.values(row.tests).some(
        (x) => !["pass", "fail", "skip"].includes(x),
      ) ||
      !sameKeys(row.versions, serviceNames) ||
      Object.values(row.versions).some(
        (v) =>
          typeof v !== "string" || !/^(v?\d+\.\d+\.\d+(?:-rc\.[1-9]\d{0,3})?|[a-f0-9]{12})$/.test(v),
      )
    )
      throw Error();
    if (
      row.reasons !== undefined &&
      (!row.reasons ||
        typeof row.reasons !== "object" ||
        Array.isArray(row.reasons) ||
        Object.entries(row.reasons).some(
          ([k, v]) =>
            row.tests[k] !== "fail" ||
            typeof v !== "string" ||
            !Object.prototype.hasOwnProperty.call(causes, v),
        ))
    )
      throw Error();
    for (const [phase, snapshot] of Object.entries(row.snapshots)) {
      if (
        !phases.includes(phase) ||
        !sameKeys(snapshot, { grafana: 0, logs: 0, metrics: 0, local: 0 }) ||
        Object.values(snapshot).some(
          (v) =>
            ![
              "ok",
              "unreachable",
              "unconfigured",
              "http",
              "timeout",
              "invalid",
            ].includes(v),
        )
      )
        throw Error();
    }
    for (const phase of phases) {
      if (
        row.tests[phase] === "pass" &&
        (!row.snapshots[phase] ||
          Object.entries(row.snapshots[phase]).some(
            ([id, status]) =>
              (status === "ok") !== (phase !== "rollback" || id !== "logs"),
          ))
      )
        throw Error();
    }
  }
  return data.runs;
}
function suggestion(t: Translator, k: string, reason?: string) {
  return reason === "checksum"
    ? t(
        "Restore the pinned model in the lab cache and verify its SHA-256 before retrying.",
        "Laboratuvar önbelleğine sabitlenen model sürümünü geri yükleyin. Yeniden denemeden önce SHA-256 özetini doğrulayın.",
      )
    : reason === "docker"
      ? t(
          "Start Docker Desktop and check local socket access.",
          "Docker Desktop’ı başlatıp yerel soket erişimini kontrol edin.",
        )
      : t(...fixes[k]);
}
type Schedule = { minutes: number; due: number };
type Failure = {
  stage: string;
  reason: string;
  count: number;
  first: number;
  last: number;
  prior: number;
  recovered: number;
  changed: boolean;
};
const periods = [0, 15, 60, 360, 1440, 10080];
function SchedulePanel({ t, refresh }: { t: Translator; refresh: () => void }) {
  const [plan, setPlan] = React.useState<Schedule>();
  const [selected, select] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [failed, error] = React.useState(false);
  const [saved, confirm] = React.useState(false);
  const callback = React.useRef(refresh);
  callback.current = refresh;
  const labels = [
    t("Off", "Kapalı"),
    t("Every 15 minutes", "15 dakikada bir"),
    t("Hourly", "Saatte bir"),
    t("Every 6 hours", "6 saatte bir"),
    t("Daily", "Günlük"),
    t("Weekly", "Haftalık"),
  ];
  async function read(save = false, automatic = false) {
    setBusy(true);
    try {
      const result = (await labRequest(
        save ? `schedule/${selected}` : "schedule",
        save,
      )) as Schedule;
      if (
        !periods.includes(result.minutes) ||
        !Number.isSafeInteger(result.due) ||
        result.due < 0 ||
        (result.minutes === 0) !== (result.due === 0)
      )
        throw Error();
      setPlan(result);
      if (!automatic) select(result.minutes);
      error(false);
      confirm(save);
      if (automatic) callback.current();
    } catch {
      error(true);
    } finally {
      setBusy(false);
    }
  }
  React.useEffect(() => {
    void read();
  }, []);
  React.useEffect(() => {
    if (!plan?.due || busy || failed) return;
    const timer = setTimeout(
      () => void read(false, true),
      Math.max(3000, plan.due * 1000 - Date.now() + 2000),
    );
    return () => clearTimeout(timer);
  }, [plan, busy, failed]);
  return (
    <article>
      <div className="kvpair">
        <strong>{t("Test schedule", "Test zamanlaması")}</strong>
        <span className={plan?.minutes ? "low" : "muted"}>
          {plan ? labels[periods.indexOf(plan.minutes)] : "—"}
        </span>
      </div>
      <div className="tools">
        <select
          aria-label={t("Frequency", "Sıklık")}
          disabled={!plan || busy || failed}
          value={selected}
          onChange={(e) => {
            select(Number(e.target.value));
            confirm(false);
          }}
        >
          {periods.map((n, i) => (
            <option key={n} value={n}>
              {labels[i]}
            </option>
          ))}
        </select>
        <button
          disabled={busy || failed || !plan || selected === plan.minutes}
          onClick={() => void read(true)}
        >
          {t("Save schedule", "Zamanlamayı kaydet")}
        </button>
        {failed && (
          <button disabled={busy} onClick={() => void read()}>
            {t("Retry", "Tekrar dene")}
          </button>
        )}
      </div>
      {failed ? (
        <p role="alert">
          {t(
            "Schedule unconfirmed. Reload before editing.",
            "Zamanlama doğrulanamadı. Değişiklikten önce tekrar yükleyin.",
          )}
        </p>
      ) : (
        <p role="status">
          {saved ? t("Saved · ", "Kaydedildi · ") : ""}
          {plan?.due
            ? t("Next run · ", "Sonraki koşu · ") +
              new Date(plan.due * 1000).toLocaleString(t("en-GB", "tr-TR"))
            : plan
              ? t("Manual only", "Yalnız elle başlatma")
              : ""}
        </p>
      )}
      <small>
        {t(
          "Local time. Interval starts on save. Keep the lab worker running. Missed slots merge into one run.",
          "Yerel saat. Süre kayıttan itibaren başlar. Laboratuvar çalıştırıcısı açık kalmalıdır. Kaçırılan zamanlar tek koşuda birleşir.",
        )}
      </small>
    </article>
  );
}
type Ranking = {
  order: string[];
  model: string;
  confirmed: string;
  previous: number;
  counts: Record<string, number>;
  scores: Record<string, number>;
};
type Observation = {
  caseId?: string;
  stage?: string;
  reason?: string;
  trust?: {
    prior: number;
    reviews: number;
    hits: number;
    score: number;
    gate: string;
    task?: string;
  };
  at: number;
  seconds: number | null;
  first: string;
  model: string;
  vote: string;
  learned: boolean;
  retro: boolean;
};
type Metrics = { rows: Observation[]; truncated: boolean };
function summarize(rows: Observation[]) {
  const predicted = rows.filter((r) => r.first && !r.retro);
  const reviewed = predicted.filter((r) => r.vote);
  const hits = reviewed.filter((r) => r.first === r.vote).length;
  const times = rows
    .flatMap((r) => (r.seconds === null ? [] : [r.seconds]))
    .sort((a, b) => a - b);
  const n = times.length;
  return {
    predicted,
    reviewed,
    hits,
    n,
    median: n
      ? (times[Math.floor((n - 1) / 2)] + times[Math.floor(n / 2)]) / 2
      : null,
    mean: n ? times.reduce((a, b) => a + b, 0) / n : null,
    p90: n ? times[Math.ceil(n * 0.9) - 1] : null,
  };
}
function responseCatalog(t: Translator) {
  return {
    channels: {
      name: t("Windows log channels", "Windows log kanalları"),
      target: "lab-win-01",
      high: false,
      prerequisite: t(
        "Alloy collects Application and System.",
        "Alloy, Application ve System kanallarını topluyor.",
      ),
      change: t("Add the Security channel.", "Security kanalını ekle."),
      verify: t(
        "Receive all three test events.",
        "Üç örnek olayın iletildiğini doğrula.",
      ),
      fault: t("Missing Security event", "Security olayı eksik"),
      undo: t(
        "Restore the original two channels.",
        "Önceki iki kanalı geri yükle.",
      ),
    },
    alloy: {
      name: t("Alloy service outage", "Alloy servis kesintisi"),
      target: "lab-win-02",
      high: false,
      prerequisite: t("Agent installed and stopped.", "Ajan kurulu ve durmuş."),
      change: t(
        "Start the simulated Alloy service.",
        "Örnek Alloy servisini başlat.",
      ),
      verify: t(
        "Check the running state and heartbeat.",
        "Çalışma durumunu ve yaşam sinyalini kontrol et.",
      ),
      fault: t("No heartbeat", "Yaşam sinyali yok"),
      undo: t("Restore the stopped state.", "Önceki durdurulmuş duruma dön."),
    },
    disk: {
      name: t("Disk capacity", "Disk kapasitesi"),
      target: "lab-disk-01",
      high: true,
      prerequisite: t(
        "95 GiB used, 25 GiB reserved.",
        "95 GiB kullanım, 25 GiB ayrılmış kapasite.",
      ),
      change: t(
        "Expand the virtual capacity from 100 to 125 GiB.",
        "Örnek kapasiteyi 100 GiB’den 125 GiB’ye çıkar.",
      ),
      verify: t(
        "Require at least 20% free space.",
        "En az %20 boş alanı doğrula.",
      ),
      fault: t("20 GiB additional growth", "20 GiB ek büyüme"),
      undo: t(
        "Restore the 100 GiB fixture. No disk operation.",
        "100 GiB değerini geri yükle. Fiziksel disk işlemi yapılmaz.",
      ),
    },
    monitor: {
      name: t("Monitoring unavailable", "İzleme servisine erişilemiyor"),
      target: "lab-monitor-01",
      high: true,
      prerequisite: t(
        "Primary endpoint ready and route stale.",
        "Birincil uç hazır, mevcut yol eski.",
      ),
      change: t(
        "Select the primary endpoint in the fixture.",
        "Örnek yapılandırmada birincil ucu seç.",
      ),
      verify: t(
        "Check the selected route and readiness.",
        "Seçilen yolu ve servisin hazır olduğunu doğrula.",
      ),
      fault: t("Readiness check failed", "Hazır olma kontrolü başarısız"),
      undo: t("Restore the previous route.", "Önceki yolu geri yükle."),
    },
    drift: {
      name: t("Configuration drift", "Yapılandırma sapması"),
      target: "lab-config-01",
      high: false,
      prerequisite: t(
        "Approved interval is 60 seconds.",
        "Onaylı aralık 60 saniye.",
      ),
      change: t(
        "Correct the polling interval from 300 to 60 seconds.",
        "Sorgu aralığını 300 saniyeden 60 saniyeye indir.",
      ),
      verify: t(
        "Check the effective interval after reload.",
        "Yeniden yüklemeden sonra etkin aralığı kontrol et.",
      ),
      fault: t("Reload failed", "Yeniden yükleme başarısız"),
      undo: t("Restore the 300 second interval.", "300 saniyelik aralığa dön."),
    },
  };
}
type ResponseKey = keyof ReturnType<typeof responseCatalog>;
type Authority = {
  Profile: ResponseKey;
  Level: number;
  Minimum: number;
  MaxRisk: string;
  Risk: string;
  Revision: number;
  Actor: string;
  Changed: number;
};
const readAuthorities = () =>
  getBackendSrv().get<Authority[]>(base + "interventions/policies");
function authorityLevels(t: Translator) {
  return [
    t("Observe only", "Yalnız izle"),
    t("Analyze and recommend", "Analiz et ve öner"),
    t("Prepare plan only", "Yalnız plan hazırla"),
    t("Operator approval", "Operatör onayı"),
    t("Conditional automation", "Koşullu otomasyon"),
  ];
}
function policyReasons(t: Translator): Labels {
  return {
    permission: t(
      "One-time authorization required",
      "Tek kullanımlık yetki gerekli",
    ),
    paused: t("Emergency stop", "Acil durdurma"),
    limited: t("Start limit reached", "Başlatma sınırına ulaşıldı"),
    model: t(
      "Model unavailable · approval required",
      "Model erişilemiyor · onay gerekli",
    ),
    auto: t(
      "Thresholds met · automatic rehearsal",
      "Eşikler sağlandı · otomatik prova",
    ),
    risk: t("Risk exceeds the limit", "Risk sınırı aşıldı"),
    sample: t("Fewer than five successes", "Beşten az başarı"),
    confidence: t("Score below threshold", "Puan eşik altında"),
    unconfirmed: t(
      "Latest local run was not verified as healthy",
      "Son yerel çalıştırmanın sağlıklı olduğu doğrulanmadı",
    ),
    missing: t("No reliable history", "Doğrulanmış geçmiş yok"),
    last: t("Latest attempt was unsuccessful", "Son deneme başarısız"),
    plan: t("Planning only", "Yalnız planlama"),
    manual: t("Operator approval required", "Operatör onayı gerekli"),
  };
}
function PolicyPanel({
  t,
  rule,
  busy,
  save,
  edit,
}: {
  t: Translator;
  rule: Authority;
  busy: boolean;
  save: (path: string) => void;
  edit: (dirty: boolean) => void;
}) {
  const [draft, set] = React.useState(rule);
  const change = (value: Partial<Authority>) => {
    const next = { ...draft, ...value };
    edit(
      next.Level !== rule.Level ||
        next.Minimum !== rule.Minimum ||
        next.MaxRisk !== rule.MaxRisk,
    );
    set(next);
  };
  const levels = authorityLevels(t);
  const risks: Labels = {
    low: t("Low", "Düşük"),
    medium: t("Medium", "Orta"),
    high: t("High", "Yüksek"),
  };
  const clean =
    draft.Level === rule.Level &&
    draft.Minimum === rule.Minimum &&
    draft.MaxRisk === rule.MaxRisk;
  const label = t("Minimum confidence", "Asgari güven puanı");
  return (
    <article>
      <div className="line">
        <h3>
          {t(
            "Autonomy and authorization policies",
            "Otonomi ve Yetki Politikaları",
          )}
        </h3>
        <b>
          {rule.Level} · {levels[rule.Level]}
        </b>
      </div>
      <small>
        {t(
          "Lab session only. Changes invalidate previous plans and approvals for this profile.",
          "Yalnız laboratuvar oturumu. Değişiklik bu türe ait eski plan ve onayları geçersiz kılar.",
        )}
      </small>
      <div className="tools">
        <label>
          {t("Authority level", "Yetki seviyesi")}{" "}
          <select
            aria-label={t("Authority level", "Yetki seviyesi")}
            disabled={busy}
            value={draft.Level}
            onChange={(e) => change({ Level: Number(e.target.value) })}
          >
            {levels.map((name, i) => (
              <option key={i} value={i}>
                {i} · {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {label}{" "}
          <input
            aria-label={label}
            type="number"
            min={0}
            max={100}
            step={1}
            value={Number.isFinite(draft.Minimum) ? draft.Minimum : ""}
            disabled={busy}
            onChange={(e) =>
              change({
                Minimum: e.target.value === "" ? NaN : Number(e.target.value),
              })
            }
          />
        </label>
        <label>
          {t("Maximum risk", "En yüksek risk")}{" "}
          <select
            aria-label={t("Maximum risk", "En yüksek risk")}
            value={draft.MaxRisk}
            disabled={busy}
            onChange={(e) => change({ MaxRisk: e.target.value })}
          >
            {Object.entries(risks).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <button
          disabled={
            clean ||
            busy ||
            !Number.isInteger(draft.Minimum) ||
            draft.Minimum < 0 ||
            draft.Minimum > 100
          }
          onClick={() =>
            save(
              "policy/" +
                rule.Profile +
                "/" +
                draft.Level +
                "/" +
                draft.Minimum +
                "/" +
                draft.MaxRisk +
                "/" +
                rule.Revision,
            )
          }
        >
          {t("Save policy", "Politikayı kaydet")}
        </button>
        {!clean && (
          <button disabled={busy} onClick={() => change(rule)}>
            {t("Discard", "Vazgeç")}
          </button>
        )}
      </div>
      <p>
        {t(
          "Level 4 checks the last 100 attempts. At least five successes, a successful latest attempt, sufficient score and acceptable risk are required. Otherwise the plan awaits approval.",
          "Seviye 4 son 100 denemeyi değerlendirir. En az beş başarı, başarılı son deneme, yeterli puan ve uygun risk gerekir. Aksi halde plan onay bekler.",
        )}
      </p>
      {draft.Minimum > 98 && (
        <p className="medium">
          {t(
            "The highest possible score is 98. This threshold always requires approval at level 4.",
            "Ulaşılabilecek en yüksek puan 98. Bu eşik seviye 4’te her zaman onay gerektirir.",
          )}
        </p>
      )}
      {draft.Level === 4 && (
        <p className="medium">
          {Object.keys(risks).indexOf(rule.Risk) >
          Object.keys(risks).indexOf(draft.MaxRisk)
            ? t(
                "This profile exceeds the automatic risk limit.",
                "Bu tür otomatik işlem risk sınırını aşıyor.",
              )
            : t(
                "Eligible plans require a matching one-time permit.",
                "Uygun planlar için eşleşen tek kullanımlık izin gerekir.",
              )}
        </p>
      )}
      <small>
        {rule.Revision
          ? "#" +
            rule.Revision +
            " · " +
            rule.Actor +
            " · " +
            new Date(rule.Changed * 1000).toLocaleString(t("en-GB", "tr-TR"))
          : t("Initial lab policy", "Başlangıç laboratuvar politikası")}
      </small>
    </article>
  );
}

type Lesson = {
  profile: ResponseKey;
  counts: { healthy: number; restored: number; failed: number };
  last: string;
  score: number;
  model: string;
  step: string;
};
function ResponseMemory({
  t,
  selected,
}: {
  t: Translator;
  selected?: ResponseKey;
}) {
  const profiles = responseCatalog(t);
  const [choice, pick] = React.useState<ResponseKey>("channels");
  const profile = selected || choice;
  const [authority, levels] = React.useState<Authority[]>();
  React.useEffect(() => {
    if (!selected)
      void readAuthorities()
        .then(levels)
        .catch(() => levels([]));
  }, [selected]);
  const enabled =
    !!selected ||
    !!authority?.some((a) => a.Profile === profile && a.Level > 0);
  const [record, show] = React.useState<Lesson>();
  const [busy, wait] = React.useState(false);
  const [failed, fail] = React.useState(false);
  async function read() {
    wait(true);
    fail(false);
    show(undefined);
    try {
      const result = (await getBackendSrv().post(
        base + "interventions/advice/" + profile,
        {},
      )) as Lesson;
      if (result.profile !== profile || !result.counts) throw Error();
      show(result);
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  const labels: Labels = {
    target: profiles[profile].verify,
    compare: {
      channels: t(
        "Compare channel filters and read permissions against the snapshot before retrying Security.",
        "Security kanalını yeniden denemeden önce filtreleri ve okuma yetkilerini önceki kopyayla karşılaştır.",
      ),
      alloy: t(
        "Compare the startup log and heartbeat timestamps. Check the agent configuration before a restart.",
        "Başlangıç günlüğü ile yaşam sinyali zamanını karşılaştır. Yeniden başlatmadan önce ajan ayarlarını kontrol et.",
      ),
      disk: t(
        "Compare growth with the available reserve. Recalculate the space required to keep 20% free.",
        "Büyümeyi ayrılan kapasiteyle karşılaştır. %20 boş alanı koruyacak kapasiteyi yeniden hesapla.",
      ),
      monitor: t(
        "Compare the old and new routes. Verify service readiness before switching again.",
        "Eski ve yeni yolu karşılaştır. Yeniden geçişten önce servisin hazır olduğunu doğrula.",
      ),
      drift: t(
        "Compare the approved revision with the loaded settings. Inspect the reload error.",
        "Onaylı sürümle yüklenen ayarları karşılaştır. Yeniden yükleme hatasını incele.",
      ),
    }[profile],
    logs: t(
      "Inspect the worker logs and confirm recovery first.",
      "Önce çalıştırıcı günlüklerini incele ve geri dönüşü doğrula.",
    ),
  };
  const outcomes: Labels = {
    healthy: t("Successful", "Başarılı"),
    restored: t("Failed, restored", "Başarısız, geri alındı"),
    failed: t("Unverified", "Doğrulanamadı"),
  };
  return (
    <article>
      <div className="line">
        <h3>{t("Intervention case memory", "Müdahale vaka hafızası")}</h3>
        {!selected && (
          <select
            aria-label={t("Case profile", "Vaka türü")}
            value={choice}
            disabled={busy}
            onChange={(e) => {
              pick(e.target.value as ResponseKey);
              show(undefined);
              fail(false);
            }}
          >
            {Object.entries(profiles).map(([k, p]) => (
              <option key={k} value={k}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        <button disabled={busy || !enabled} onClick={read}>
          {busy
            ? t("Analyzing…", "İnceleniyor…")
            : t("Analyze outcomes", "Sonuçları analiz et")}
        </button>
      </div>
      <small>
        {t(
          "Last 100 rehearsals of this type. A rollback counts as a failed intervention. Lab results never authorize changes.",
          "Bu türün son 100 provası. Geri alınan müdahale başarısız sayılır. Laboratuvar sonuçları değişiklik yetkisi vermez.",
        )}
      </small>
      {!enabled && (
        <p>
          {t(
            "Analysis unavailable under the current policy.",
            "Mevcut politikada analiz kullanılamıyor.",
          )}
        </p>
      )}
      {failed && (
        <p role="alert">
          {t(
            "Memory unavailable. Check the lab worker.",
            "Hafızaya erişilemiyor. Laboratuvar çalıştırıcısını kontrol edin.",
          )}
        </p>
      )}
      {record &&
        (record.last ? (
          <>
            <div className="totals">
              {Object.entries(record.counts).map(([k, n]) => (
                <article key={k}>
                  <small>{outcomes[k]}</small>
                  <b>{n}</b>
                </article>
              ))}
              <article>
                <small>{t("Evidence score", "Kanıt puanı")}</small>
                <b>{record.score}/100</b>
                <small>
                  {t(
                    "100 × successes / (attempts + 2)",
                    "100 × başarı / (deneme + 2)",
                  )}
                </small>
              </article>
            </div>
            <p>
              {t("Latest outcome", "Son durum")} · {outcomes[record.last]}
            </p>
            <div className="accent">
              <small>{t("Katvero recommendation", "Katvero önerisi")}</small>
              <p>{labels[record.step]}</p>
            </div>
            <small>
              {record.model
                ? t("Local LLM", "Yerel LLM") + " · " + labels[record.model]
                : t(
                    "LLM unavailable. Using history only.",
                    "LLM erişilemiyor. Yalnız geçmiş kullanılıyor.",
                  )}
            </small>
          </>
        ) : (
          <p>
            {t(
              "No completed rehearsal for this profile.",
              "Bu türde tamamlanmış prova yok.",
            )}
          </p>
        ))}
    </article>
  );
}

type Rehearsal = {
  Gate: string;
  Score: number;
  PolicyRevision: number;
  ID: string;
  Scenario: string;
  State: string;
  Owner: string;
  Reviewer: string;
  Runner: string;
  Created: number;
  Decided: number;
  Started: number;
  Finished: number;
  CanReview: boolean;
};
type ProtectionReport = {
  catalog?: string[];
  profile: string;
  target: string;
  retention: string;
  source: string;
  due: number;
  drillDue: number;
  lastDrill: number;
  duration: number;
  age: number;
  rpo: number;
  rto: number;
  s3: number;
  sftp: number;
  points: number;
  alerts: string[];
  history: { code: string; active: boolean; at: number }[];
};
function ProtectionPanel({
  t,
  p,
  blocked,
  submit,
}: {
  t: Translator;
  p: ProtectionReport;
  blocked: boolean;
  submit: (path: string) => Promise<void>;
}) {
  const [schedule, setSchedule] = React.useState(p.profile);
  const [destination, setDestination] = React.useState(p.target);
  const [keep, setKeep] = React.useState(p.retention);
  const when = (stamp: number) =>
    stamp ? new Date(stamp * 1000).toLocaleString(t("en-GB", "tr-TR")) : "—";
  const elapsed = (n: number) =>
    n < 0
      ? "—"
      : n < 60
        ? n + " " + t("s", "sn")
        : Math.floor(n / 60) +
          " " +
          t("min", "dk") +
          " " +
          (n % 60) +
          " " +
          t("s", "sn");
  const reasons: Labels = {
    backup: t(
      "Backup missed. Check the worker and storage, then retry.",
      "Yedek alınamadı. İşleyici ve depolamayı kontrol edip tekrar deneyin.",
    ),
    integrity: t(
      "Archive invalid. Check the original archive and key.",
      "Arşiv doğrulanamadı. Orijinal arşivi ve anahtarı kontrol edin.",
    ),
    s3: t(
      "S3 copy failed. Check the target and repeat backup.",
      "S3 kopyalanamadı. Hedefi kontrol edip yedeği tekrarlayın.",
    ),
    sftp: t(
      "SFTP copy failed. Check the target and host key.",
      "SFTP kopyalanamadı. Hedefi ve sunucu anahtarını kontrol edin.",
    ),
    drill: t(
      "Restore failed. Check Docker and verify the archive.",
      "Kurtarma başarısız. Docker ve arşiv bütünlüğünü kontrol edin.",
    ),
    rpo: t(
      "RPO exceeded. Refresh the oldest required copy.",
      "RPO aşıldı. En eski zorunlu kopyayı güncelleyin.",
    ),
    rto: t(
      "RTO exceeded. Inspect startup and restore times.",
      "RTO aşıldı. Başlatma ve geri yükleme sürelerini inceleyin.",
    ),
    scheduler: t("Check the scheduling worker.", "Zamanlayıcıyı kontrol edin."),
  };
  const targets: Labels = {
    local: t("Local", "Yerel"),
    s3: "S3",
    sftp: "SFTP",
    both: "S3 + SFTP",
  };
  return (
    <>
      <article>
        <div className="line">
          <h3>{t("Backup policy", "Yedekleme politikası")}</h3>
          <small>
            {t("Retained points", "Saklanan kopyalar")} · {p.points}
          </small>
        </div>
        <div className="tools">
          <label>
            {t("Backup / drill", "Yedek / prova")}{" "}
            <select
              disabled={blocked}
              value={schedule}
              onChange={(e) => setSchedule(e.target.value)}
            >
              <option value="off">{t("Manual", "Elle")}</option>
              <option value="hourly">
                {t("Hourly / daily", "Saatlik / günlük")}
              </option>
              <option value="daily">
                {t("Daily / weekly", "Günlük / haftalık")}
              </option>
            </select>
          </label>
          <label>
            {t("Lab target", "Laboratuvar hedefi")}{" "}
            <select
              disabled={blocked}
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
            >
              {Object.entries(targets).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("Daily / weekly / monthly", "Günlük / haftalık / aylık")}{" "}
            <select
              disabled={blocked}
              value={keep}
              onChange={(e) => setKeep(e.target.value)}
            >
              <option value="standard">7 / 4 / 6</option>
              <option value="extended">14 / 8 / 12</option>
            </select>
          </label>
          <button
            disabled={blocked}
            onClick={() =>
              submit("policy/" + schedule + "/" + destination + "/" + keep)
            }
          >
            {t("Save backup policy", "Yedekleme politikasını kaydet")}
          </button>
        </div>
        <small>
          {t(
            "Only local test endpoints. Saving copies the current archive to selected targets and applies retention.",
            "Yalnız yerel test hedefleri kullanılır. Kaydettiğinizde mevcut arşiv seçili hedeflere kopyalanır ve saklama politikası uygulanır.",
          )}
        </small>
        <div className="flow">
          <section>
            <h4>{t("Next backup", "Sonraki yedek")}</h4>
            {when(p.due)}
            <p>
              {t("Next drill", "Sonraki prova")} · {when(p.drillDue)}
            </p>
          </section>
          <section>
            <h4>RPO · {p.rpo ? elapsed(p.rpo) : "—"}</h4>
            {t("Oldest required copy", "En eski zorunlu kopya")} ·{" "}
            {elapsed(p.age)}
          </section>
          <section>
            <h4>RTO · {p.rto ? p.rto + " " + t("s", "sn") : "—"}</h4>
            {t("Last drill", "Son prova")} ·{" "}
            {p.duration ? elapsed(p.duration) : "—"}
            <p>
              {t("Last success", "Son başarı")} · {when(p.lastDrill)}
            </p>
          </section>
        </div>
        {(["s3", "sftp"] as const)
          .filter((k) => p.target === k || p.target === "both")
          .map((k) => (
            <div className="line" key={k}>
              <p>
                {targets[k]} · {when(p[k])}
              </p>
              <button
                disabled={blocked || !p[k]}
                onClick={() => submit("restore-" + k)}
              >
                {t("Test restore from ", "Geri yükleme provası · ") +
                  targets[k]}
              </button>
            </div>
          ))}
        {p.catalog?.length ? (
          <details>
            <summary>
              {t("Local recovery points", "Yerel kurtarma noktaları")}
            </summary>
            {p.catalog
              .filter((n) => /^[0-9]{10}-[a-f0-9]{16}[.]kv$/.test(n))
              .map((n) => (
                <div className="line" key={n}>
                  <p>{when(Number(n.slice(0, 10)))}</p>
                  <button
                    disabled={blocked}
                    onClick={() => submit("point/" + n)}
                  >
                    {t("Test this point", "Bu kopyayı sına")}
                  </button>
                </div>
              ))}
          </details>
        ) : null}
      </article>
      <article>
        <h3>
          {t("Backup alerts", "Yedekleme alarmları")} · {p.alerts.length}
        </h3>
        {p.alerts.map((k) => (
          <p role="alert" key={k}>
            {reasons[k]}
          </p>
        ))}
        {p.history.length > 0 && (
          <details>
            <summary>{t("Recent changes", "Son değişiklikler")}</summary>
            {p.history
              .slice()
              .reverse()
              .map((e, i) => (
                <p key={i}>
                  {when(e.at)} ·{" "}
                  {e.active ? t("Opened", "Açıldı") : t("Resolved", "Kapandı")}{" "}
                  · {e.code.toUpperCase()}
                </p>
              ))}
          </details>
        )}
      </article>
    </>
  );
}

type RecoveryReport = {
  protection?: ProtectionReport;
  state: string;
  created: number;
  size: number;
  cases: number;
  policies: number;
  settings: number;
  queue: number;
  waiting: number;
  audit: number;
  seconds: number;
};
function RecoveryCenter({ t }: { t: Translator }) {
  const [data, show] = React.useState<RecoveryReport>();
  const [busy, wait] = React.useState("");
  const [error, fail] = React.useState(false);
  const states: Labels = {
    empty: t("No backup yet", "Henüz yedek yok"),
    saved: t("Encrypted backup saved", "Şifreli yedek kaydedildi"),
    verified: t("Integrity verified", "Bütünlük doğrulandı"),
    restoring: t(
      "Starting a clean lab and checking the restored data…",
      "Boş laboratuvar başlatılıyor ve geri yüklenen veriler doğrulanıyor…",
    ),
    restored: t("Recovery drill passed", "Kurtarma provası başarılı"),
    failed: t(
      "Drill failed. Check Docker and lab dependencies.",
      "Prova başarısız. Docker ve laboratuvar bağımlılıklarını kontrol edin.",
    ),
    invalid: t(
      "Verification failed. Preserve the archive and check its original key.",
      "Doğrulama başarısız. Arşivi koruyun ve orijinal anahtarı kontrol edin.",
    ),
    error: t(
      "Backup failed. Check storage and retry.",
      "Yedek alınamadı. Depolamayı kontrol edip tekrar deneyin.",
    ),
  };
  async function load(action = "") {
    wait(action || "read");
    fail(false);
    try {
      const result = action
        ? ((await getBackendSrv().post(
            base + "recovery/" + action,
            {},
          )) as RecoveryReport)
        : await getBackendSrv().get<RecoveryReport>(base + "recovery");
      if (!Object.prototype.hasOwnProperty.call(states, result.state))
        throw Error();
      show(result);
    } catch {
      fail(true);
    } finally {
      wait("");
    }
  }
  React.useEffect(() => {
    void load();
  }, []);
  const running = data?.state === "restoring";
  React.useEffect(() => {
    if ((!running && !data?.protection) || busy || error) return;
    const timer = setTimeout(() => void load(), running ? 3000 : 30000);
    return () => clearTimeout(timer);
  }, [running, busy, error, data]);
  const blocked = !!busy || running;
  const ready =
    data && ["verified", "saved", "restored", "failed"].includes(data.state);
  return (
    <>
      <article>
        <div className="line">
          <h3>{t("Latest recovery point", "Son kurtarma noktası")}</h3>
          <button disabled={!!busy} onClick={() => load()}>
            {t("Refresh status", "Durumu yenile")}
          </button>
        </div>
        <p role="status">
          {data
            ? states[data.state]
            : t("Checking archive", "Arşiv kontrol ediliyor")}
        </p>
        {error && (
          <p role="alert">
            {t(
              "Request not confirmed. Refresh after the current job finishes.",
              "İşlem doğrulanamadı. Devam eden iş bitince durumu yenileyin.",
            )}
          </p>
        )}
        {data?.created ? (
          <>
            <small>
              {new Date(data.created * 1000).toLocaleString(
                t("en-GB", "tr-TR"),
              )}{" "}
              · {Math.ceil(data.size / 1024)} KiB · AES-256-GCM
            </small>
            <div className="flow">
              {(
                [
                  [t("Case history", "Vaka hafızası"), data.cases],
                  [t("Policy revisions", "Politika sürümleri"), data.policies],
                  [t("Settings records", "Ayar kayıtları"), data.settings],
                  [t("Queue records", "Kuyruk kayıtları"), data.queue],
                  [t("Waiting", "Bekleyen"), data.waiting],
                  [t("Audit records", "Denetim kayıtları"), data.audit],
                ] as const
              ).map(([label, n]) => (
                <section key={label}>
                  <h4>{label}</h4>
                  <strong>{n}</strong>
                </section>
              ))}
            </div>
          </>
        ) : null}
        <div className="tools">
          <button
            disabled={!data || blocked || error || data.state === "invalid"}
            onClick={() => load("backup")}
          >
            {t("Create backup", "Yedek oluştur")}
          </button>
          <button
            disabled={blocked || data?.state === "empty"}
            onClick={() => load("verify")}
          >
            {t("Verify archive", "Arşivi doğrula")}
          </button>
        </div>
        <small>
          {t(
            "Encrypted recovery points follow the retention policy. Keep the recovery key separately.",
            "Şifreli kopyalar saklama politikasına göre korunur. Kurtarma anahtarını ayrıca saklayın.",
          )}
        </small>
      </article>
      {data?.protection && (
        <ProtectionPanel
          key={[
            data.protection.profile,
            data.protection.target,
            data.protection.retention,
          ].join("-")}
          t={t}
          p={data.protection}
          blocked={blocked || error}
          submit={load}
        />
      )}
      <article>
        <h3>{t("Isolated restore", "Yalıtılmış geri yükleme")}</h3>
        <p>
          {t(
            "Restore into a temporary Grafana lab with the queue paused and schedules disabled. The lab is removed after verification. The source remains unchanged.",
            "Geçici Grafana ortamında kuyruk durdurulmuş, zamanlama kapalı olarak geri yüklenir. Doğrulama sonrası geçici ortam kaldırılır. Kaynak değişmez.",
          )}
        </p>
        {data?.state === "restored" && (
          <p>
            {data.protection?.source === "history"
              ? t("History", "Geçmiş")
              : data.protection?.source === "local"
                ? t("Local", "Yerel")
                : data.protection?.source?.toUpperCase()}{" "}
            · {t("Recovery time", "Kurtarma süresi")} · {data.seconds}{" "}
            {t("seconds", "saniye")}
          </p>
        )}
        <button
          disabled={!ready || blocked || error}
          onClick={() => load("restore")}
        >
          {t("Run recovery drill", "Kurtarma provası başlat")}
        </button>
      </article>
    </>
  );
}

type ContinuityReport = {
  Paused: boolean;
  Waiting: number;
  Retry: number;
  Dead: number;
  Merged: number;
  Running: number;
  Starts: number;
  ProfileLimit: number;
  GlobalLimit: number;
  Window: number;
  Merge: number;
  Worker: boolean;
  Model: boolean;
  Memory: boolean;
  Ansible: boolean;
};
function Continuity({ t }: { t: Translator }) {
  const [report, setReport] = React.useState<ContinuityReport | null>();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState(false);
  const [revision, refresh] = React.useState(0);
  React.useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const data = await getBackendSrv().get<ContinuityReport>(
          base + "continuity",
        );
        if (active) setReport(typeof data?.Paused === "boolean" ? data : null);
      } catch {
        if (active) setReport(null);
      }
      if (active) timer = setTimeout(read, 8000);
    }
    if (!busy) void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [busy, revision]);
  async function change() {
    setBusy(true);
    setError(false);
    try {
      await getBackendSrv().post(
        base + "continuity/" + (report?.Paused ? "resume" : "stop"),
        {},
      );
      setReport(undefined);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
      refresh((v) => v + 1);
    }
  }
  return (
    <article>
      <div className="line">
        <h3>
          {t("Operational continuity", "Operasyonel süreklilik")} ·{" "}
          {report === null
            ? t("Status unavailable", "Durum alınamadı")
            : !report
              ? t("Checking", "Kontrol ediliyor")
              : report.Paused
                ? t("Paused", "Durduruldu")
                : t("Active", "Etkin")}
        </h3>
        <button disabled={busy} onClick={change}>
          {report?.Paused
            ? t("Resume queue", "Kuyruğu sürdür")
            : t("Emergency stop", "Acil durdur")}
        </button>
      </div>
      <small>
        {t(
          "Stop blocks new runs. Alerts still queue and running checks and rollbacks can finish.",
          "Durdurma yeni müdahaleleri engeller. Alarmlar kuyruğa alınır, devam eden kontroller ve geri dönüşler tamamlanabilir.",
        )}
      </small>
      {error && (
        <p role="alert">
          {t("Switch change unconfirmed", "Durum değişikliği doğrulanamadı")}
        </p>
      )}
      {report && (
        <>
          <div className="flow">
            <section>
              <h4>{t("Queue", "Kuyruk")}</h4>
              <p>
                {t("Waiting", "Bekleyen")} {report.Waiting} ·{" "}
                {t("Retry", "Tekrar")} {report.Retry} ·{" "}
                {t("Needs review", "İncelenmeli")} {report.Dead}
              </p>
              <small>
                {t("Merged", "Birleştirilen")} {report.Merged} · {report.Merge}{" "}
                {t("s window", "sn pencere")}
              </small>
            </section>
            <section>
              <h4>
                {t("Limits", "Sınırlar")} · {report.Window / 60}{" "}
                {t("min", "dk")}
              </h4>
              <p>
                {t("Running", "Çalışan")} {report.Running}/1 ·{" "}
                {t("Starts", "Başlatılan")} {report.Starts}/{report.GlobalLimit}
              </p>
              <small>
                {report.ProfileLimit} {t("starts per type", "başlatma / tür")}
              </small>
            </section>
            <section>
              <h4>{t("Service health", "Servis sağlığı")}</h4>
              {(["Worker", "Memory", "Model", "Ansible"] as const).map((k) => (
                <div key={k}>
                  <small>
                    {
                      {
                        Worker: t("Worker", "İşleyici"),
                        Memory: t("Case memory", "Vaka hafızası"),
                        Model: "LLM",
                        Ansible: "Ansible",
                      }[k]
                    }{" "}
                    ·{" "}
                    {report[k]
                      ? t("Healthy", "Sağlıklı")
                      : t("Unverified", "Doğrulanamadı")}
                  </small>
                </div>
              ))}
            </section>
          </div>
        </>
      )}
    </article>
  );
}

type Operation = {
  Count: number;
  Attempts: number;
  ID: string;
  Profile: ResponseKey;
  Mode: string;
  Created: number;
  State: string;
  Level: number;
  Revision: number;
  Model: string;
  Step: string;
  Score: number;
  Previous: string;
  Plan: string;
  Gate: string;
};
function Operations({ t, manage }: { t: Translator; manage: () => void }) {
  const catalog = responseCatalog(t);
  const [profile, pick] = React.useState<ResponseKey>("channels");
  const [mode, select] = React.useState("normal");
  const [rules, policy] = React.useState<Authority[]>([]);
  const [rows, show] = React.useState<Operation[]>([]);
  const [busy, wait] = React.useState("");
  const [error, fail] = React.useState(false);
  const current = rules.find((r) => r.Profile === profile);
  const states: Labels = {
    observed: t("Observed", "İzlendi"),
    queued: t("Queued", "Kuyrukta"),
    retry: t("Retry scheduled", "Tekrar planlandı"),
    dead: t("Needs review", "İnceleme gerekli"),
    analyzing: t("Analyzing", "İnceleniyor"),
    analyzed: t("Analyzed", "Analiz edildi"),
    checking: t("Preflight", "Ön kontrol"),
    blocked: t("Preflight failed", "Ön kontrol başarısız"),
    planned: t("Plan only", "Yalnız plan"),
    pending: t("Awaiting approval", "Onay bekliyor"),
    approved: t("Approved", "Onaylandı"),
    running: t("Running", "Çalışıyor"),
    healthy: t("Health verified", "Sağlık doğrulandı"),
    restored: t("Restored", "Geri alındı"),
    failed: t("Unverified", "Doğrulanamadı"),
    unknown: t("Unknown", "Belirsiz"),
    rejected: t("Rejected", "Reddedildi"),
    expired: t("Expired", "Süresi doldu"),
    superseded: t("Policy changed", "Politika değişti"),
  };
  const steps: Labels = {
    compare: t("Compare snapshots", "Kopyaları karşılaştır"),
    target: t(
      "Verify prerequisites and health",
      "Önkoşulları ve sağlığı doğrula",
    ),
    logs: t("Inspect logs", "Günlükleri incele"),
  };
  async function load(path = "") {
    wait(path || "refresh");
    fail(false);
    try {
      if (path) await getBackendSrv().post(base + path, {});
      const result = await getBackendSrv().get<Operation[]>(
        base + "operations",
      );
      if (
        !Array.isArray(result) ||
        result.some(
          (r) =>
            !Object.hasOwnProperty.call(catalog, r.Profile) ||
            !states[r.State] ||
            !/^[a-f0-9]{32}$/.test(r.ID) ||
            (r.Plan && !/^[a-f0-9]{32}$/.test(r.Plan)),
        )
      )
        throw Error();
      policy(await readAuthorities());
      show(result);
    } catch {
      fail(true);
    } finally {
      wait("");
    }
  }
  React.useEffect(() => {
    void load();
  }, []);
  React.useEffect(() => {
    if (busy || error) return;
    const delay = rows.some((r) =>
      ["retry", "queued", "analyzing", "checking", "running"].includes(r.State),
    )
      ? 3000
      : 15000;
    const timer = setTimeout(() => void load(), delay);
    return () => clearTimeout(timer);
  }, [rows, busy, error]);
  function fire() {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    return load("operations/emit/" + profile + "/" + mode + "/" + id);
  }
  return (
    <>
      <Continuity t={t} />
      <article>
        <div className="line">
          <h3>{t("Synthetic alert", "Örnek alarm")}</h3>
          <button disabled={!!busy} onClick={manage}>
            {t("Manage policies", "Politikaları yönet")}
          </button>
        </div>
        <div className="tools">
          <select
            disabled={!!busy}
            aria-label={t("Alert type", "Alarm türü")}
            value={profile}
            onChange={(e) => pick(e.target.value as ResponseKey)}
          >
            {Object.entries(catalog).map(([k, p]) => (
              <option key={k} value={k}>
                {p.name}
              </option>
            ))}
          </select>
          <select
            disabled={!!busy}
            aria-label={t("Health scenario", "Sağlık senaryosu")}
            value={mode}
            onChange={(e) => select(e.target.value)}
          >
            <option value="normal">
              {t("Healthy after change", "Müdahale sonrası sağlıklı")}
            </option>
            <option value="fault">{catalog[profile].fault}</option>
          </select>
          <button disabled={!!busy || error || !current} onClick={fire}>
            {t("Send lab alert", "Laboratuvar alarmı gönder")}
          </button>
          <button disabled={!!busy} onClick={() => load()}>
            {t("Refresh operations", "Operasyonları yenile")}
          </button>
        </div>
        {current && (
          <p>
            {catalog[profile].target} · {current.Level} ·{" "}
            {authorityLevels(t)[current.Level]} · {catalog[profile].change}
          </p>
        )}
        <small>
          {t(
            "Only synthetic alerts. The latest policy is checked on arrival. Level 4 can run a temporary Ansible rehearsal immediately.",
            "Yalnız örnek alarmlar. Alarm geldiğinde güncel politika kontrol edilir. Seviye 4 geçici Ansible provasını hemen başlatabilir.",
          )}
        </small>
      </article>
      {busy && <p role="status">{t("Processing…", "İşleniyor…")}</p>}
      {error && (
        <p role="alert">
          {t(
            "Result unconfirmed. Refresh before sending another alert.",
            "Sonuç doğrulanamadı. Yeni alarm göndermeden önce listeyi yenileyin.",
          )}
        </p>
      )}
      <div className="totals">
        {[
          [t("Recent alerts", "Son alarmlar"), rows.length],
          [states.pending, rows.filter((r) => r.State === "pending").length],
          [states.healthy, rows.filter((r) => r.State === "healthy").length],
          [states.restored, rows.filter((r) => r.State === "restored").length],
        ].map(([label, value]) => (
          <article key={label}>
            <small>{label}</small>
            <b>{value}</b>
          </article>
        ))}
      </div>
      <h3>{t("Latest 50 operations", "Son 50 operasyon")}</h3>
      {!rows.length && !busy && !error && (
        <p>
          {t(
            "No alerts in this lab session.",
            "Bu laboratuvar oturumunda alarm yok.",
          )}
        </p>
      )}
      {rows.map((row) => {
        const item = catalog[row.Profile];
        const decision = (op: string, text: string) => (
          <button
            disabled={!!busy || error}
            onClick={() => load("interventions/" + op + "/" + row.Plan)}
          >
            {text}
          </button>
        );
        return (
          <article key={row.ID}>
            <div className="line">
              <b>
                {item.name} · #{row.ID.slice(0, 8)}
              </b>
              <b className={row.State === "healthy" ? "low" : "medium"}>
                {states[row.State]}
              </b>
            </div>
            <small>
              {new Date(row.Created * 1000).toLocaleString(t("en-GB", "tr-TR"))}{" "}
              · {item.target} · {row.Count || 1} {t("alert(s)", "alarm")} ·{" "}
              {row.Attempts || 0} {t("attempt(s)", "deneme")} ·{" "}
              {row.Mode === "fault"
                ? item.fault
                : t("Normal test", "Normal test")}
            </small>
            <div className="flow">
              <section>
                <h4>{t("AI analysis", "AI analizi")}</h4>
                {row.Step ? (
                  <>
                    <p>{steps[row.Step]}</p>
                    <small>
                      {row.Model
                        ? "LLM · " + steps[row.Model]
                        : t("Model unavailable", "Model erişilemiyor")}
                    </small>
                    <p>
                      {t("Previous outcome", "Önceki sonuç")} ·{" "}
                      {states[row.Previous] || "—"} ·{" "}
                      {row.Score >= 0 ? row.Score + "/100" : "—"}
                    </p>
                  </>
                ) : (
                  "—"
                )}
              </section>
              <section>
                <h4>
                  {t("Policy", "Politika")} #{row.Revision}
                </h4>
                <p>
                  {row.Level} · {authorityLevels(t)[row.Level]}
                </p>
                <small>{policyReasons(t)[row.Gate] || states[row.State]}</small>
              </section>
              <section>
                <h4>Ansible {row.Plan && "#" + row.Plan.slice(0, 8)}</h4>
                {row.Plan ? <p>{item.change}</p> : "—"}
                {row.State === "pending" && row.Plan && (
                  <div className="tools">
                    {decision("approve", t("Approve plan", "Planı onayla"))}
                    {decision("reject", t("Reject plan", "Planı reddet"))}
                  </div>
                )}
                {row.State === "approved" &&
                  row.Plan &&
                  decision("run", t("Start rehearsal", "Provayı başlat"))}
              </section>
              <section>
                <h4>{t("Health and learning", "Sağlık ve öğrenme")}</h4>
                {row.State === "healthy"
                  ? t(
                      "Check passed. Success recorded in memory.",
                      "Kontrol geçti. Başarı hafızaya kaydedildi.",
                    )
                  : row.State === "restored"
                    ? t(
                        "Failure recorded. Rollback verified. The original issue remains.",
                        "Başarısızlık kaydedildi. Geri dönüş doğrulandı. İlk sorun devam ediyor.",
                      )
                    : ["failed", "unknown", "blocked"].includes(row.State)
                      ? t(
                          "Check the worker and recovery before retrying.",
                          "Tekrar denemeden önce çalıştırıcıyı ve geri dönüşü kontrol edin.",
                        )
                      : "—"}
              </section>
            </div>
          </article>
        );
      })}
    </>
  );
}

type PermitReport = {
  Now: number;
  Paused: boolean;
  Starts: number;
  Limit: number;
  Global: number;
  Window: number;
  TTL: number;
  Profiles: {
    Profile: ResponseKey;
    Mode: string;
    Approved: number;
    Epoch: number;
    Reason: string;
    Until: number;
    Starts: number;
  }[];
};
function AuthorityCenter({
  t,
  review,
}: {
  t: Translator;
  review: (target: ResponseKey) => void;
}) {
  const [data, set] = React.useState<{
    rules: Authority[];
    report: PermitReport;
  }>();
  const [key, select] = React.useState<ResponseKey>("channels");
  const [filter, filterBy] = React.useState("all");
  const [list, layout] = React.useState(false);
  const [busy, wait] = React.useState(false);
  const [dirty, edit] = React.useState(false);
  const [error, fail] = React.useState(false);
  const [feedback, notify] = React.useState("");
  const seq = React.useRef(0);
  const refresh = async () => {
    const id = ++seq.current;
    try {
      const [rules, report] = await Promise.all([
        readAuthorities(),
        getBackendSrv().get<PermitReport>(base + "interventions/authority"),
      ]);
      if (id === seq.current) {
        set({ rules, report });
        fail(false);
      }
    } catch {
      if (id === seq.current) fail(true);
    }
  };
  React.useEffect(() => {
    if (busy) return;
    let timer: ReturnType<typeof setTimeout>,
      closed = false;
    const poll = async () => {
      await refresh();
      if (!closed) timer = setTimeout(poll, 10000);
    };
    void poll();
    return () => {
      closed = true;
      seq.current++;
      clearTimeout(timer);
    };
  }, [busy]);
  const action = async (path: string) => {
    wait(true);
    notify("");
    try {
      await getBackendSrv().post(base + path, {});
      if (path.startsWith("interventions/policy/")) edit(false);
      notify(t("Decision saved", "Karar kaydedildi"));
    } catch {
      notify(
        t(
          "Action not confirmed. Check the updated state.",
          "İşlem doğrulanamadı. Güncel durumu kontrol edin.",
        ),
      );
    } finally {
      await refresh();
      wait(false);
    }
  };
  const selectedRevision = data?.rules.find((x) => x.Profile === key)?.Revision;
  React.useEffect(() => edit(false), [key, selectedRevision, filter]);
  const catalog = responseCatalog(t);
  const retry = (
    <button disabled={busy} onClick={() => void refresh()}>
      {t("Refresh", "Yenile")}
    </button>
  );
  if (!data)
    return (
      <p>
        {error
          ? t("Status unavailable", "Durum alınamadı")
          : t("Loading…", "Yükleniyor…")}{" "}
        {retry}
      </p>
    );
  const { report: r, rules } = data;
  const rows = rules.map((rule) => ({
    ...rule,
    ...r.Profiles.find((p) => p.Profile === rule.Profile)!,
  }));
  const groups = [
    ["all", t("All types", "Tüm türler")],
    ["auto", t("Level 4", "Seviye 4")],
    ["active", t("Permitted", "İzin verilen")],
    ["risk", t("High risk", "Yüksek risk")],
  ];
  const subset = (group: string) =>
    rows.filter(
      (v) =>
        group === "all" ||
        (group === "auto"
          ? v.Level === 4
          : group === "risk"
            ? v.Risk === "high"
            : !!v.Mode),
    );
  const visible = subset(filter);
  const rule = visible.find((v) => v.Profile === key) || visible[0];
  const item = rule && catalog[rule.Profile];
  const reasons: Labels = {
    granted: t("Granted", "Yetki verildi"),
    spent: t("Used", "Kullanıldı"),
    revoked: t("Revoked", "Geri çekildi"),
    expired: t("Expired", "Süre doldu"),
    failure: t("Revoked after failure", "Hata sonrası iptal"),
    invalid: t("Conditions failed", "Koşullar sağlanmadı"),
    policy: t("Policy updated", "Politika güncellendi"),
    paused: t("Emergency stop", "Acil durdurma"),
  };
  const levels = authorityLevels(t);
  const risk = ["low", "medium", "high"];
  const blocked = busy || error || dirty;
  const permit = (mode: string) =>
    action(
      "interventions/authority/" +
        [rule.Profile, mode, rule.Revision, rule.Epoch].join("/"),
    );
  return (
    <div className="kv-auth">
      <style>{`
.kv-auth{--edge:#28384d;--sky:#5cdcf4;background:#0a111c;color:#eaf3fa;border:1px solid var(--edge);border-radius:14px;overflow:hidden;font:14px/1.5 system-ui;container-type:inline-size}
.kv-auth .ka-top,.kv-auth .ka-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.kv-auth .ka-top{padding:16px;border-bottom:1px solid var(--edge);background:#111c2a}
.kv-auth .ka-top strong{margin-right:auto}
.kv-auth .ka-body{display:grid;grid-template-columns:155px minmax(290px,1fr) minmax(290px,32%)}
.kv-auth .ka-filter,.kv-auth .ka-detail{padding:16px;background:#101925}
.kv-auth .ka-detail{border-left:1px solid var(--edge);min-width:0}
.kv-auth .ka-map{padding:22px 18px;background:radial-gradient(#263449 .85px,transparent 1px) 0 0/16px 16px}
.kv-auth .ka-root{border:1px solid #30697a;padding:10px 18px;border-radius:9px;background:#112b39;color:var(--sky);display:inline-block;font-weight:700}
.kv-auth .ka-node{padding:14px;text-align:left;display:block;position:relative;width:100%;margin:12px 0;white-space:normal;background:#152133;border:1px solid #30435c;border-radius:10px}
.kv-auth .ka-tree{padding-left:28px;position:relative}
.kv-auth .ka-tree .ka-node{margin:16px 0 0}
.kv-auth .ka-tree .ka-node:before{content:'';position:absolute;left:-19px;top:-18px;height:calc(50% + 18px);width:18px;border:solid #42748a;border-width:0 0 1px 1px;border-radius:0 0 0 7px}
.kv-auth .ka-tree .ka-node:not(:last-child):after{content:'';position:absolute;left:-19px;top:50%;height:52%;border-left:1px solid #42748a}
.kv-auth .ka-node i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:9px}
.kv-auth .ka-node b,.kv-auth .ka-filter b{float:right;color:var(--sky)}
.kv-auth .ka-node small{display:block;padding-left:17px;margin-top:6px}
.kv-auth button,.kv-auth select,.kv-auth input{font:inherit;color:inherit;background:#192a3d;border:1px solid #34485e;padding:7px 10px;border-radius:7px;cursor:pointer;max-width:100%}
.kv-auth button:hover,.kv-auth button[aria-pressed=true]{border-color:var(--sky);color:var(--sky);background:#102f41}
.kv-auth button:disabled{opacity:.5;cursor:default}
.kv-auth .ka-filter button{text-align:left;display:block;width:100%;margin:7px 0;font-size:13px}
.kv-auth .ka-stop{background:#421e2c;color:#ffadb6;border-color:#a14a60}
.kv-auth small,.kv-auth p{color:#adc0d4;font-size:13px}
.kv-auth .ka-detail article{background:transparent;padding:0;margin-top:18px;border:0;border-top:1px solid var(--edge)}
.kv-auth .ka-detail .tools{display:grid;gap:9px;margin:14px 0}
.kv-auth .ka-detail label,.kv-auth .ka-detail input,.kv-auth .ka-detail select{display:block;width:100%;box-sizing:border-box}
.kv-auth h3{color:#eaf3fa;font-size:16px;margin:10px 0}
@container(max-width:850px){.kv-auth .ka-body{grid-template-columns:1fr 1fr}.kv-auth .ka-filter{grid-column:1/-1}.kv-auth .ka-filter button{display:inline-block;width:auto;margin-right:5px}.kv-auth .ka-filter b{margin-left:8px}}
@container(max-width:590px){.kv-auth .ka-body{display:block}}
`}</style>
      <div className="ka-top">
        <strong>
          {t("Lab", "Laboratuvar")} ·{" "}
          {r.Paused
            ? t("Paused", "Durduruldu")
            : t("Queue open", "Kuyruk açık")}{" "}
          · {r.Starts}/{r.Global} {t("starts", "başlatma")} / {r.Window / 60}{" "}
          {t("min", "dk")}
        </strong>
        {retry}
        <button aria-pressed={!list} onClick={() => layout(false)}>
          {t("Map", "Harita")}
        </button>
        <button aria-pressed={list} onClick={() => layout(true)}>
          {t("List", "Liste")}
        </button>
        <button
          className="ka-stop"
          disabled={r.Paused && (busy || error)}
          onClick={() =>
            void action("continuity/" + (r.Paused ? "resume" : "stop"))
          }
        >
          {r.Paused
            ? t("Resume queue", "Kuyruğu sürdür")
            : t("Emergency stop", "Acil durdur")}
        </button>
      </div>
      <div role="status">
        {error
          ? t(
              "Stale data. Decisions locked.",
              "Veri güncel değil. Kararlar kilitli.",
            )
          : feedback}
      </div>
      <div className="ka-body">
        <div className="ka-filter">
          <small>{t("FILTERS", "FİLTRELER")}</small>
          {groups.map(([id, name]) => (
            <button
              key={id}
              disabled={dirty || busy}
              aria-pressed={filter === id}
              onClick={() => filterBy(id)}
            >
              <b>{subset(id).length}</b>
              {name}
            </button>
          ))}
          <p>
            {t(
              "Stop cancels approvals and blocks new starts. Running checks finish.",
              "Durdurma onayları iptal eder ve yeni işleri engeller. Başlamış kontroller tamamlanır.",
            )}
          </p>
        </div>
        <div className="ka-map">
          {!list && <div className="ka-root">Katvero · {visible.length}</div>}
          <div className={list ? "" : "ka-tree"}>
            {visible.map((v) => (
              <button
                key={v.Profile}
                className="ka-node"
                disabled={dirty || busy}
                aria-pressed={v === rule}
                onClick={() => select(v.Profile)}
              >
                <b>L{v.Level}</b>
                <i
                  style={{
                    background: r.Paused
                      ? "#fb7185"
                      : v.Mode
                        ? "#38e6b1"
                        : v.Level === 4
                          ? "#ffbf61"
                          : "#72aceb",
                  }}
                />
                {catalog[v.Profile].name}
                <small>
                  {catalog[v.Profile].target} · {v.Starts}/{r.Limit} ·{" "}
                  {r.Paused
                    ? reasons.paused
                    : v.Mode
                      ? reasons.granted
                      : v.Level === 4
                        ? t("Awaiting permit", "Yetki bekliyor")
                        : levels[v.Level]}
                </small>
              </button>
            ))}
            {!visible.length && (
              <p>{t("No matching types", "Eşleşen tür yok")}</p>
            )}
          </div>
        </div>
        {rule && (
          <div className="ka-detail">
            <small>
              {item.target} ·{" "}
              {item.high
                ? t("High risk", "Yüksek risk")
                : t("Medium risk", "Orta risk")}{" "}
              · ≥ {rule.Minimum}/100
            </small>
            <h3>{item.name}</h3>
            {item.change}
            <p>
              {t("Check", "Kontrol")} · {item.verify}
            </p>
            <p>
              {t("Last decision", "Son karar")} · {reasons[rule.Reason] || "—"}{" "}
              {rule.Mode &&
                " · " +
                  (rule.Mode === "fault"
                    ? t("Fault", "Hata")
                    : t("Normal", "Normal")) +
                  " · " +
                  new Date(rule.Until * 1000).toLocaleTimeString(
                    t("en-GB", "tr-TR"),
                  )}
            </p>
            <p>
              {t("Manual approvals", "Manuel onaylar")} · {rule.Approved || 0}
            </p>
            {rule.Level === 4 && (
              <>
                <p>
                  {t(
                    "One eligible run within",
                    "Tek uygun çalıştırma için süre",
                  )}{" "}
                  {r.TTL / 60} {t("min", "dk")}
                </p>
                {risk.indexOf(rule.Risk) > risk.indexOf(rule.MaxRisk) ? (
                  <p>{policyReasons(t).risk}</p>
                ) : r.Starts >= r.Global || rule.Starts >= r.Limit ? (
                  <p>{policyReasons(t).limited}</p>
                ) : (
                  !rule.Mode && (
                    <button
                      disabled={blocked || r.Paused || rule.Minimum > 98}
                      onClick={() => void permit("normal")}
                    >
                      {t("Authorize once", "Bir kez yetkilendir")}
                    </button>
                  )
                )}
              </>
            )}
            <div className="ka-row">
              <button
                disabled={busy || error || rule.Level < 3}
                onClick={() => void permit("revoke")}
              >
                {t("Revoke approvals", "Onayları geri çek")}
              </button>
              <button
                disabled={dirty || busy}
                onClick={() => review(rule.Profile)}
              >
                {t("Review plans", "Planları incele")}
              </button>
            </div>
            <PolicyPanel
              key={rule.Profile + rule.Revision}
              t={t}
              rule={rule}
              edit={edit}
              busy={busy || error}
              save={(path) => void action("interventions/" + path)}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function InterventionCenter({
  t,
  initial,
}: {
  t: Translator;
  initial: ResponseKey;
}) {
  const [plans, set] = React.useState<Rehearsal[]>([]);
  const [busy, wait] = React.useState("");
  const [failed, fail] = React.useState(false);
  const [fault, scenario] = React.useState(false);
  const profiles = responseCatalog(t);
  const [profile, pick] = React.useState<ResponseKey>(initial);
  const [rules, update] = React.useState<Authority[]>([]);
  const [dirty, edit] = React.useState(false);
  const rule = rules.find((a) => a.Profile === profile);
  const item = profiles[profile];
  const visible = plans.filter(
    (r) =>
      r.Scenario.startsWith(profile + "-") ||
      (profile === "channels" && !r.Scenario.includes("-")),
  );
  const title = (broken: boolean) =>
    broken ? item.fault : t("Healthy outcome", "Sağlıklı sonuç");
  const names: Labels = {
    superseded: t(
      "Policy changed · invalidated",
      "Politika değişti · geçersiz",
    ),
    planned: t("Plan only", "Yalnız plan"),
    pending: t("Awaiting approval", "Onay bekliyor"),
    approved: t("Ready for rehearsal", "Prova için hazır"),
    rejected: t("Rejected", "Reddedildi"),
    expired: t("Expired", "Süresi doldu"),
    running: t("Running", "Çalışıyor"),
    healthy: t("Health verified", "Sağlık doğrulandı"),
    restored: t("Rollback verified", "Geri dönüş doğrulandı"),
    failed: t("Verification failed", "Doğrulama başarısız"),
    unknown: t("Outcome unknown", "Sonuç belirsiz"),
  };
  const date = (s: number) =>
    new Date(s * 1000).toLocaleString(t("en-GB", "tr-TR"));
  async function request(path = "") {
    wait(path || "refresh");
    fail(false);
    try {
      if (path) await getBackendSrv().post(base + "interventions/" + path, {});
      const rows = await getBackendSrv().get<Rehearsal[]>(
        base + "interventions",
      );
      if (
        !Array.isArray(rows) ||
        rows.some((r) => !/^[a-f0-9]{32}$/.test(r.ID) || !names[r.State])
      )
        throw Error();
      const current = await readAuthorities();
      if (!Array.isArray(current) || current.length !== 5) throw Error();
      update(current);
      edit(false);
      set(rows);
    } catch {
      fail(true);
    } finally {
      wait("");
    }
  }
  React.useEffect(() => {
    void request();
  }, []);
  return (
    <>
      <div className="line">
        <small>
          {t(
            "Disposable lab · no live devices",
            "Geçici laboratuvar · canlı cihaz yok",
          )}
        </small>
        <button
          disabled={!!busy || (dirty && !failed)}
          onClick={() => request()}
        >
          {t("Refresh plans", "Planları yenile")}
        </button>
      </div>
      <h3>{t("Intervention catalog", "Müdahale kataloğu")}</h3>
      <div className="tools">
        {Object.entries(profiles).map(([k, p]) => (
          <button
            key={k}
            aria-pressed={k === profile}
            disabled={!!busy || dirty}
            className={k === profile ? "active" : ""}
            onClick={() => {
              pick(k as ResponseKey);
              scenario(false);
            }}
          >
            {p.name}
          </button>
        ))}
      </div>
      {rule && (
        <PolicyPanel
          t={t}
          rule={rule}
          key={profile + rule.Revision + String(failed)}
          edit={edit}
          busy={!!busy}
          save={request}
        />
      )}
      <div className="flow">
        <article>
          <small>01 · {t("Prerequisites", "Önkoşullar")}</small>
          <h3>{item.name}</h3>
          <p>
            {item.target} ·{" "}
            <span className={item.high ? "high" : "medium"}>
              {item.high
                ? t("High risk", "Yüksek risk")
                : t("Medium risk", "Orta risk")}
            </span>
          </p>
          <p>{item.prerequisite}</p>
        </article>
        <article>
          <small>02 · Ansible</small>
          <h3>{item.change}</h3>
          <p>
            {t(
              "One field on one synthetic device. Only a temporary JSON file changes.",
              "Bir örnek cihazda tek alan. Yalnız geçici JSON dosyası değişir.",
            )}
          </p>
        </article>
        <article>
          <small>03 · {t("Health and recovery", "Sağlık ve geri dönüş")}</small>
          <h3>{item.verify}</h3>
          <p>{item.undo}</p>
        </article>
      </div>
      {rule && rule.Level >= 2 && (
        <article>
          <div className="tools">
            <label>
              {t("Test scenario", "Test senaryosu")}{" "}
              <select
                disabled={!!busy}
                value={fault ? "fault" : "normal"}
                onChange={(e) => scenario(e.target.value === "fault")}
              >
                <option value="normal">{title(false)}</option>
                <option value="fault">{title(true)}</option>
              </select>
            </label>
            <button
              disabled={!!busy || failed || dirty}
              onClick={() =>
                request(
                  "plan/" +
                    profile +
                    "-" +
                    (fault ? "fault" : "normal") +
                    "/" +
                    rule.Revision +
                    "/" +
                    Array.from(
                      crypto.getRandomValues(new Uint8Array(16)),
                      (b) => b.toString(16).padStart(2, "0"),
                    ).join(""),
                )
              }
            >
              {rule.Level === 4
                ? t(
                    "Check and run if eligible",
                    "Kontrol et ve uygunsa çalıştır",
                  )
                : t("Check and prepare plan", "Kontrol et ve planla")}
            </button>
          </div>
          <small>
            {rule.Level === 2
              ? t(
                  "Only Ansible check mode is available.",
                  "Yalnız Ansible kontrol modu açıktır.",
                )
              : rule.Level === 4
                ? t(
                    "Only a synthetic fixture can run. Approval is required if any threshold fails.",
                    "Yalnız örnek cihazda çalışır. Eşikler sağlanmazsa onay gerekir.",
                  )
                : t(
                    "The lab planner runs Ansible in check mode. A different Grafana Admin must approve within 30 minutes. Starting the rehearsal is a separate step.",
                    "Laboratuvar planlayıcısı Ansible kontrolünü değişiklik yapmadan çalıştırır. Farklı bir Grafana yöneticisi 30 dakika içinde onaylamalıdır. Prova ayrıca başlatılır.",
                  )}
          </small>
        </article>
      )}
      {busy && (
        <p role="status">
          {busy.startsWith("run/")
            ? t(
                "Running Ansible and checking recovery…",
                "Ansible çalışıyor ve geri dönüş denetleniyor…",
              )
            : t("Checking plan…", "Plan kontrol ediliyor…")}
        </p>
      )}
      {failed && (
        <p role="alert">
          {t(
            "Result unconfirmed. Refresh the plan list before retrying. Check the local Ansible environment.",
            "Sonuç doğrulanamadı. Tekrar denemeden önce planları yenileyin. Yerel Ansible ortamını kontrol edin.",
          )}
        </p>
      )}
      {rule && rule.Level > 0 && (
        <ResponseMemory
          t={t}
          selected={profile}
          key={profile + JSON.stringify(visible.map((p) => p.State))}
        />
      )}
      <h3>{t("Plans and decision history", "Planlar ve karar geçmişi")}</h3>
      {!visible.length && !busy && !failed && (
        <p>
          {t(
            "No plans in this lab session.",
            "Bu laboratuvar oturumunda plan yok.",
          )}
        </p>
      )}
      {visible.map((p) => {
        const action = (op: string, label: string) => (
          <button
            disabled={!!busy || failed || dirty}
            onClick={() => request(op + "/" + p.ID)}
          >
            {label}
          </button>
        );
        return (
          <article key={p.ID}>
            <div className="line">
              <b>
                #{p.ID.slice(0, 8)} · {item.name} ·{" "}
                {title(p.Scenario.endsWith("fault"))}
              </b>
              <b className={p.State === "healthy" ? "low" : "medium"}>
                {names[p.State]}
              </b>
            </div>
            <p>
              {t("Check passed", "Ön kontrol geçti")} · {p.Owner} ·{" "}
              {date(p.Created)}
            </p>
            <p>
              {t("Policy", "Politika")} #{p.PolicyRevision} ·{" "}
              {policyReasons(t)[p.Gate]}{" "}
              {p.Score >= 0 ? " · " + p.Score + "/100" : ""}
            </p>
            {p.Decided > 0 && (
              <p>
                {p.State === "rejected"
                  ? t("Rejected by", "Reddeden")
                  : t("Approved by", "Onaylayan")}{" "}
                · {p.Reviewer} · {date(p.Decided)}
              </p>
            )}
            {p.Started > 0 && (
              <p>
                {t("Started by", "Başlatan")} · {p.Runner} · {date(p.Started)}{" "}
                {p.Finished > 0 ? " → " + date(p.Finished) : ""}
              </p>
            )}
            {rule && rule.Level >= 3 && p.State === "pending" && (
              <div className="tools">
                {p.CanReview ? (
                  <>
                    {action("approve", t("Approve plan", "Planı onayla"))}
                    {action("reject", t("Reject plan", "Planı reddet"))}
                  </>
                ) : (
                  t(
                    "Another administrator must review.",
                    "Başka bir yönetici incelemeli.",
                  )
                )}
              </div>
            )}
            {rule &&
              rule.Level >= 3 &&
              p.State === "approved" &&
              action("run", t("Start rehearsal", "Provayı başlat"))}
            {p.State === "restored" && (
              <p>
                {item.fault} ·{" "}
                {t(
                  "Original bytes and baseline state verified. The initial issue remains.",
                  "Önceki içerik ve başlangıç durumu doğrulandı. İlk sorun devam ediyor.",
                )}
              </p>
            )}
            {["failed", "unknown"].includes(p.State) && (
              <p role="alert">
                {t(
                  "Do not assume recovery. Check the worker and prepare a new plan.",
                  "Geri dönüş doğrulanamadı. Çalıştırıcıyı kontrol edip yeni plan hazırlayın.",
                )}
              </p>
            )}
          </article>
        );
      })}
    </>
  );
}

function LearningTrust({
  rows,
  labels,
  t,
  preview,
  intervene,
}: {
  rows: Observation[];
  labels: Labels;
  t: Translator;
  preview: () => void;
  intervene: () => void;
}) {
  const [limit, more] = React.useState(8);
  const gates: Labels = {
    past: t("Earlier record", "Önceki kayıt"),
    partial: t("Incomplete history", "Geçmiş eksik"),
    closed: t("Recovered", "Düzeldi"),
    miss: t("Recent feedback disagrees", "Son değerlendirme olumsuz"),
    evidence: t("More evidence needed", "Kanıt yetersiz"),
    unmapped: t("No matching profile", "Uygun profil yok"),
    excluded: t("No eligible prediction", "Geçerli ilk öneri yok"),
    candidate: t("Ansible simulation candidate", "Ansible simülasyon adayı"),
  };
  const candidate = (v: Observation) =>
    v.trust?.gate === "candidate" &&
    v.trust.task === "windows_logs" &&
    !!v.caseId &&
    v.seconds === null &&
    !!catalog.profiles.windows_logs;
  const list = rows
    .filter((v) => v.trust)
    .sort((a, b) => Number(candidate(b)) - Number(candidate(a)) || b.at - a.at);
  return (
    <article>
      <h3>{t("Learning and trust", "Öğrenme ve güven")}</h3>
      <p>
        {t("Recurring cases", "Tekrarlayan vakalar")} ·{" "}
        {
          list.filter((v) => v.trust!.prior > 0 && v.trust!.gate !== "past")
            .length
        }
        　 {t("Simulation candidates", "Simülasyon adayları")} ·{" "}
        {list.filter(candidate).length}
      </p>
      <small>
        {t(
          "Same site, host and signals for alerts or same test and error for checks. Multiple failures before recovery count once. Scores use earlier episodes across the available history.",
          "Alarmlar aynı saha, sunucu ve sinyallerle, testler aynı kontrol ve hatayla eşleşir. İyileşmeye kadar süren hatalar bir kez sayılır. Puan mevcut geçmişteki önceki kesintilere dayanır.",
        )}
      </small>
      <details>
        <summary>{t("How scoring works", "Puan nasıl hesaplanır?")}</summary>
        <p>
          {t(
            "100 × helpful first choices / (reviews of that choice + 2), rounded down. This is an evidence score, not a probability. Unreviewed and retrospective advice are excluded.",
            "100 × faydalı bulunan ilk öneri sayısı / (aynı önerinin değerlendirme sayısı + 2). Aşağı yuvarlanır. Puan kanıt gücünü gösterir. Değerlendirilmemiş ve iyileşme sonrası öneriler hesaba katılmaz.",
          )}
        </p>
        <p>
          {t(
            "Only the latest open alert with 5 or more wins, at least 70 points, positive latest review, complete history and a supported Windows profile qualifies. Preview uses a synthetic device only.",
            "Yalnız son açık alarm için en az 5 başarı, 70 puan, olumlu son değerlendirme, tam geçmiş ve uyumlu Windows profili gerekir. Önizleme yalnız örnek cihazı kullanır.",
          )}
        </p>
      </details>
      {list.length > 0 && (
        <div className="wrap">
          <table>
            <thead>
              <tr>
                {[
                  t("Case", "Vaka"),
                  t("First choice", "İlk öneri"),
                  t("Prior episodes", "Önceki kesintiler"),
                  t("Helpful / reviewed", "Faydalı / değerlendirilen"),
                  t("Trust", "Güven"),
                  t("Status", "Durum"),
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.slice(0, limit).map((v, i) => {
                const x = v.trust!;
                return (
                  <tr key={i}>
                    <td>
                      {v.caseId
                        ? "#" + v.caseId.slice(0, 8)
                        : v.stage + " · " + v.reason}
                      <br />
                      <small>
                        {new Date(v.at * 1000).toLocaleString(
                          t("en-GB", "tr-TR"),
                        )}
                      </small>
                    </td>
                    <td>{labels[v.first] || v.first || "—"}</td>
                    <td>{x.prior}</td>
                    <td>
                      {x.hits} / {x.reviews}
                    </td>
                    <td>
                      <b className={candidate(v) ? "low" : ""}>
                        {x.reviews ? x.score + "/100" : "—"}
                      </b>
                    </td>
                    <td>
                      {gates[x.gate]}
                      {candidate(v) && (
                        <div>
                          <button onClick={preview}>
                            {t(
                              "Preview Windows · Alloy",
                              "Windows · Alloy önizle",
                            )}
                          </button>
                          <button onClick={intervene}>
                            {t("Review intervention", "Müdahaleyi incele")}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {limit < list.length && (
        <button onClick={() => more(limit + 20)}>
          {t("Show more", "Daha fazla göster")}
        </button>
      )}
    </article>
  );
}
function PerformanceCenter({
  t,
  cases,
  preview,
  intervene,
}: {
  t: Translator;
  cases: () => void;
  preview: () => void;
  intervene: () => void;
}) {
  const [tests, source] = React.useState(true);
  const [days, period] = React.useState(30);
  const [data, set] = React.useState<Metrics>();
  const [error, fail] = React.useState(false);
  const [refresh, reload] = React.useState(0);
  const [now, time] = React.useState(0);
  React.useEffect(() => {
    let live = true;
    set(undefined);
    fail(false);
    async function load() {
      try {
        const r = await getBackendSrv().get<Metrics>(
          base + (tests ? "verification/performance" : "performance/alerts"),
        );
        if (
          !Array.isArray(r.rows) ||
          r.rows.length > 800 ||
          r.rows.some(
            (v) =>
              !Number.isSafeInteger(v.at) ||
              v.at <= 0 ||
              (v.seconds !== null &&
                (!Number.isSafeInteger(v.seconds) || v.seconds < 0)) ||
              [v.first, v.model, v.vote].some((x) => typeof x !== "string"),
          )
        )
          throw Error();
        if (live) {
          time(Math.floor(Date.now() / 1000));
          set(r);
        }
      } catch {
        if (live) fail(true);
      }
    }
    void load();
    return () => {
      live = false;
    };
  }, [tests, refresh]);
  const windowSize = days * 86400;
  const group = (shift: number) =>
    (data?.rows || []).filter(
      (r) =>
        r.at > now - (shift + 1) * windowSize &&
        r.at <= now - shift * windowSize,
    );
  const rows = group(0),
    previous = group(1),
    stats = summarize(rows),
    prior = summarize(previous);
  const pct = (a: number, b: number) =>
    b ? Math.round((a / b) * 1000) / 10 + "%" : "—";
  const duration = (v: number | null) =>
    v === null
      ? "—"
      : v < 60
        ? Math.round(v * 10) / 10 + " s"
        : v < 3600
          ? Math.round(v / 6) / 10 + t(" min", " dk")
          : Math.round(v / 360) / 10 + t(" h", " sa");
  const ratio = (a: number, b: number) => pct(a, b) + " · " + a + "/" + b;
  const model = stats.reviewed.filter((r) => r.model);
  const other = stats.reviewed.filter(
    (r) => r.vote !== "none" && r.vote !== r.first,
  ).length;
  const negative = stats.reviewed.filter((r) => r.vote === "none").length;
  const allVotes = rows.filter((r) => r.vote);
  const retro = rows.filter((r) => r.retro && r.vote);
  const labels: Labels = {
    target: t("Targeted check", "Hataya özel kontrol"),
    compare: t("Compare configuration", "Yapılandırmayı karşılaştır"),
    logs: t("Inspect logs", "Günlükleri incele"),
    none: t("None helped", "Hiçbiri yardımcı olmadı"),
    check_path: t("Network path", "Ağ yolu"),
    check_listener: t("Listener", "Dinleyici"),
    check_agent: t("Agent", "Ajan"),
    check_service_logs: t("Service logs", "Servis günlükleri"),
    check_delivery: t("Delivery", "İletim"),
    check_channel: t("Channel", "Kanal"),
    check_bookmark: t("Bookmark", "Okuma konumu"),
  };
  const votes = Array.from(
    new Set([
      ...allVotes.map((r) => r.vote),
      ...stats.predicted.map((r) => r.first),
    ]),
  )
    .map((k) => ({
      name: labels[k] || k,
      count: allVotes.filter((r) => r.vote === k).length,
      stats: summarize(stats.predicted.filter((r) => r.first === k)),
    }))
    .sort((a, b) => b.count - a.count);
  const lines: [string, Observation[], boolean][] = [
    [t("Katvero first choice", "Katvero ilk öneri"), stats.reviewed, false],
    [t("Local model alone", "Yerel model seçimi"), model, true],
    [
      t("With verified history", "Doğrulanmış geçmişle"),
      stats.reviewed.filter((r) => r.learned),
      false,
    ],
    [
      t("Without verified history", "Doğrulanmış geçmiş olmadan"),
      stats.reviewed.filter((r) => !r.learned),
      false,
    ],
    [t("After recovery", "İyileşme sonrası analiz"), retro, false],
  ];
  return (
    <div className="kvtest">
      <div className="tools">
        <button className={tests ? "active" : ""} onClick={() => source(true)}>
          {t("Lab tests", "Laboratuvar testleri")}
        </button>
        <button
          className={!tests ? "active" : ""}
          onClick={() => source(false)}
        >
          {t("Alert cases", "Alarm vakaları")}
        </button>
        <select
          aria-label={t("Period", "Dönem")}
          value={days}
          onChange={(e) => period(Number(e.target.value))}
        >
          {[7, 30, 90].map((d) => (
            <option key={d} value={d}>
              {t("Last ", "Son ") + d + t(" days", " gün")}
            </option>
          ))}
        </select>
        <button onClick={() => reload((n) => n + 1)}>
          {t("Refresh", "Yenile")}
        </button>
        <button onClick={cases}>{t("Review cases", "Vakaları incele")}</button>
      </div>
      {error ? (
        <p role="alert">
          {t(
            "Performance data unavailable. Check the lab connection.",
            "Performans verisi alınamadı. Laboratuvar bağlantısını kontrol edin.",
          )}
        </p>
      ) : !data ? (
        <p>{t("Loading…", "Yükleniyor…")}</p>
      ) : (
        <>
          {data.truncated && (
            <p className="medium">
              {t(
                "Limited to the latest 800 records. Periods may be incomplete.",
                "Son 800 kayıt gösteriliyor. Dönemler eksik olabilir.",
              )}
            </p>
          )}
          <small>
            {tests
              ? t(
                  "Each failed check counts once. Recovery is the next pass of that check. The test interval affects the duration.",
                  "Her başarısız kontrol bir kez sayılır. Süre aynı kontrolün sonraki başarısına kadardır. Test sıklığı süreyi etkiler.",
                )
              : t(
                  "Cases grouped by receipt date. Duration runs from the first alert start to the last matching resolution.",
                  "Vakalar alınma tarihine göre gruplanır. Süre ilk alarm başlangıcından son eşleşen kapanışa kadardır.",
                )}
          </small>
          {!rows.length && (
            <p>{t("No cases in this period.", "Bu dönemde vaka yok.")}</p>
          )}
          <div className="totals">
            <article>
              <small>{t("First-choice success", "İlk öneri başarısı")}</small>
              <b className="low">{pct(stats.hits, stats.reviewed.length)}</b>
              <small>
                {stats.hits} / {stats.reviewed.length}{" "}
                {t("reviewed", "değerlendirilen")}
              </small>
            </article>
            <article>
              <small>{t("Feedback coverage", "Geri bildirim oranı")}</small>
              <b>{pct(stats.reviewed.length, stats.predicted.length)}</b>
              <small>
                {stats.predicted.length - stats.reviewed.length}{" "}
                {t("unreviewed", "değerlendirilmedi")}
              </small>
            </article>
            <article>
              <small>{t("Median recovery", "Medyan çözüm süresi")}</small>
              <b>{duration(stats.median)}</b>
              <small>
                {stats.n} {t("resolved", "çözüldü")} · {rows.length - stats.n}{" "}
                {t("unresolved", "kapanış yok")}
              </small>
            </article>
            <article>
              <small>{t("Operator feedback", "Operatör geri bildirimi")}</small>
              <b>{allVotes.length}</b>
              <small>
                {rows.length} {t("cases", "vaka")}
              </small>
            </article>
          </div>
          <LearningTrust
            rows={rows}
            t={t}
            labels={labels}
            preview={preview}
            intervene={intervene}
          />
          <article>
            <h3>{t("Recommendation outcomes", "Öneri sonuçları")}</h3>
            <small>
              {t("First recommendations", "İlk öneriler")} ·{" "}
              {stats.predicted.length} |{" "}
              {t("After recovery", "İyileşme sonrası")} ·{" "}
              {rows.filter((r) => r.retro).length} |{" "}
              {t("No recorded prediction", "İlk öneri kaydı yok")} ·{" "}
              {rows.filter((r) => !r.first).length}
            </small>
            <p>
              {t(
                "Success means the operator chose the first recommendation. Unreviewed and retrospective analyses are excluded from the headline rate. Groups can overlap.",
                "Başarı, operatörün ilk öneriyi faydalı bulmasıdır. Değerlendirilmemiş ve iyileşme sonrası analizler ana orana girmez. Gruplar örtüşebilir.",
              )}
            </p>
            {lines.map(([label, list, raw]) => {
              const n = list.filter(
                (r) => (raw ? r.model : r.first) === r.vote,
              ).length;
              return (
                <div key={label} style={{ marginBottom: 12 }}>
                  <div className="kvpair">
                    <span>{label}</span>
                    <strong>{ratio(n, list.length)}</strong>
                  </div>
                  <div
                    style={{
                      height: 6,
                      background: "#273b50",
                      borderRadius: 6,
                    }}
                  >
                    <div
                      style={{
                        height: 6,
                        borderRadius: 6,
                        background: raw ? "#83b4ff" : "#54e0bf",
                        width: list.length
                          ? (n / list.length) * 100 + "%"
                          : "0%",
                      }}
                    />
                  </div>
                </div>
              );
            })}
            <small>
              {t("First choice", "İlk öneri")} {stats.hits} ·{" "}
              {t("Alternative", "Alternatif")} {other} ·{" "}
              {t("None helped", "Hiçbiri yardımcı olmadı")} {negative}
            </small>
            {!stats.reviewed.length && (
              <p className="medium">
                {t(
                  "No reviewed first recommendations yet. Success is unknown.",
                  "Henüz değerlendirilmiş ilk öneri yok. Başarı oranı bilinmiyor.",
                )}
              </p>
            )}
          </article>
          <article>
            <h3>{t("Period comparison", "Dönem karşılaştırması")}</h3>
            <small>
              {t("Updated", "Güncellendi")} ·{" "}
              {new Date(now * 1000).toLocaleString(t("en-GB", "tr-TR"))}
            </small>
            <div className="wrap">
              <table>
                <thead>
                  <tr>
                    {[
                      t("Period", "Dönem"),
                      t("Cases", "Vaka"),
                      t("Success", "Başarı"),
                      t("Reviewed", "Değerlendirme"),
                      t("Mean", "Ortalama"),
                      t("Median", "Medyan"),
                      "P90",
                    ].map((l) => (
                      <th key={l}>{l}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[stats, prior].map((s, i) => (
                    <tr key={i}>
                      <td>
                        {i ? t("Previous", "Önceki") : t("Current", "Güncel")} ·{" "}
                        {days}
                        {t(" d", " gün")}
                      </td>
                      <td>{i ? previous.length : rows.length}</td>
                      <td>{pct(s.hits, s.reviewed.length)}</td>
                      <td>
                        {s.reviewed.length}/{s.predicted.length}
                      </td>
                      <td>{duration(s.mean)}</td>
                      <td>{duration(s.median)}</td>
                      <td>{duration(s.p90)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <small>
              {t(
                "Only cases with a known recovery time are included in duration statistics. Feedback is measured as of refresh.",
                "Sürelere yalnızca kapanışı bilinen vakalar dahildir. Geri bildirimler son yenileme anına aittir.",
              )}
            </small>
          </article>
          <article>
            <h3>{t("Feedback by action", "Öneri bazında geri bildirim")}</h3>
            {votes.length ? (
              <div className="wrap">
                <table>
                  <thead>
                    <tr>
                      {[
                        t("Action", "Kontrol"),
                        t("First choice", "İlk öneri"),
                        t("Selected by operators", "Operatör seçimi"),
                        t("First-choice success", "İlk öneri başarısı"),
                        t("Median recovery", "Medyan çözüm süresi"),
                      ].map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {votes.map((v) => (
                      <tr key={v.name}>
                        <td>{v.name}</td>
                        <td>{v.stats.predicted.length || "—"}</td>
                        <td>{v.count}</td>
                        <td>
                          {v.stats.reviewed.length
                            ? ratio(v.stats.hits, v.stats.reviewed.length)
                            : "—"}
                        </td>
                        <td>{duration(v.stats.median)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>{t("No feedback recorded.", "Kayıtlı geri bildirim yok.")}</p>
            )}
            <small>
              {t(
                "Operator selections include retrospective feedback and votes without a saved prediction. Durations group cases by first choice. Recovery does not imply a positive vote.",
                "Operatör seçimleri iyileşme sonrası ve ilk önerisi kaydedilmemiş oyları da içerir. Süreler ilk öneriye göre gruplanır. İyileşme tek başına olumlu oy sayılmaz.",
              )}
            </small>
          </article>
        </>
      )}
    </div>
  );
}

function AdviceTrust({
  t,
  caseId,
  stage,
  at,
  choice,
}: {
  t: Translator;
  caseId?: string;
  stage?: string;
  at?: number;
  choice: string;
}) {
  const [row, set] = React.useState<Observation>();
  React.useEffect(() => {
    let active = true;
    set(undefined);
    getBackendSrv()
      .get<Metrics>(
        base + (caseId ? "performance/alerts" : "verification/performance"),
      )
      .then((data) => {
        if (active)
          set(
            data.rows.find((r) =>
              caseId ? r.caseId === caseId : r.stage === stage && r.at === at,
            ),
          );
      })
      .catch(() => {
        if (active) set(undefined);
      });
    return () => {
      active = false;
    };
  }, [caseId, stage, at, choice]);
  if (!row?.trust || row.first !== choice || row.retro) return null;
  const x = row.trust;
  return (
    <p>
      <b>
        {t("Trust", "Güven")} ·{" "}
        {x.reviews ? x.score + "/100" : t("No reviews", "Değerlendirme yok")}
      </b>{" "}
      · {t("Prior episodes", "Önceki kesintiler")} {x.prior} ·{" "}
      {t("Helpful / reviewed", "Faydalı / değerlendirilen")} {x.hits}/
      {x.reviews}
    </p>
  );
}
function LabAdvice({ t, c }: { t: Translator; c: Failure }) {
  const [result, set] = React.useState<Ranking>();
  const [busy, wait] = React.useState(false);
  const [failed, fail] = React.useState(false);
  const names: Labels = {
    target: suggestion(t, c.stage, c.reason),
    compare: t(
      "Compare versions and configuration against the last healthy run.",
      "Sürümleri ve yapılandırmayı son başarılı koşuyla karşılaştırın.",
    ),
    logs: t(
      "Inspect service logs around the failure timestamps.",
      "Hata zamanlarındaki servis günlüklerini inceleyin.",
    ),
  };
  async function request(action: string) {
    wait(true);
    fail(false);
    try {
      const r = (await getBackendSrv().post(
        base + "verification/learn/" + c.stage + "/" + c.last + "/" + action,
        {},
      )) as Ranking;
      if (
        r.order.length !== 3 ||
        new Set(r.order).size !== 3 ||
        r.order.some((k) => !Object.prototype.hasOwnProperty.call(names, k))
      )
        throw Error();
      set(r);
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  return (
    <div>
      <button disabled={busy} onClick={() => void request("rank")}>
        {busy
          ? t("Analyzing…", "İnceleniyor…")
          : t("Analyze with local LLM", "Yerel LLM ile incele")}
      </button>
      {failed && (
        <p role="alert">
          {t(
            "Request unconfirmed. Reload the analysis before voting again.",
            "İşlem doğrulanamadı. Tekrar oy vermeden önce analizi yenileyin.",
          )}
        </p>
      )}
      {result && (
        <>
          <p>
            {result.model
              ? t("Local LLM", "Yerel LLM")
              : t(
                  "Model unavailable · history and rules",
                  "Model erişilemiyor · geçmiş ve kurallar",
                )}{" "}
            · {t("Previous occurrences", "Önceki tekrarlar")} {result.previous}
          </p>
          <small>
            {t(
              "Confirmed actions lead. Similarity weights operator votes. The model breaks ties.",
              "Doğrulanmış çözüm önceliklidir. Operatör oyları benzerliğe göre ağırlıklandırılır. Eşitlikte model seçimi kullanılır.",
            )}
          </small>
          <AdviceTrust
            t={t}
            stage={c.stage}
            at={c.last}
            choice={result.order[0]}
          />
          <ol>
            {result.order.map((k) => (
              <li key={k}>
                <p>{names[k]}</p>
                <small>
                  {t("Helpful votes", "Faydalı oyları")} {result.counts[k]} ·{" "}
                  {t("Score", "Puan")} {result.scores[k]}{" "}
                  {result.model === k
                    ? t(" · Model choice", " · Model seçimi")
                    : ""}{" "}
                  {result.confirmed === k
                    ? t(" · Operator confirmed", " · Operatör doğruladı")
                    : ""}
                </small>{" "}
                {!!c.recovered && !result.confirmed && (
                  <button
                    disabled={busy || failed}
                    onClick={async () => {
                      if (
                        await askOperator(
                          t(
                            "Record this as the one helpful action for this occurrence?",
                            "Bu tekrar için tek faydalı çözüm olarak kaydedilsin mi?",
                          ),
                        )
                      )
                        void request(k);
                    }}
                  >
                    {t("This helped", "Faydalı oldu")}
                  </button>
                )}
              </li>
            ))}
          </ol>
          {result.confirmed === "none" ? (
            <p>{t("No suggestion helped", "Hiçbiri yardımcı olmadı")}</p>
          ) : (
            !!c.recovered &&
            !result.confirmed && (
              <button
                disabled={busy || failed}
                onClick={async () => {
                  if (
                    await askOperator(
                      t(
                        "Record that none of the suggestions helped? This is final.",
                        "Hiçbir önerinin yardımcı olmadığını kaydetmek istiyor musunuz? Karar değiştirilemez.",
                      ),
                    )
                  )
                    void request("none");
                }}
              >
                {t("None helped", "Hiçbiri yardımcı olmadı")}
              </button>
            )
          )}
        </>
      )}
    </div>
  );
}

function FailureCases({ t, learning }: { t: Translator; learning: boolean }) {
  const [rows, set] = React.useState<Failure[]>();
  const [failed, error] = React.useState(false);
  const [history, toggle] = React.useState(false);
  async function load() {
    try {
      const job = (await labRequest("job")) as LabJob;
      if (job.state === "disabled") {
        set(undefined);
        return;
      }
      const data = (await labRequest("failures")) as Failure[];
      if (
        !Array.isArray(data) ||
        data.some(
          (v) =>
            !Object.prototype.hasOwnProperty.call(testNames, v.stage) ||
            !(
              v.reason === "unknown" ||
              Object.prototype.hasOwnProperty.call(causes, v.reason)
            ) ||
            !Number.isSafeInteger(v.count) ||
            v.count < 1,
        )
      )
        throw Error();
      set(data);
      error(false);
    } catch {
      error(true);
    }
  }
  React.useEffect(() => {
    void load();
  }, []);
  const stamp = (time: number) =>
    new Date(time * 1000).toLocaleString(t("en-GB", "tr-TR"));
  if (!rows && !failed) return null;
  const open = rows?.filter((r) => !r.recovered) || [];
  const closed = rows?.filter((r) => r.recovered) || [];
  return (
    <section>
      <div className="tools">
        <h3>{t("Lab test cases", "Laboratuvar test vakaları")}</h3>
        <button
          className={!history ? "active" : ""}
          onClick={() => toggle(false)}
        >
          {t("Open", "Açık")} · {open.length}
        </button>
        <button
          className={history ? "active" : ""}
          onClick={() => toggle(true)}
        >
          {t("Recovered", "Düzelen")} · {closed.length}
        </button>
        <button onClick={() => void load()}>
          {t("Refresh cases", "Vakaları yenile")}
        </button>
      </div>
      {failed ? (
        <p role="alert">
          {t("Case history unavailable.", "Vaka geçmişine ulaşılamadı.")}
        </p>
      ) : (
        <>
          <small>
            {t(
              "Local history · suggestions only · no external delivery",
              "Yerel geçmiş · yalnız öneri · dış bildirim kapalı",
            )}
          </small>
          {!(history ? closed : open).length && (
            <p>{t("No cases in this group.", "Bu grupta vaka yok.")}</p>
          )}
          {(history ? closed : open).map((c) => (
            <article key={c.stage + c.reason}>
              <div className="kvpair">
                <strong>{t(...testNames[c.stage])}</strong>
                <span className={history ? "low" : "high"}>
                  {c.count} {t(c.count === 1 ? "failure" : "failures", "hata")}
                </span>
              </div>
              <p>
                {c.reason === "unknown"
                  ? t("No diagnostic code", "Tanı kodu yok")
                  : t(...causes[c.reason])}
              </p>
              <small>
                {t("First", "İlk")} · {stamp(c.first)} |{" "}
                {t("Latest failure", "Son hata")} · {stamp(c.last)}
                {c.prior > 0 && (
                  <>
                    {" "}
                    | {t("Last prior pass", "Önceki başarı")} · {stamp(c.prior)}
                  </>
                )}
                {c.recovered > 0 && (
                  <>
                    {" "}
                    | {t("Passed again", "Yeniden başarılı")} ·{" "}
                    {stamp(c.recovered)}
                  </>
                )}
              </small>
              <p>
                <strong>
                  {t("Historical comparison", "Geçmiş karşılaştırması")}
                </strong>{" "}
                {!c.prior
                  ? t(
                      "No earlier pass for this check. Verify prerequisites first.",
                      "Bu kontrol için önceki başarı kaydı yok. Önce ön koşulları doğrulayın.",
                    )
                  : c.changed
                    ? t(
                        "Versions differ from the last pass. Review version changes before retrying.",
                        "Son başarılı koşudan beri sürümler değişti. Yeniden denemeden önce sürüm değişikliklerini inceleyin.",
                      )
                    : t(
                        "Same recorded versions as the previous pass. Compare configuration and service availability.",
                        "Önceki başarılı koşuyla kayıtlı sürümler aynı. Yapılandırma ve servis erişimini karşılaştırın.",
                      )}
                {c.count > 1 &&
                  t(
                    " Recurring failure. Compare logs at the recorded times.",
                    " Tekrarlayan hata. Kayıtlı zamanlardaki günlükleri karşılaştırın.",
                  )}
              </p>
              <strong>
                {history
                  ? t("If it recurs", "Tekrarlarsa")
                  : t("Suggested action", "Çözüm önerisi")}
              </strong>{" "}
              {suggestion(t, c.stage, c.reason)}
              {learning && <LabAdvice key={c.last} c={c} t={t} />}
            </article>
          ))}
        </>
      )}
    </section>
  );
}

function Validation({
  cases,
  t,
  offline,
  embedded,
}: {
  t: Translator;
  offline: boolean;
  cases: () => void;
  embedded?: unknown;
}) {
  const [runs, set] = React.useState<RunRecord[]>([]);
  const [index, pick] = React.useState(0);
  const [filter, show] = React.useState("all");
  const [source, origin] = React.useState("");
  const [error, fail] = React.useState(false);
  const [loading, busy] = React.useState(false);
  const [job, updateJob] = React.useState<LabJob>({
    state: "disabled",
    done: 0,
    seconds: 0,
  });
  const [sending, send] = React.useState(false);
  const connected = !offline || labPreview;
  const active = job.state === "running";
  const steps = Object.keys(testNames);
  const monitor = React.useRef(0);
  async function check(start = false) {
    const ticket = ++monitor.current;
    send(true);
    try {
      const next = (await labRequest("job", start)) as LabJob;
      if (ticket !== monitor.current) return;
      if (
        ![
          "idle",
          "disabled",
          "running",
          "passed",
          "failed",
          "error",
          "busy",
        ].includes(next.state) ||
        !Number.isInteger(next.done) ||
        next.done < 0 ||
        next.done > steps.length
      )
        throw Error();
      updateJob(next);
      if (next.state !== "running" || (!active && !start))
        await load(undefined, next.state !== "disabled");
    } catch {
      if (ticket === monitor.current) {
        updateJob({ state: "lost", done: 0, seconds: 0 });
        if (!start && !labPreview) await load();
      }
    } finally {
      if (ticket === monitor.current) send(false);
    }
  }
  React.useEffect(() => {
    if (!active || sending) return;
    const timer = setTimeout(() => void check(), 1500);
    return () => clearTimeout(timer);
  }, [active, sending, job]);
  async function load(
    file?: File,
    worker = connected && !["lost", "disabled"].includes(job.state),
  ) {
    busy(true);
    fail(false);
    try {
      if (file && file.size > 131072) throw Error();
      const data = file
        ? JSON.parse(await file.text())
        : worker
          ? await labRequest("report")
          : offline
            ? embedded || { format: "kv-tests-1", runs: [] }
            : await getBackendSrv().get(base + "verification");
      set(validationRuns(data));
      pick(0);
      show("all");
      origin(file ? "file" : offline && !worker ? "embedded" : "server");
    } catch {
      fail(true);
    } finally {
      busy(false);
    }
  }
  React.useEffect(() => {
    if (connected) void check();
    else void load();
    return () => {
      monitor.current++;
    };
  }, []);
  const run = runs[index];
  const tests = Object.entries(run?.tests || {});
  const count = (s: string) => tests.filter(([, v]) => v === s).length;
  const passed = !!run && count("pass") === tests.length;
  const matches =
    !!run &&
    Object.keys(serviceNames).every((k) => run.versions[k] === baseline[k]);
  const status: Labels = {
    pass: t("Passed", "Başarılı"),
    fail: t("Failed", "Başarısız"),
    skip: t("Not run", "Çalışmadı"),
    ok: t("Healthy", "Sağlıklı"),
    timeout: t("Timeout", "Zaman aşımı"),
    http: t("HTTP error", "HTTP hatası"),
    invalid: t("Invalid", "Geçersiz"),
    unconfigured: t("Unconfigured", "Tanımsız"),
    unreachable: t("Unreachable", "Erişilemiyor"),
  };
  const stamp = (r: RunRecord) =>
    new Date(r.at * 1000).toLocaleString(t("en-GB", "tr-TR"));
  const expected = (id: string, phase: string) =>
    id === "logs" && phase === "rollback" && run.tests.rollback === "pass";
  return (
    <div className="kvtest">
      <article aria-live="polite">
        <div className="kvpair">
          <strong>
            {t("Isolated Docker suite", "Yalıtılmış Docker testleri")}
          </strong>
          {job.state === "lost" ? (
            <button disabled={sending} onClick={() => void check()}>
              {t("Reconnect", "Yeniden bağlan")}
            </button>
          ) : (
            <button
              className="active"
              disabled={
                loading || sending || active || job.state === "disabled"
              }
              onClick={() => void check(true)}
            >
              {active
                ? t("Running", "Çalışıyor")
                : t("Start tests", "Testleri başlat")}
            </button>
          )}
        </div>
        {job.state === "disabled" && (
          <small>
            {t(
              "Read-only. Use make test-center for local execution or connect the dedicated Grafana lab worker.",
              "Salt okunur. Yerelde make test-center çalıştırın veya Grafana laboratuvar çalıştırıcısını bağlayın.",
            )}
          </small>
        )}
        {job.state === "lost" && (
          <p className="high">
            {t(
              "Worker unreachable. Run state unknown. Reconnect before retrying.",
              "Çalıştırıcıya ulaşılamıyor. Koşunun durumu bilinmiyor. Tekrar denemeden önce bağlantıyı yenileyin.",
            )}
          </p>
        )}
        {job.state === "busy" && (
          <p className="medium">
            {t(
              "Another suite holds the lock. Wait for it to finish.",
              "Başka bir koşu kilidi tutuyor. Bitmesini bekleyin.",
            )}
          </p>
        )}
        {job.state === "error" && (
          <p className="high">
            {t(
              "Worker error. Check the report directory and worker dependencies.",
              "Çalıştırıcı hatası. Rapor dizinini ve çalıştırıcı bağımlılıklarını inceleyin.",
            )}
          </p>
        )}
        {active && (
          <>
            <p>
              {job.done} / {steps.length} ·{" "}
              {job.done < steps.length
                ? t(...testNames[steps[job.done]])
                : t("Saving report", "Rapor kaydediliyor")}{" "}
              · {job.seconds} s
            </p>
            <progress
              style={{ width: "100%", accentColor: "#54e0bf" }}
              max={steps.length}
              value={job.done}
              aria-label={t("Completed checks", "Tamamlanan kontroller")}
            />
          </>
        )}
        {["passed", "failed"].includes(job.state) && (
          <p className={job.state === "passed" ? "low" : "high"}>
            {job.state === "passed"
              ? t("Suite passed", "Test paketi başarılı")
              : t("Suite failed", "Test paketi başarısız")}{" "}
            · {job.seconds} s
          </p>
        )}
      </article>
      {connected && !["lost", "disabled"].includes(job.state) && (
        <SchedulePanel t={t} refresh={() => void check()} />
      )}
      {connected &&
        source === "server" &&
        count("fail") > 0 &&
        job.state !== "disabled" && (
          <button onClick={cases}>
            {t("Review in AI case center", "AI vaka merkezinde incele")}
          </button>
        )}
      <h3>
        {active
          ? t(
              "Previous results · separate from current run",
              "Önceki sonuçlar · devam eden koşudan bağımsız",
            )
          : t("Completed runs", "Tamamlanan koşular")}
      </h3>
      <div className="tools">
        {runs.length > 0 && (
          <select
            aria-label={t("Run", "Koşu")}
            value={index}
            onChange={(e) => {
              pick(Number(e.target.value));
              show("all");
            }}
          >
            {runs.map((v, i) => (
              <option value={i} key={i}>
                {i === 0 ? t("Latest · ", "Son · ") : ""}
                {stamp(v)}
              </option>
            ))}
          </select>
        )}
        <button
          disabled={loading || sending}
          onClick={() => (connected ? void check() : void load())}
        >
          {offline && !labPreview
            ? t("Embedded report", "Gömülü rapor")
            : t("Refresh", "Yenile")}
        </button>
        <label>
          {t("Load report", "Rapor yükle")}{" "}
          <input
            disabled={loading}
            type="file"
            accept=".json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void load(f);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      {source === "file" && (
        <p className="medium">
          {t(
            "Imported file · unverified origin",
            "İçe aktarılan dosya · kaynak doğrulanmadı",
          )}
        </p>
      )}
      {error && (
        <p className="high" role="alert">
          {t(
            "Could not load report. Previously shown data is unchanged.",
            "Rapor yüklenemedi. Önceki görünüm korunuyor.",
          )}
        </p>
      )}
      {!run && !loading && !error && (
        <article>
          <h3>{t("No completed runs", "Henüz tamamlanmış koşu yok")}</h3>
          <p>
            {t(
              "Import verification.json from make docker-e2e.",
              "make docker-e2e ile üretilen verification.json dosyasını yükleyin.",
            )}
          </p>
        </article>
      )}
      {run && (
        <>
          {tests
            .filter(([, v]) => v === "fail")
            .map(([k]) => (
              <article key={k}>
                <h3 className="high">{t(...testNames[k])}</h3>
                <p>
                  {run.reasons?.[k]
                    ? t(...causes[run.reasons[k]])
                    : t(
                        "No diagnostic code recorded. Cause unknown.",
                        "Tanı kodu kaydedilmedi. Neden bilinmiyor.",
                      )}
                </p>
                <strong>{t("Suggested action", "Çözüm önerisi")}</strong>{" "}
                {suggestion(t, k, run.reasons?.[k])}
              </article>
            ))}{" "}
          <div className="totals">
            {[
              [
                count("pass") + " / " + tests.length,
                t("Passed", "Başarılı"),
                "low",
              ],
              [
                count("fail"),
                t("Failed", "Başarısız"),
                count("fail") ? "high" : "",
              ],
              [
                count("skip"),
                t("Not run", "Çalışmadı"),
                count("skip") ? "medium" : "",
              ],
              [run.seconds + " s", t("Total duration", "Toplam süre"), ""],
            ].map(([n, label, c]) => (
              <article key={label}>
                <small>{label}</small>
                <b className={String(c)}>{n}</b>
              </article>
            ))}
          </div>
          <article>
            <h3>
              {t(
                "Service health and version compatibility",
                "Servis sağlığı ve sürüm uyumluluğu",
              )}
            </h3>
            <p className={passed && matches ? "low" : "medium"}>
              {passed
                ? matches
                  ? t(
                      "Pinned combination passed this run.",
                      "Sabitlenen sürüm birleşimi bu koşuda doğrulandı.",
                    )
                  : t(
                      "Run passed with different versions. Current combination unverified.",
                      "Koşu farklı sürümlerle geçti. Mevcut sürüm birleşimi doğrulanmadı.",
                    )
                : t(
                    "Compatibility unconfirmed. Review incomplete or failed checks.",
                    "Uyumluluk doğrulanmadı. Eksik veya başarısız kontrolleri inceleyin.",
                  )}
            </p>
            <div className="wrap">
              <table>
                <thead>
                  <tr>
                    {[
                      t("Service", "Servis"),
                      t("Run version", "Koşu sürümü"),
                      t("Target", "Hedef"),
                      t("Activation", "İlk uygulama"),
                      t("Rollback", "Geri dönüş"),
                      t("Recovery", "Kurtarma"),
                    ].map((v) => (
                      <th key={v}>{v}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(serviceNames).map(([id, name]) => (
                    <tr key={id}>
                      <td>{name}</td>
                      <td>{run.versions[id]}</td>
                      <td
                        className={
                          run.versions[id] === baseline[id] ? "muted" : "medium"
                        }
                      >
                        {baseline[id]}
                      </td>
                      {phases.map((ph) => {
                        const s =
                          id === "plugin"
                            ? run.tests[ph]
                            : run.snapshots[ph]?.[id];
                        return (
                          <td
                            key={ph}
                            className={
                              !s || s === "skip"
                                ? "muted"
                                : expected(id, ph)
                                  ? "medium"
                                  : ["pass", "ok"].includes(s)
                                    ? "low"
                                    : "high"
                            }
                          >
                            {expected(id, ph)
                              ? t("Planned outage", "Planlı kesinti")
                              : status[s] || "—"}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <small>
              {t(
                "llama.cpp uses an image digest prefix. Katvero shows workflow results. A dash means no sample.",
                "llama.cpp için imaj özetinin ilk 12 karakteri gösterilir. Katvero satırı iş akışı sonucudur. Çizgi ölçüm olmadığını belirtir.",
              )}
            </small>
          </article>
          <h3>{t("Automated checks", "Otomatik kontroller")}</h3>
          <div className="tools">
            {["all", "fail", "skip", "pass"].map((k) => (
              <button
                key={k}
                className={filter === k ? "active" : ""}
                onClick={() => show(k)}
              >
                {status[k] || t("All", "Tümü")}
              </button>
            ))}
          </div>
          <div className="kvchecks">
            {Object.entries(testNames)
              .filter(([k]) => filter === "all" || filter === run.tests[k])
              .map(([k, names]) => (
                <div key={k} className="kvpair">
                  {t(...names)}
                  <span
                    className={
                      run.tests[k] === "pass"
                        ? "low"
                        : run.tests[k] === "fail"
                          ? "high"
                          : "muted"
                    }
                  >
                    {status[run.tests[k]]}
                  </span>
                </div>
              ))}
          </div>
          {filter !== "all" && !count(filter) && (
            <small>{t("No matching checks", "Eşleşen kontrol yok")}</small>
          )}
        </>
      )}
    </div>
  );
}

function Katvero({
  embedded,
  initial,
  tr: initialLanguage,
}: {
  embedded?: unknown;
  initial?: Impact;
  tr: boolean;
}) {
  const [tr, language] = React.useState(false);
  const enTasks: Record<string, [string, string]> = {
    metric_scope: [
      "Metric coverage",
      "Verify metric coverage and target labels.",
    ],
    onboarding_scope: [
      "Windows automation coverage",
      "Check onboarding and access prerequisites.",
    ],
    channel_scope: [
      "Windows log channels",
      "Check Application, System and Security separately.",
    ],
    log_scope: [
      "VM and device logs",
      "Verify the expected source and quiet period first.",
    ],
    rule_scope: [
      "Alert rule matching",
      "Check general rules and target labels. Keep existing thresholds.",
    ],
  };
  const tasks = Object.fromEntries(
    Object.entries(taskSource).map(([id, v]) => [
      id,
      tr || !enTasks[id]
        ? v
        : { ...v, name: enTasks[id][0], verify: enTasks[id][1] },
    ]),
  );
  const [seed, seedSearch] = React.useState({ host: "", site: "" });
  const [versions, setVersions] = React.useState<Revision[] | null>(null);
  const [draft, setDraft] = React.useState(defaultDraft);
  const [lab, selectLab] = React.useState("lab-win-01");
  const t = (a: string, b: string) => (tr ? b : a);
  const risk: Record<string, string> = {
    high: t("High", "Yüksek"),
    medium: t("Medium", "Orta"),
    low: t("Low", "Düşük"),
  };
  const state: Record<string, string> = {
    aligned: t("Aligned", "Uyumlu"),
    pending: t("Pending", "Karar bekliyor"),
    waiting: t("Dependency", "Önkoşul bekliyor"),
    expired: t("Expired", "Süresi doldu"),
    blocked: t("Blocked", "Engellendi"),
    approved: t("Approved", "Onaylandı"),
    rejected: t("Rejected", "Reddedildi"),
  };
  const [board, set] = React.useState<Board>({ role: "", reviews: [] });
  const [current, pick] = React.useState("");
  const [err, fail] = React.useState(false);
  const [busy, wait] = React.useState(false);
  const [reviewTarget, setReviewTarget] =
    React.useState<ResponseKey>("channels");
  const [tab, setTab] = React.useState(labPreview ? "validation" : "home");
  const [canConfigure, allowSetup] = React.useState(false);
  const [workspaceName, nameWorkspace] = React.useState("");
  const modern = !!(board.msp && board.inventoryOnly);
  function choose(key:string){
    if(modern && screenKeys.has(key) && window.location.hash!=="#"+key) window.location.hash=key;
    setTab(key);
  }
  React.useEffect(()=>{
    if(!modern) return;
    function route(){const hash=window.location.hash.slice(1);setTab(screenKeys.has(hash)?hash:"overview")}
    window.addEventListener("hashchange",route);
    return ()=>window.removeEventListener("hashchange",route);
  },[modern]);
  const [zone, filter] = React.useState("");
  const session =
    board.reviews.find((r) => r.ID === current) || board.reviews[0];
  const impact = initial || session?.Impact;
  const plans = (impact?.Plans || []).filter((p) => !zone || p.Zone === zone);
  async function sync(path?: string, body?: unknown) {
    if (initial) return;
    wait(true);
    fail(false);
    try {
      if (path) await getBackendSrv().post(base + path, body);
      const res = await getBackendSrv().get<Board>(base + "reviews");
      if (
        board.organization &&
        board.organization.id !== res.organization?.id
      ) {
        window.location.reload();
        return;
      }
      if (res.msp && !board.msp) {
        const screen=window.location.hash.slice(1);
        if(res.inventoryOnly){
          let start="overview";
          // Inventory responses always carry Viewer, even for a Grafana admin.
          // Only the admin-only setup endpoint can unlock configuration menus.
          if(res.tenantPlan){
 start="planning";allowSetup(false);nameWorkspace(res.tenantPlan.Customers[0].Name)
 }else if(res.msp){
            try{
              const response=await fetch(base+"api/office/setup",{credentials:"same-origin",mode:"same-origin",cache:"no-store"});
              if(!response.ok)throw Error();
              const state:KSetup=await response.json();
              if(!Number.isInteger(state.revision))throw Error();
              allowSetup(true);
              nameWorkspace(state.customer?.name||"");
              if(!state.customer) start="connections";
            }catch { allowSetup(false);nameWorkspace("") }
          }
          setTab(res.tenantPlan?(["chat","planning","overview","monitor-metrics","monitor-logs","monitor-alerts","office","topology","msp"].includes(screen)?screen:"planning"):screenKeys.has(screen)?screen:start);
        }else setTab("msp");
      }
      if (!res.msp && (tab === "msp" || tab === "topology")) choose("home");
      set(res);
      if (res.role !== "Admin") {
        setVersions(null);
        setDraft(defaultDraft());
      }
      if (
        res.role !== "Admin" &&
        [
          "cases",
          "vault",
          "settings",
          "validation",
          "performance",
          "flows",
          "authority",
          "interventions",
          "operations",
          "recovery",
        ].includes(tab)
      )
        choose("home");

      if (path === "reviews") pick("");
    } catch {
      setVersions(null);
      setDraft(defaultDraft());
      set({ role: "", reviews: [] });
      choose("home");
      fail(true);
    } finally {
      wait(false);
    }
  }
  React.useEffect(() => {
    if (!initial) void sync();
  }, []);
  async function submit(f?: File) {
    if (!f || f.size > 65536) {
      fail(true);
      return;
    }
    try {
      const v = JSON.parse(await f.text());
      if (v.format !== 1 || !Array.isArray(v.groups)) throw Error();
      await sync("reviews", v);
    } catch {
      fail(true);
    }
  }
  async function vote(p: Plan, approve: boolean) {
    if (
      !session ||
      !p.CanVote ||
      initial ||
      !await askOperator(
        (approve
          ? t("Approve review", "İncelemeyi onayla")
          : t("Reject review", "İncelemeyi reddet")) +
          " · " +
          p.ID +
          "?",
      )
    )
      return;
    void sync("reviews/vote", {
      ID: session.ID,
      Revision: session.Revision,
      Plan: p.ID,
      Choice: approve ? "approve" : "reject",
      Reason: approve ? "scope_checked" : "evidence_missing",
    });
  }
  const report = {
    title: "Katvero · " + t("Impact results", "Etki sonuçları"),
    editable: false,
    schemaVersion: 41,
    panels: ["A", "B"].map((z, i) => ({
      id: i + 1,
      type: "text",
      title: t("Zone ", "Saha ") + z,
      gridPos: { x: 12 * i, y: 0, w: 12, h: 14 },
      options: {
        mode: "markdown",
        content: [
          t(
            "Simulation snapshot · no execution",
            "Simülasyon çıktısı · uygulama yapılmadı",
          ),
          "",
          ...(impact?.Plans || [])
            .filter((p) => p.Zone === z)
            .map(
              (p) =>
                "- **" +
                tasks[p.Task].name +
                "** · " +
                risk[p.Risk] +
                " · " +
                p.Total +
                "/" +
                p.Scope +
                " · " +
                state[p.Status],
            ),
        ].join("\n"),
      },
    })),
  };
  if (board.inventoryOnly && !board.msp)
    return <p>{t("No inventory access", "Envanter erişim yetkiniz yok")}</p>;
  if(!initial && !board.role) return <div style={{padding:32}}>{err?"Unable to load Katvero. Check your access and refresh.":"Loading Katvero…"}</div>;
  if(modern){
    const admin=canConfigure;
    if(board.tenantPlan)return <div className="sb kf" lang="en"><style>{css+layout}</style><Workspace tenant={board.tenantPlan} tab={tab} go={choose} admin={false} name={board.tenantPlan.Customers[0].Name}>{null}</Workspace></div>;
    const wizard=["connections","integrations","discovery","credentials","policies","history"].includes(tab);
    return <div className="sb kf" lang="en"><style>{css+layout}</style>
      <Workspace tab={tab} go={choose} admin={admin} name={workspaceName}>
        {wizard && admin && <PortableWizard key={tab} section={tab} setName={nameWorkspace} t={t} manage={tab!=="connections"} discovery={tab==="discovery"} go={choose}/>}
        {tab==="office" && <OfficeHost t={t}/>}
        {tab==="ai-live" && <PublishedInventory org={1} t={t} aiOnly/>}
        {tab==="checks" && <ModuleChecks t={t}/>}
        {(tab==="msp" || tab==="topology") && <MSPCenter key={tab} section={tab} t={t} published/>}
        {tab.startsWith("monitor-") && <MonitoringPanel section={tab.slice(8)} t={t}/>}
      </Workspace>
    </div>;
  }
  const pages = board.msp
    ? [
        ...(board.telemetry ? workspacePages(t) : []), ["connections",t("Setup wizard","İlk kurulum"),"M3 12h18M12 3v18"], ["integrations",t("Integrations","Entegrasyonlar"),"M3 4h7v7H3z M14 4h7v7h-7z M3 15h7v6H3z M14 15h7v6h-7z"], ["discovery",t("Discovery","Keşif"),"M10 4a6 6 0 1 0 0 12a6 6 0 1 0 0-12M15 15l6 6"], ["office",t("Agent Office","Ajan Ofisi"),"M2 8l10-5 10 5v9l-10 5-10-5z M2 8l10 5 10-5 M12 13v9"], ["ai-live",t("AI case center","Yapay Zekâ Vaka Merkezi"),"M4 4h16v12H9l-5 4z M8 8h8 M8 12h5"],
        [
          "msp",
          t("MSP Management Center", "MSP Yönetim Merkezi"),
          "M3 4h18v16H3zM3 10h18M10 10v10",
        ],
        [
          "topology",
          t("Connection maps", "Bağlantı haritaları"),
          "M9 3h6v5H9zM2 16h7v5H2zM15 16h7v5h-7zM12 8v4M5 16v-4h14v4",
        ],
        ...(board.inventoryOnly ? [["checks", t("Module checks", "Modül kontrolleri"), "M3 3h18v18H3zM6 12l4 4 8-8"]] : []),
      ]
    : [
        [
          "home",
          t("Overview", "Genel bakış"),
          "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
        ],
        ...(board.organization
          ? [
              [
                "organization",
                t("Organizations", "Organizasyonlar"),
                "M3 21V4h11v17M14 9h7v12M6 8h5M6 12h5M6 16h5M2 21h20",
              ],
            ]
          : []),
        ...(initial || board.role === "Admin"
          ? [
              [
                "cases",
                t("AI case center", "AI vaka merkezi"),
                "M3 4h18v13H9l-6 4z M7 10h2l2-3 3 6 2-3h2",
              ],
            ]
          : []),
        [
          "inventory",
          t("Inventory", "Envanter"),
          "M3 3h18v7H3z M3 14h18v7H3z M6 6h2M6 17h2",
        ],
        [
          "discovery",
          t("Discovery", "Keşif"),
          "M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0",
        ],
        ...(initial || board.role === "Admin"
          ? [
              [
                "vault",
                t("Credential vault", "Kimlik kasası"),
                "M5 10h14v11H5z M8 10V7a4 4 0 1 1 8 0v3M12 14v3",
              ],
            ]
          : []),
        [
          "simulation",
          t("Ansible management", "Ansible yönetimi"),
          "M3 4h18v16H3zM7 9l3 3-3 3m6 0h4",
        ],
        ...(board.labPerformance && board.role === "Admin"
          ? [
              [
                "flows",
                t("Akvorado flow map", "Akvorado akış haritası"),
                "M3 6h16l-4-4m4 4-4 4M21 18H5l4-4m-4 4 4 4",
              ],
              [
                "operations",
                t("Autonomous operations", "Otonom operasyonlar"),
                "M3 12h4l3-8 4 16 3-8h4",
              ],
              [
                "authority",
                t("Autonomy and permissions", "Otonomi ve yetkiler"),
                "M12 2L3 6v6q0 6 9 10 9-4 9-10V6z M8 12l3 3 5-6",
              ],
              [
                "interventions",
                t("Intervention center", "Müdahale merkezi"),
                "M4 5h16v14H4z M7 12h3l2-4 2 8 2-4h2",
              ],
            ]
          : []),
        ["impact", t("Impact", "Etki analizi"), "M4 20v-6m8 6V4m8 16V9"],
        [
          "catalog",
          t("Task catalog", "Görev kataloğu"),
          "M4 6h2m4 0h10M4 12h2m4 0h10M4 18h2m4 0h10",
        ],
        [
          "audit",
          t("Decision history", "Karar geçmişi"),
          "M3 12a9 9 0 1 0 2-6L3 8m0-5v5h5m4 0v5l4 2",
        ],
        [
          "results",
          t("Results", "Sonuçlar"),
          "M3 4h18v13H3z M8 21h8m-4-4v4M6 12l4-4 4 5 4-4",
        ],
        ...(initial || board.role === "Admin"
          ? [
              [
                "validation",
                t("Test center", "Test merkezi"),
                "M4 4h16v16H4z M7 12l3 3 7-7",
              ],
              ...(board.labPerformance
                ? [
                    [
                      "performance",
                      t("AI performance", "AI performansı"),
                      "M3 4v16h18M7 16v-4m5 4V6m5 10V9",
                    ],
                  ]
                : []),
              [
                "settings",
                t("Settings", "Ayarlar"),
                "M3 6h5m4 0h9M3 18h10m4 0h4M3 12h2m4 0h12M8 4h4v4H8zM5 10h4v4H5zM13 16h4v4h-4z",
              ],
              ...(board.labPerformance
                ? [
                    [
                      "recovery",
                      t("Backup & recovery", "Yedekleme ve kurtarma"),
                      "M3 12a9 9 0 1 1 3 6M3 5v7h7M12 7v6l4 2",
                    ],
                  ]
                : []),
            ]
          : []),
      ];
  const all = impact?.Plans || [];
  const queue = all
    .filter((p) => p.Status === "pending")
    .sort((a, b) => b.Total - a.Total);
  const waiting = all.filter((p) => p.Status === "waiting");
  const total = (impact?.Eligible || 0) + (impact?.Excluded || 0);
  const review = impact?.Unique || 0;
  const eligible = impact?.Eligible || 0;
  const percent = (v: number) => (total ? (100 * v) / total + "%" : "0%");
  function inspect(z: string) {
    filter(z);
    choose("impact");
  }
  return (
    <div className="sb kf" lang={tr ? "tr" : "en"}>
      <style>{css}</style>
      <div className="kat">
        <style>{layout}</style>
        <nav aria-label={t("Workspace", "Çalışma alanı")}>
          <div className="brand">
            <img
              width="40"
              alt=""
              src="public/plugins/katvero-signalbrief-app/img/logo.svg"
            />
            Katvero
          </div>
          {board.organization && (
            <small style={{ color: "#b9d6e2", overflowWrap: "anywhere" }}>
              {board.organization.name || t("Organization", "Organizasyon")} · #
              {board.organization.id}
            </small>
          )}
          <button className="kvlang" onClick={()=>{try{localStorage.setItem("katvero.language",tr?"en":"tr")}catch{}language(!tr)}}>
            <span aria-hidden="true">◎</span>
            {tr ? "English" : "Türkçe"}
          </button>
          {pages.map(([key, label, d], i) => (
            <React.Fragment key={key}>
              {[
                "home",
                "inventory",
                "simulation",
                "audit",
                "settings",
              ].includes(key) && (
                <span className="eyebrow">
                  {key === "home"
                    ? t("Operations", "OPERASYON")
                    : key === "inventory"
                      ? t("Resources", "KAYNAKLAR")
                      : key === "simulation"
                        ? t("Automation", "OTOMASYON")
                        : key === "settings"
                          ? t("Administration", "YÖNETİM")
                          : t("Reporting", "RAPORLAMA")}
                </span>
              )}
              <button
                aria-current={tab === key ? "page" : undefined}
                className={tab === key ? "active" : ""}
                onClick={() => {
                  filter("");
                  seedSearch({ host: "", site: "" });
                  choose(key);
                }}
              >
                <svg
                  aria-hidden="true"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d={d} />
                </svg>
                {label}
              </button>
            </React.Fragment>
          ))}
          {window.location.search.includes("kiosk") && <>
            <span className="eyebrow">{t("Monitoring","İZLEME")}</span>
            {["metrics","logs","alerts"].map((item,i)=><button key={item} className={tab==="monitor-"+item?"active":""} onClick={()=>choose("monitor-"+item)}>{[t("Metrics","Metrikler"),t("Logs","Günlükler"),t("Alerts","Alarmlar")][i]}</button>)}
            <button onClick={()=>window.location.assign("/logout")}>{t("Sign out","Oturumu kapat")}</button>
          </>}
        </nav>
        <div className="content">
          {tab.startsWith("monitor-") && <MonitoringPanel section={tab.slice(8)} t={t}/>}
          <div className="headline">
            <h2>
              {tab === "recovery"
                ? t(
                    "Backup and Disaster Recovery Center",
                    "Yedekleme ve Felaket Kurtarma Merkezi",
                  )
                : tab === "operations"
                  ? t(
                      "Autonomous Operations Center",
                      "Otonom Operasyon Merkezi",
                    )
                  : tab === "authority"
                    ? t(
                        "Autonomy and Permission Management",
                        "Otonomi ve Yetki Yönetimi",
                      )
                    : tab === "interventions"
                      ? t(
                          "Automation and Intervention Center",
                          "Otomasyon ve Müdahale Merkezi",
                        )
                      : tab === "performance"
                        ? t(
                            "AI Performance and Learning Center",
                            "AI Performans ve Öğrenme Merkezi",
                          )
                        : tab === "validation"
                          ? t(
                              "Test and validation center",
                              "Test ve Doğrulama Merkezi",
                            )
                          : tab === "settings"
                            ? t(
                                "Settings & integrations",
                                "Ayarlar ve Entegrasyon Merkezi",
                              )
                            : pages.find((x) => x[0] === tab)?.[1]}
            </h2>
            <span className="mode">
              {(tab==="integrations"||tab==="discovery"||tab==="connections")?t("Configuration","Yapılandırma"):tab.startsWith("desk-") && board.role==="Editor" ? t("Lab review","Laboratuvar incelemesi") : tab === "connections" || tab === "office" || tab === "ai-live" || tab === "checks" || tab.startsWith("desk") ? t("Read only","Salt okunur") : tab === "msp" || tab === "topology"
                ? board.role === "Editor" && !board.inventoryOnly
                  ? t("Simulation only", "Yalnız simülasyon")
                  : t("Read only", "Salt okunur")
                : tab === "validation" || tab === "performance"
                  ? t("Lab report", "Laboratuvar raporu")
                  : tab === "settings"
                    ? t("Local draft", "Yerel taslak")
                    : initial
                      ? t("Offline · Read only", "Çevrimdışı · Salt okunur")
                      : t("Simulation only", "Yalnız simülasyon")}
            </span>
          </div>
          {tab.startsWith("desk") && board.msp && board.telemetry && <OperationsDesk page={tab} t={t} go={choose}/>}
          {(tab === "connections" || tab === "integrations" || tab === "discovery") && board.msp && <PortableWizard key={tab} t={t} manage={tab!=="connections"} discovery={tab==="discovery"} go={choose}/>}
          {tab === "office" && board.msp && board.inventoryOnly && <OfficeHost t={t}/>}
          {tab === "ai-live" && board.msp && board.inventoryOnly && <PublishedInventory org={1} t={t} aiOnly/>}
          {tab === "checks" && board.msp && board.inventoryOnly && <ModuleChecks t={t} />}
          {(tab === "msp" || tab === "topology") && board.msp && (
            <MSPCenter
              key={tab}
              section={tab}
              t={t}
              published={board.inventoryOnly}
            />
          )}
          {tab === "organization" && board.organization && (
            <OrganizationCenter t={t} org={board.organization} />
          )}
          {tab === "recovery" &&
            board.labPerformance &&
            board.role === "Admin" && <RecoveryCenter t={t} />}
          {tab === "operations" &&
            board.labPerformance &&
            board.role === "Admin" && (
              <Operations t={t} manage={() => choose("interventions")} />
            )}
          {tab === "flows" &&
            board.labPerformance &&
            board.role === "Admin" && <FlowLab t={t} />}
          {tab === "authority" &&
            board.labPerformance &&
            board.role === "Admin" && (
              <AuthorityCenter
                t={t}
                review={(target) => {
                  setReviewTarget(target);
                  choose("interventions");
                }}
              />
            )}
          {tab === "interventions" &&
            board.labPerformance &&
            board.role === "Admin" && (
              <InterventionCenter t={t} initial={reviewTarget} />
            )}
          {tab === "performance" &&
            board.labPerformance &&
            board.role === "Admin" && (
              <PerformanceCenter
                t={t}
                cases={() => choose("cases")}
                intervene={() => choose("interventions")}
                preview={() => {
                  selectLab("lab-win-01");
                  choose("simulation");
                }}
              />
            )}
          {tab === "validation" && (initial || board.role === "Admin") && (
            <Validation
              cases={() => choose("cases")}
              t={t}
              offline={!!initial}
              embedded={embedded}
            />
          )}
          {tab === "settings" && (initial || board.role === "Admin") && (
            <Settings
              offline={!!initial}
              versions={versions}
              setVersions={setVersions}
              t={t}
              d={draft}
              update={setDraft}
            />
          )}
          {tab === "cases" && (initial || board.role === "Admin") && (
            <Cases
              turkish={tr}
              offline={!!initial}
              lookup={(item) => {
                const site = item.Site.toLowerCase();
                seedSearch({
                  host: item.Host,
                  site: sites.includes(site) ? site : "",
                });
                choose("inventory");
              }}
            />
          )}
          {tab === "vault" && (initial || board.role === "Admin") && (
            <Vault t={t} offline={!!initial} />
          )}
          {["inventory", "discovery"].includes(tab) && (
            <Assets
              key={String(tr)}
              seed={seed}
              switchView={() =>
                choose(tab === "discovery" ? "inventory" : "discovery")
              }
              offline={!!initial}
              t={t}
              discovery={tab === "discovery"}
              simulate={(id) => {
                selectLab(id);
                choose("simulation");
              }}
            />
          )}
          {tab === "simulation" && <Simulation tr={tr} start={lab} />}
          {!initial && ["home", "impact", "audit", "results"].includes(tab) && (
            <div className="tools">
              <b>{board.role}</b>
              <button disabled={busy} onClick={() => void sync()}>
                {t("Refresh reviews", "İncelemeleri yenile")}
              </button>
              {board.reviews.length > 0 && (
                <select
                  value={session?.ID}
                  onChange={(e) => pick(e.target.value)}
                >
                  {board.reviews.map((s) => (
                    <option key={s.ID} value={s.ID}>
                      {new Date(s.Created * 1000).toLocaleString(
                        t("en-GB", "tr-TR"),
                      )}{" "}
                      · {s.Owner} · {s.ID.slice(0, 6)}
                    </option>
                  ))}
                </select>
              )}
              {["Admin", "Editor"].includes(board.role) && (
                <label>
                  {t(
                    "Submit grouped inventory",
                    "Gruplu envanteri incelemeye sun",
                  )}{" "}
                  <input
                    disabled={busy}
                    type="file"
                    accept=".json"
                    onChange={(e) => void submit(e.target.files?.[0])}
                  />
                </label>
              )}
            </div>
          )}
          {err && (
            <p role="alert">
              {t(
                "Request denied or unavailable. Refresh before retrying.",
                "İstek reddedildi veya servis erişilemedi. Yenileyip tekrar kontrol edin.",
              )}
            </p>
          )}
          {initial && ["home", "impact", "audit"].includes(tab) && (
            <small>
              {t(
                "Local preview. Voting requires Grafana.",
                "Yerel önizleme · Karar kaydı için Grafana oturumu gerekir.",
              )}
            </small>
          )}
          {session && ["home", "impact", "audit", "results"].includes(tab) && (
            <small>
              {t("Submitted by", "Talep eden")} {session.Owner} ·{" "}
              {t("Deadline", "Son karar zamanı")}{" "}
              {new Date(session.Expires * 1000).toLocaleString(
                t("en-GB", "tr-TR"),
              )}{" "}
              · {t("Revision", "Sürüm")} {session.Revision}
            </small>
          )}
          {tab === "home" &&
            (!impact ? (
              <article>
                <h3>{t("No review selected", "İnceleme seçilmedi")}</h3>
                <button onClick={() => choose("catalog")}>
                  {t("Explore tasks", "Görevleri keşfet")}
                </button>
              </article>
            ) : (
              <>
                <div className="totals">
                  {[
                    [t("Inventory", "Envanter"), total],
                    [t("Pending review", "Karar bekliyor"), queue.length],
                    [t("Dependencies", "Bağımlılıklar"), waiting.length],
                    [t("Eligible", "Uygun"), eligible],
                  ].map(([label, value]) => (
                    <article key={label}>
                      <small>{label}</small>
                      <b>{value}</b>
                    </article>
                  ))}
                </div>
                <article className="hero">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 340 240"
                    preserveAspectRatio="xMaxYMid slice"
                  >
                    {Array.from({ length: 19 }, (_, n) => (
                      <path
                        key={n}
                        d={`M0 ${8 + n * 13} C120 ${8 + n * 13} 95 120 210 120 S300 ${20 + n * 11} 375 ${20 + n * 11}`}
                        fill="none"
                        stroke={n < 9 ? "#80ADFF" : "#54E0BF"}
                        opacity={0.2 + n * 0.025}
                      />
                    ))}
                    {[57, 38, 20, 7].map((r) => (
                      <circle
                        key={r}
                        cx="210"
                        cy="120"
                        r={r}
                        stroke="#54E0BF"
                        strokeOpacity={1 - r / 67}
                        fill={r === 7 ? "#54E0BF" : "none"}
                      />
                    ))}
                  </svg>
                  <span className="eyebrow">
                    {t("Review queue", "KARAR SIRASI")}
                  </span>
                  <h3>
                    {queue.length
                      ? queue.length +
                        t(" plans pending review", " plan karar bekliyor")
                      : t("No pending decisions", "Karar bekleyen plan yok")}
                  </h3>
                  <p>
                    {queue.length
                      ? t("Start with the largest scope", "En geniş kapsam") +
                        " · " +
                        t("Zone ", "Saha ") +
                        queue[0].Zone +
                        " / " +
                        tasks[queue[0].Task].name +
                        ". "
                      : null}
                    {waiting.length > 0 &&
                      waiting.length +
                        t(
                          " plans depend on earlier decisions.",
                          " plan önkoşul bekliyor.",
                        )}
                  </p>
                  <button onClick={() => inspect(queue[0]?.Zone || "")}>
                    {t("Inspect impact", "Etkiyi incele")} →
                  </button>
                </article>
                <div className="insights">
                  <article>
                    <h3>{t("Inventory scope", "Envanter kapsamı")}</h3>
                    <div
                      className="ring"
                      style={{
                        background: `conic-gradient(#FFCD80 ${percent(review)},#54E0BF 0 ${percent(eligible)},#577292 0)`,
                      }}
                    >
                      <div>
                        <b>{total}</b>
                        <small>{t("records", "toplam kayıt")}</small>
                      </div>
                    </div>
                    {[
                      [t("To review", "İncelenecek"), review, "#FFCD80"],
                      [
                        t("Remaining in scope", "Diğer uygun kayıtlar"),
                        eligible - review,
                        "#54E0BF",
                      ],
                      [
                        t("Excluded", "Kapsam dışı"),
                        total - eligible,
                        "#577292",
                      ],
                    ].map(([l, v, c]) => (
                      <div className="legend" key={l}>
                        <i style={{ background: String(c) }} />
                        {l}
                        <strong>{v}</strong>
                      </div>
                    ))}
                  </article>
                  <article>
                    <h3>
                      {t("Pending by impact", "Etki büyüklüğüne göre planlar")}
                    </h3>
                    {!queue.length && (
                      <small>
                        {t("No pending decisions", "Karar bekleyen plan yok")}
                      </small>
                    )}
                    {queue.map((p) => {
                      const next = waiting.filter((w) =>
                        w.Depends?.includes(p.ID),
                      );
                      return (
                        <button
                          className="queue"
                          key={p.ID}
                          onClick={() => inspect(p.Zone)}
                        >
                          <strong>
                            {p.Total} / {p.Scope} ↗
                          </strong>
                          {t("Zone ", "Saha ")}
                          {p.Zone} · {tasks[p.Task].name}
                          <div className="bar">
                            <i
                              style={{
                                width: (100 * p.Total) / (p.Scope || 1) + "%",
                              }}
                            />
                          </div>
                          <small>
                            {t("Risk", "Risk")} · {risk[p.Risk]}
                            {next.length > 0 &&
                              "   →   " +
                                next.map((w) => tasks[w.Task].name).join(", ")}
                          </small>
                        </button>
                      );
                    })}
                    <small>
                      {t(
                        "Affected records / task scope. The arrow shows dependent tasks.",
                        "Etkilenen kayıt / görev kapsamı. Ok, bu kararı bekleyen görevi gösterir.",
                      )}
                    </small>
                  </article>
                </div>
              </>
            ))}
          {tab === "catalog" && (
            <>
              <div className="flow">
                {Object.entries(tasks).map(([k, v]) => (
                  <article key={k}>
                    <small className={v.risk}>
                      {risk[v.risk]} ·{" "}
                      {v.risk === "high"
                        ? "2 × Admin"
                        : v.risk === "medium"
                          ? "Admin"
                          : "Editor / Admin"}
                    </small>
                    <h3>{v.name}</h3>
                    <p>{v.verify}</p>
                    <small>
                      {t("Prerequisites", "Önkoşullar")} ·{" "}
                      {v.depends.map((x) => tasks[x].name).join(", ") || "—"}
                    </small>
                  </article>
                ))}
              </div>
              <p>
                {t(
                  "Viewer reads. Editors and administrators submit. The requester cannot vote. A rejection blocks related downstream plans.",
                  "Viewer kayıtları okur. Editor ve Admin talep açabilir. Talep eden oy veremez. Ret kararı ilgili alt planları engeller.",
                )}
              </p>
            </>
          )}
          {tab === "audit" && (
            <>
              {!session?.Votes.length && (
                <p>{t("No decisions", "Henüz karar yok")}</p>
              )}
              {session?.Votes.map((v, i) => (
                <article key={i}>
                  <strong>
                    {v.Plan} ·{" "}
                    {v.Choice === "approve" ? state.approved : state.rejected}
                  </strong>{" "}
                  · {v.Actor} ({v.Role}) ·{" "}
                  {new Date(v.At * 1000).toLocaleString(t("en-GB", "tr-TR"))}
                  <small>
                    {v.Reason === "scope_checked"
                      ? t("Scope checked", "Kapsam kontrol edildi")
                      : t("Insufficient evidence", "Yetersiz kanıt")}
                  </small>
                </article>
              ))}
            </>
          )}
          {tab === "results" && (
            <>
              <p>
                {t(
                  "Read-only outputs. A downloaded dashboard is a static snapshot.",
                  "Salt okunur çıktılar. İndirilen dashboard bu değerlendirmenin anlık görüntüsüdür.",
                )}
              </p>
              {impact && (
                <a
                  download="katvero-results.json"
                  href={
                    "data:application/json;charset=utf-8," +
                    encodeURIComponent(JSON.stringify(report))
                  }
                >
                  {t("Download Grafana dashboard", "Grafana dashboard indir")}
                </a>
              )}
              {!initial && (
                <>
                  <a href="/d/signalbrief-inventory">
                    {t("Inventory results", "Envanter sonuçları")}
                  </a>
                  <a href="/d/signalbrief-priority">
                    {t("Priority results", "Öncelik sonuçları")}
                  </a>
                </>
              )}
            </>
          )}
          {tab === "impact" &&
            (!impact ? (
              <p>
                {t(
                  "No review selected. Open the task catalog or submit an anonymized group file.",
                  "İnceleme seçilmedi. Görev kataloğunu açın veya anonim grup dosyası yükleyin.",
                )}
              </p>
            ) : (
              <>
                <div className="totals">
                  {[
                    [impact.Eligible, t("Eligible", "Uygun kayıt")],
                    [impact.Excluded, t("Excluded", "Kapsam dışı")],
                    [
                      impact.Unique,
                      t("Unique records to review", "İncelenecek tekil kayıt"),
                    ],
                    [
                      impact.Plans.filter((x) => x.Status === "waiting").length,
                      t("Waiting on dependencies", "Önkoşul bekleyen plan"),
                    ],
                  ].map(([n, l]) => (
                    <article key={l}>
                      <small>{l}</small>
                      <b>{n}</b>
                    </article>
                  ))}
                </div>
                <div className="tools">
                  {["", "A", "B"].map((z) => (
                    <button
                      key={z}
                      className={zone === z ? "active" : ""}
                      onClick={() => filter(z)}
                    >
                      {z
                        ? t("Zone ", "Saha ") + z
                        : t("All zones", "Tüm sahalar")}
                    </button>
                  ))}
                  <small>
                    {t(
                      "Orange · direct / Blue · additional dependency impact",
                      "Turuncu · doğrudan / Mavi · ek bağımlılık etkisi",
                    )}
                  </small>
                </div>
                <div className="wrap">
                  <table>
                    <thead>
                      <tr>
                        {[
                          t("Task", "Görev"),
                          t("Risk", "Risk"),
                          t("Direct", "Doğrudan"),
                          t("Indirect", "Dolaylı"),
                          t("Total / scope", "Etki / kapsam"),
                          t("Decision", "Karar"),
                        ].map((k) => (
                          <th key={k}>{k}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {plans.map((p) => (
                        <tr key={p.ID}>
                          <td>
                            <strong>
                              {p.Zone} · {tasks[p.Task].name}
                            </strong>
                            {p.Depends.map((id) => (
                              <small key={id}>
                                ↳ {tasks[id.slice(2)].name}
                              </small>
                            ))}
                          </td>
                          <td className={p.Risk}>{risk[p.Risk]}</td>
                          <td>{p.Direct}</td>
                          <td>{p.Indirect}</td>
                          <td>
                            {p.Total} / {p.Scope}
                            <div className="bar">
                              <i
                                style={{
                                  width: (100 * p.Direct) / p.Scope + "%",
                                  background: "#ffbd64",
                                }}
                              />
                              <i
                                style={{
                                  width: (100 * p.Indirect) / p.Scope + "%",
                                  background: "#67adff",
                                }}
                              />
                            </div>
                          </td>
                          <td>
                            <span className={p.Status}>
                              {state[p.Status]}
                              {p.Required > 0
                                ? " · " + p.Granted + "/" + p.Required
                                : ""}
                            </span>
                            {!initial && p.CanVote && (
                              <div className="tools">
                                <button
                                  disabled={busy}
                                  onClick={() => vote(p, true)}
                                >
                                  {t("Approve", "Onayla")}
                                </button>
                                <button
                                  disabled={busy}
                                  onClick={() => vote(p, false)}
                                >
                                  {t("Reject", "Reddet")}
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p>
                  {t(
                    "Counts overlap across tasks. This describes review dependencies, not confirmed outages. Approval never triggers execution.",
                    "Aynı kayıt birden fazla görevde yer alabilir. Zincirleme etki, doğrulanması gereken kapsamı gösterir. Onay hiçbir işlem çalıştırmaz.",
                  )}
                </p>
              </>
            ))}
        </div>
      </div>
    </div>
  );
}
type Manifest = Record<string, string | string[] | boolean>;
const catalog: {
  version: string;
  profiles: Record<
    string,
    { name: string; kind: string; desired: Manifest; verify: string }
  >;
  fixtures: Record<
    string,
    { site: string; kind: string; state: string; current: Manifest }
  >;
} = JSON.parse("{\n  \"version\": \"0.5.2\",\n  \"profiles\": {\n    \"windows_logs\": {\n      \"name\": \"Windows \u00b7 Alloy\",\n      \"kind\": \"windows\",\n      \"desired\": {\"agent\": \"alloy\", \"channels\": [\"Application\", \"Security\", \"System\"]},\n      \"verify\": \"windows_channels\"\n    },\n    \"vm_metrics\": {\n      \"name\": \"VMware \u00b7 VM metrics\",\n      \"kind\": \"vm\",\n      \"desired\": {\"metrics\": [\"cpu\", \"memory\", \"power\"]},\n      \"verify\": \"vm_series\"\n    },\n    \"device_logs\": {\n      \"name\": \"Network \u00b7 Syslog\",\n      \"kind\": \"switch\",\n      \"desired\": {\"collector\": \"alloy\", \"source_label\": true},\n      \"verify\": \"log_source\"\n    }\n  },\n  \"fixtures\": {\n    \"lab-win-01\": {\"site\":\"primary\",\"kind\":\"windows\",\"state\":\"ready\",\"current\":{\"agent\":\"alloy\",\"channels\":[\"Application\",\"System\"]}},\n    \"lab-win-02\": {\"site\":\"drc\",\"kind\":\"windows\",\"state\":\"ready\",\"current\":{\"agent\":\"alloy\",\"channels\":[\"Application\",\"Security\",\"System\"]}},\n    \"lab-vm-01\": {\"site\":\"primary\",\"kind\":\"vm\",\"state\":\"ready\",\"current\":{\"metrics\":[\"power\"]}},\n    \"lab-switch-01\": {\"site\":\"drc\",\"kind\":\"switch\",\"state\":\"ready\",\"current\":{\"collector\":\"alloy\",\"source_label\":false}},\n    \"lab-unknown-01\": {\"site\":\"primary\",\"kind\":\"unknown\",\"state\":\"unverified\",\"current\":{}},\n    \"lab-offline-01\": {\"site\":\"drc\",\"kind\":\"vm\",\"state\":\"offline\",\"current\":{}},\n    \"lab-held-01\": {\"site\":\"primary\",\"kind\":\"windows\",\"state\":\"held\",\"current\":{}}\n  }\n}\n");

function Simulation({ tr, start }: { tr: boolean; start: string }) {
  const t = (en: string, turkish: string) => (tr ? turkish : en);

  const [fixture, target] = React.useState(start);
  const [profile, select] = React.useState(
    Object.keys(catalog.profiles).find(
      (k) => catalog.profiles[k].kind === catalog.fixtures[start].kind,
    ) || "windows_logs",
  );
  const [report, show] = React.useState("");
  const item = catalog.fixtures[fixture];
  const policy = catalog.profiles[profile];
  const blocked = item.state !== "ready" || item.kind !== policy.kind;
  const diff = Object.keys(policy.desired).filter(
    (k) =>
      JSON.stringify(item.current[k]) !== JSON.stringify(policy.desired[k]),
  );
  const request = JSON.stringify({
    version: catalog.version,
    fixture,
    profile,
  });
  const checks: Record<string, string> = {
    windows_channels: t(
      "Compare the three Windows channels in Loki.",
      "Loki’de üç Windows kanalını karşılaştır.",
    ),
    vm_series: t(
      "Check CPU, memory and power series.",
      "CPU, bellek ve güç serilerini kontrol et.",
    ),
    log_source: t(
      "Check the log source label.",
      "Log kaynağı etiketini kontrol et.",
    ),
  };
  const reasons: Record<string, string> = {
    offline: t("Powered off", "Kapalı"),
    held: t("On hold", "Beklemeye alındı"),
    unverified: t("Unverified identity", "Kimlik doğrulanmadı"),
    ready: t(
      "Profile does not match target type",
      "Profil cihaz türü ile uyumsuz",
    ),
  };
  async function load(file?: File) {
    if (!file) return;
    try {
      if (file.size > 8192) throw Error();
      const r = JSON.parse(await file.text());
      if (
        r.mode !== "offline-check" ||
        r.applied !== false ||
        r.version !== catalog.version ||
        r.fixture !== fixture ||
        r.profile !== profile ||
        r.site !== item.site ||
        r.result !== (diff.length ? "change" : "aligned") ||
        JSON.stringify(r.before) !== JSON.stringify(item.current) ||
        JSON.stringify(r.after) !== JSON.stringify(policy.desired) ||
        JSON.stringify(r.rollback) !== JSON.stringify(item.current) ||
        JSON.stringify(r.affected) !== JSON.stringify(diff.slice().sort()) ||
        r.verify !== policy.verify ||
        !/^[0-9a-f-]{36}$/.test(r.run) ||
        !Number.isFinite(Date.parse(r.time))
      )
        throw Error();
      show(request);
    } catch {
      show("invalid");
    }
  }
  return (
    <section aria-label="Ansible">
      <>
        <h2>
          {t("Ansible · Offline simulation", "Ansible · Çevrimdışı simülasyon")}
        </h2>
        <p className="muted">
          {t(
            "Synthetic devices only. No remote execution or credentials. Reports stay in this browser session.",
            "Yalnız örnek cihazlar. Uzak bağlantı ve kasa erişimi yok. Rapor yalnız bu oturumda görüntülenir.",
          )}
        </p>
        <div className="line">
          <label>
            {t("Test device", "Test cihazı")}{" "}
            <select
              value={fixture}
              onChange={(e) => {
                target(e.target.value);
                show("");
              }}
            >
              {Object.entries(catalog.fixtures).map(([id, v]) => (
                <option key={id} value={id}>
                  {v.site} · {id}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("Profile", "Profil")}{" "}
            <select
              value={profile}
              onChange={(e) => {
                select(e.target.value);
                show("");
              }}
            >
              {Object.entries(catalog.profiles).map(([id, v]) => (
                <option key={id} value={id}>
                  {tr
                    ? v.name
                        .replace("Network · Syslog", "Ağ · Syslog")
                        .replace(
                          "VMware · VM metrics",
                          "VMware · VM metrikleri",
                        )
                    : v.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {blocked ? (
          <p role="alert" className="amber">
            {t("Blocked", "Engellendi")} · {reasons[item.state]}
          </p>
        ) : (
          <>
            <p className="mint">
              {t("Planned differences", "Planlanan farklar")} · {diff.length}{" "}
              {t("fields", "alan")}
            </p>
            <table style={{ width: "100%", textAlign: "left" }}>
              <thead>
                <tr>
                  <th>{t("Field", "Alan")}</th>
                  <th>{t("Current / rollback", "Mevcut / geri dönüş")}</th>
                  <th>{t("Desired", "Hedef")}</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(policy.desired).map(([k, v]) => (
                  <tr key={k} className={diff.includes(k) ? "amber" : ""}>
                    <td>{k}</td>
                    <td>{JSON.stringify(item.current[k])}</td>
                    <td>{JSON.stringify(v)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>{checks[policy.verify]}</p>
            <a
              className="mint"
              download="request.json"
              href={
                "data:application/json;charset=utf-8," +
                encodeURIComponent(request)
              }
            >
              {t(
                "Download local check request",
                "Yerel kontrol isteğini indir",
              )}
            </a>
            <pre style={{ whiteSpace: "pre-wrap" }}>
              python simulation/simulate.py request.json report.json
            </pre>
            <label>
              {t("Review local report", "Yerel raporu incele")}{" "}
              <input
                key={request}
                type="file"
                accept=".json"
                onChange={(e) => {
                  void load(e.target.files?.[0]);
                }}
              />
            </label>
            {report === request && (
              <p className="mint">
                {t(
                  "Report matches preview. No changes applied.",
                  "Rapor önizlemeyle eşleşiyor. Değişiklik uygulanmadı.",
                )}
              </p>
            )}
            {report === "invalid" && (
              <p role="alert" className="amber">
                {t("Report rejected", "Rapor reddedildi")}
              </p>
            )}
          </>
        )}
      </>
    </section>
  );
}
function Cases({
  turkish,
  offline,
  lookup,
}: {
  turkish: boolean;
  offline: boolean;
  lookup: (item: Incident) => void;
}) {
  const [data, set] = React.useState<Payload>(),
    [error, fail] = React.useState(false),
    [id, pick] = React.useState(""),
    [q, filter] = React.useState(""),
    [mode, show] = React.useState("all"),
    [busy, wait] = React.useState(false);
  const t = (en: string, tr: string) => (turkish ? tr : en);
  async function refresh() {
    if (offline) {
      set({
        providers: ["Demo"],
        cloud: false,
        delivery: false,
        local: false,
        actions: {
          check_channel: "Compare event times with collector position.",
          check_agent: "Check the agent service.",
        },
        cases: [
          {
            ID: "sample01",
            Site: "primary",
            Host: "lab-win-01",
            Route: "local",
            State: "preview",
            Status: "firing",
            Signals: ["Application", "Security"],
            Action: "check_channel",
            Options: [],
            History: ["check_agent"],
            Verified: false,
            Confirmed: "",
            Created: 1797642000,
          },
          {
            ID: "sample02",
            Site: "drc",
            Host: "lab-win-02",
            Route: "standard",
            State: "preview",
            Status: "resolved",
            Signals: ["System"],
            Action: "check_agent",
            Options: [],
            History: [],
            Verified: true,
            Confirmed: "check_agent",
            Created: 1797634800,
          },
        ],
      });
      return;
    }
    wait(true);
    try {
      set(await getBackendSrv().get<Payload>(base + "cases"));
      fail(false);
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  React.useEffect(() => {
    void refresh();
  }, [offline]);
  const items = data?.cases || [];
  const rows = items.filter(
    (x) =>
      (x.Host + " " + x.Site + " " + x.Signals.join(" "))
        .toLowerCase()
        .includes(q.toLowerCase()) &&
      (mode === "all" ||
        (mode === "history"
          ? x.Verified
          : mode === "standard"
            ? x.Route === "standard"
            : x.State === "failed")),
  );
  const current = rows.find((x) => x.ID === id) || rows[0];
  const explain = (code: string) =>
    (turkish ? trAdvice[code] : data?.actions[code]) || code;
  async function verify(item: Incident, action: string) {
    if (offline) return;
    if (
      !await askOperator(
        action === "none"
          ? t(
              "Record that none of these checks helped?",
              "Hiçbir kontrolün yardımcı olmadığını kaydetmek istiyor musunuz?",
            )
          : t(
              "Confirm this check helped resolve the incident? This saves a reference only.",
              "Bu kontrol çözümde işe yaradı mı? Yalnızca vaka hafızasına kaydedilir.",
            ),
      )
    )
      return;
    wait(true);
    try {
      await getBackendSrv().post(base + "verify", { id: item.ID, action });
      await refresh();
    } catch {
      fail(true);
      wait(false);
    }
  }
  return (
    <div>
      {(!offline || labPreview) && (
        <FailureCases t={t} learning={!!data?.labLearning && !offline} />
      )}
      {data?.labLearning && !offline && <ResponseMemory t={t} />}
      {offline ? (
        <p className="medium">
          {t(
            "Synthetic cases. No inference or delivery.",
            "Örnek vakalar. Model ve bildirimler çalıştırılmaz.",
          )}
        </p>
      ) : (
        <button disabled={busy} onClick={refresh}>
          {t("Refresh", "Yenile")}
        </button>
      )}
      {error && (
        <p role="alert" className="amber">
          {t(
            "Request failed. Check permissions and backend health.",
            "İstek başarısız. Yetkileri ve servis sağlığını kontrol et.",
          )}
        </p>
      )}
      {!error && data && (
        <>
          <div className="line">
            <span className="muted">
              {data.providers.join(" → ")} ·{" "}
              {data.cloud
                ? t("Cloud allowed", "Buluta izin var")
                : t("Cloud off", "Bulut kapalı")}{" "}
              ·{" "}
              {data.local
                ? t("Socket configured", "Soket tanımlı")
                : t("No local socket", "Yerel soket yok")}
            </span>
            <b className={data.delivery ? "mint" : "amber"}>
              {data.delivery
                ? t("Email enabled", "E-posta açık")
                : t("Plugin SMTP off", "Eklenti SMTP kapalı")}
            </b>
          </div>
          <div className="stats">
            {[
              [items.length, t("Recent groups", "Son gruplar")],
              [
                items.reduce((s, x) => s + x.Signals.length, 0),
                t("Signals", "Sinyaller"),
              ],
              [
                items.filter((x) => x.Verified && x.Confirmed !== "none")
                  .length,
                t("Verified checks", "Doğrulanmış kontrol"),
              ],
              [
                items.filter((x) => x.State === "failed").length,
                t("Delivery failures", "Teslim hatası"),
              ],
            ].map(([n, label]) => (
              <div key={label}>
                <b>{n}</b>
                <span className="muted">{label}</span>
              </div>
            ))}
          </div>
          <div className="workspace">
            <div>
              <div className="line">
                <input
                  aria-label="Filter"
                  placeholder={t(
                    "Host, site or signal",
                    "Sunucu, saha veya sinyal",
                  )}
                  value={q}
                  onChange={(e) => filter(e.target.value)}
                />
                <select
                  aria-label="View"
                  value={mode}
                  onChange={(e) => show(e.target.value)}
                >
                  <option value="all">
                    {t("All records", "Tüm kayıtlar")}
                  </option>
                  <option value="history">
                    {t("Reviewed", "Değerlendirilenler")}
                  </option>
                  <option value="standard">{t("Standard", "Standart")}</option>
                  <option value="failed">{t("Failed", "Hatalar")}</option>
                </select>
              </div>
              {!rows.length && (
                <p>{t("No matching incidents.", "Eşleşen vaka yok.")}</p>
              )}
              {rows.map((x) => (
                <button
                  key={x.ID}
                  className={"row " + (current?.ID === x.ID ? "chosen" : "")}
                  onClick={() => pick(x.ID)}
                >
                  <div className="line">
                    <strong>{x.Host}</strong>
                    <small className={x.Status === "firing" ? "amber" : "mint"}>
                      {x.Status === "firing"
                        ? t("Firing", "Aktif")
                        : x.Status === "resolved"
                          ? t("Resolved", "Çözüldü")
                          : x.Status}{" "}
                      · {x.Signals.length}
                    </small>
                  </div>
                  <div className="line">
                    <small>
                      {x.Site} ·{" "}
                      {x.Route === "local"
                        ? t("Local", "Yerel")
                        : x.Route === "standard"
                          ? t("Standard", "Standart")
                          : x.Route}{" "}
                      ·{" "}
                      {x.State === "preview"
                        ? t("Preview", "Önizleme")
                        : x.State === "failed"
                          ? t("Failed", "Başarısız")
                          : x.State}
                    </small>
                    <small>
                      {new Date(x.Created * 1000).toLocaleString(
                        t("en-GB", "tr-TR"),
                      )}
                    </small>
                  </div>
                </button>
              ))}
            </div>
            <aside>
              {current ? (
                <>
                  <div className="line">
                    <small>{current.Site}</small>
                    <small>#{current.ID.slice(0, 8)}</small>
                  </div>
                  <h2>{current.Host}</h2>
                  <div className="tools">
                    <button onClick={() => lookup(current)}>
                      {t("Search inventory", "Envanterde ara")}
                    </button>
                  </div>
                  {current.Signals.map((s, i) => (
                    <span className="tag" key={i}>
                      {s}
                    </span>
                  ))}
                  <div className="accent">
                    <small className="mint">
                      {t("NEXT CHECK", "SONRAKİ KONTROL")}
                    </small>
                    <p>{explain(current.Action)}</p>
                    {data.labLearning &&
                      !offline &&
                      current.Route === "local" &&
                      current.Status === "firing" && (
                        <AdviceTrust
                          key={current.ID}
                          t={t}
                          caseId={current.ID}
                          choice={current.Action}
                        />
                      )}
                  </div>
                  <section>
                    <h3>{t("Case memory", "Vaka hafızası")}</h3>
                    <p className="muted">
                      {current.History?.length
                        ? t("Verified matches", "Doğrulanmış eşleşme") +
                          " · " +
                          current.History.length
                        : t(
                            "No verified match when received.",
                            "Alındığında doğrulanmış eşleşme yoktu.",
                          )}
                    </p>
                    {[...new Set(current.History || [])].map((k) => (
                      <p key={k}>{explain(k)}</p>
                    ))}
                    {current.Verified ? (
                      <strong className="mint">
                        {current.Confirmed === "none"
                          ? t("None helped", "Hiçbiri yardımcı olmadı")
                          : t("✓ Verified", "✓ Doğrulandı") +
                            " · " +
                            explain(current.Confirmed)}
                      </strong>
                    ) : (
                      !offline &&
                      current.Status === "firing" &&
                      current.State !== "failed" &&
                      current.Options.some((o) => o !== "inspect") && (
                        <>
                          <h3>
                            {t(
                              "Which check helped?",
                              "Hangi kontrol işe yaradı?",
                            )}
                          </h3>
                          {(data.labLearning
                            ? [...current.Options, "none"]
                            : current.Options
                          ).map((o) => (
                            <button
                              key={o}
                              className="row"
                              disabled={busy}
                              onClick={() => verify(current, o)}
                            >
                              {o === "none"
                                ? t("None helped", "Hiçbiri yardımcı olmadı")
                                : explain(o)}
                            </button>
                          ))}
                        </>
                      )
                    )}
                  </section>
                  <section>
                    <small>
                      {t(
                        "Records operator feedback only. No remediation is triggered.",
                        "Yalnızca geri bildirim kaydeder. Düzeltme çalıştırmaz.",
                      )}
                    </small>
                  </section>
                </>
              ) : (
                <p>
                  {t(
                    "Select a record to review its evidence.",
                    "Bulguları görmek için bir kayıt seç.",
                  )}
                </p>
              )}
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
// END KATVERO
function Root() {
  return <><DecisionHost/><Katvero tr={navigator.language.startsWith("tr")} /></>;
}
export const plugin = new AppPlugin().setRootPage(Root);

// Display labels only. Identifiers, alert fingerprints and API records stay unchanged.
function kvText(value:string,t:Translator):string {
 const words:Record<string,[string,string]>={
  "Windows Defender Firewall is disabled on every profile":["Windows Defender Firewall is disabled on every profile","Windows Defender Güvenlik Duvarı tüm profillerde kapalı"],
  "PowerStore Ethernet portunda alım tamponu yetersizliği nedeniyle paket kaybı":["PowerStore Ethernet packet loss due to insufficient receive buffers","PowerStore Ethernet portunda alım tamponu yetersizliği nedeniyle paket kaybı"],
  critical:["Critical","Kritik"],warning:["Warning","Uyarı"],information:["Information","Bilgi"],info:["Information","Bilgi"],error:["Error","Hata"],active:["Active","Aktif"],pending:["Pending","Bekliyor"],resolved:["Resolved","Çözüldü"],
  Security:["Security","Güvenlik"],System:["System","Sistem"],Application:["Application","Uygulama"],
  ingress:["Ingress","Giriş"],egress:["Egress","Çıkış"],
  "VM CPU %":["VM CPU %","Sanal makine işlemcisi %"],"Probe (0/1)":["Probe (0/1)","Erişim testi (0/1)"],"Up (0/1)":["Up (0/1)","Erişilebilirlik (0/1)"],
  VM:["Virtual machine","Sanal makine"],unclassified:["Unclassified","Sınıflandırılmamış"],
  dell_powerstore_node:["PowerStore node","PowerStore düğümü"],dell_powerstore_appliance:["PowerStore appliance","PowerStore cihazı"],
  vmware_management:["VMware management","VMware yönetimi"],vmware_replication:["VMware replication","VMware çoğaltma"],
  veeam_server:["Veeam server","Veeam sunucusu"],veeam_proxy:["Veeam proxy","Veeam vekil sunucusu"],
  check_array:["Storage diagnostics","Depolama teşhisi"],check_port:["Port diagnostics","Port teşhisi"],check_policy:["Firewall policy","Güvenlik duvarı politikası"],check_profile:["Firewall profile","Güvenlik duvarı profili"],
  main:["Main plan","Ana plan"],inventory:["Management access inventory","Yönetim erişimi envanteri"],preserve:["Access paths","Erişim yolları"],capture:["Traffic and buffer loss","Trafik ve tampon kaybı"],physical:["Physical link","Fiziksel bağlantı"]
 };
 const products:Record<string,string>={fortiswitch:"FortiSwitch",fortigate:"FortiGate",dell_idrac:"Dell iDRAC",dell_powerstore:"Dell PowerStore",dell_datadomain:"Dell Data Domain",vmware:"VMware",vmware_srm:"VMware SRM",vmware_vvf:"VMware VVF"};
 if(Object.prototype.hasOwnProperty.call(words,value))return t(...words[value]);
 return Object.prototype.hasOwnProperty.call(products,value)?products[value]:value;
}

// Translate known service codes without changing identifiers or profile names.
function kvService(code:string,t:Translator):string {
 const key=code.toLowerCase();
 const mapped=kvText(key==="vm"?"VM":key,t);
 return mapped===key ? kvText(code,t) : mapped;
}
function kvServices(codes:string[],t:Translator,kind=""):string {
 const labels=Array.from(new Set(codes.map(code=>kvService(code,t))));
 return labels.filter(label=>label!==kvService(kind,t)).join(", ");
}

type LocalAdvice={Case:string;Action:string;Members:number;Analyzed:number;Checked:number};
type LiveCard = {
  PortFaults?:{Peer:string;Node:string;Port:number;Start:number;Checked:number;Measured:number;Rate:number;SwitchDelta:number|null}[];
  At:number; Series:Record<string,{At:number;Value:number}[]>;
  Sources:Record<string,boolean>;Minutes:number;FlowEnd:number;
  Logs:{At:number;Channel:string;Code:string;Level:string}[];
  Alerts:{At:number;Name:string;Severity:string;State:string;AI?:LocalAdvice}[];
  Edges:{Peer:string;Direction:string;Proto:string;Port:number;Sensor:string;Observation:string;Bytes:number}[];
};
function DeviceCard({asset,assets,t}:{asset:DiscoveredAsset;assets:DiscoveredAsset[];t:Translator}){
 const c=asset.Card;
 const [tab,setTab]=React.useState(0);
 const [peer,setPeer]=React.useState("");
 if(!c || Date.now()/1000-c.At>300)return <p>{t("Waiting for current device data","Güncel cihaz verisi bekleniyor")}</p>;
 const labels=[t("Metrics","Metrikler"),t("Loki events","Loki olayları"),t("Active alerts","Aktif alarmlar"),t("Flow map","Bağlantı haritası")];
 const clock=(s:number)=>new Date(s*1000).toLocaleTimeString(t("en-GB","tr-TR"), {hour:"2-digit",minute:"2-digit",second:"2-digit"});
 const peers=Array.from(new Set(c.Edges.map(x=>x.Peer)));
 const name=(id:string)=>assets.find(a=>a.ID===id)?.Name??"—";
 const series=Object.entries(c.Series);
 const items=[series,c.Logs,c.Alerts,c.Edges];
 const box:React.CSSProperties={border:"1px solid #8797ac50",borderRadius:9,padding:12,minWidth:0};
 const accent="#20b6a1";
 return <section style={{...box,margin:"12px 0",background:"#7889aa09"}} aria-label={t("Device activity","Cihaz etkinliği")}>
 <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center",marginBottom:12}}>
 {labels.map((v,i)=><button type="button" key={i} onClick={()=>setTab(i)} aria-pressed={tab===i} style={{borderRadius:6,border:"1px solid #8797ac55",padding:"6px 10px",background:tab===i?"#116860":"transparent",color:tab===i?"white":"inherit"}}>{v} · {items[i].length}</button>)}
 <small style={{marginLeft:"auto"}}>{clock(c.At)}</small></div>
 {!c.Sources[["metrics","logs","alerts","flows"][tab]]?<p role="status">{t("Source unavailable or identity not verified","Kaynağa erişilemedi veya cihaz eşleşmedi")}</p>:!items[tab].length?<p>{t("No matching records in this window","Bu aralıkta eşleşen kayıt yok")}</p>:
 tab===0?<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(245px,100%),1fr))",gap:10}}>
 {series.map(([key,points])=>{
 const values=points.map(p=>p.Value),max=Math.max(...values,1),min=Math.min(...values,0);
 const x=(s:number)=>Math.max(0,Math.min(300,(s-c.At+3600)/12)),y=(v:number)=>78-72*(v-min)/(max-min);
 return <div key={key} style={box}><strong>{kvText(key,t)}</strong> · {values[values.length-1]?.toLocaleString(t("en-GB","tr-TR"),{minimumFractionDigits:2,maximumFractionDigits:2})}
 <svg role="img" aria-label={kvText(key,t)} viewBox="0 0 300 84" style={{display:"block",width:"100%"}}>
 {[6,42,78].map(v=><path key={v} d={'M0 '+v+'H300'} stroke="#8995a54a"/>)}
 <path d={points.map((p,i)=>(!i||p.At-points[i-1].At>90?"M":"L")+x(p.At)+" "+y(p.Value)).join(" ")} fill="none" stroke={accent} strokeWidth={2}/>
 {points.map(p=><circle key={p.At} cx={x(p.At)} cy={y(p.Value)} r={2} fill={accent}><title>{clock(p.At)} · {p.Value}</title></circle>)}</svg>
 <small>{clock(c.At-3600)} — {clock(c.At)} · {t("60 min","60 dk")}</small></div>})}</div>
 :tab===1?<div><small>{t("Last 15 min · event metadata only","Son 15 dk · olay üst verisi")}</small>{c.Logs.map((l,i)=><p key={i}>{clock(l.At)} · {kvText(l.Channel,t)} · {kvText(l.Level,t)} · {l.Code}</p>)}</div>
 :tab===2?<div>{c.Alerts.map((a,i)=><div key={i} style={{...box,borderLeft:"4px solid #ea9556"}}><b>{kvText(a.Name,t)}</b><p>{kvText(a.Severity,t)} · {kvText(a.State,t)} · {new Date(a.At*1000).toLocaleString(t("en-GB","tr-TR"))}</p><AdviceNote advice={a.AI} ready={!!c.Sources.ai} t={t}/></div>)}</div>
 :<div><small>Akvorado · {c.Minutes} {t("min","dk")} · {clock(c.FlowEnd)} · {t("Top observations, sensors shown separately","En yüksek hacimli gözlemler, sensörler ayrı")}</small>
 <div style={{display:"flex",gap:5,flexWrap:"wrap",margin:"10px 0"}}>{["",...peers].map(id=><button type="button" key={id} aria-pressed={id===peer} onClick={()=>setPeer(id)}>{id?name(id):t("All","Tümü")}</button>)}</div>
 {c.Edges.filter(e=>!peers.includes(peer)||e.Peer===peer).map((e,i)=><div key={i} style={{display:"grid",alignItems:"center",gridTemplateColumns:"1fr 1.2fr 1fr",gap:6,marginBottom:8,textAlign:"center",overflowWrap:"anywhere"}}>
 <strong style={box}>{asset.Name}</strong><div><b>{e.Proto} / {e.Port}</b><div style={{color:accent,fontSize:18}}>{e.Direction==="out"?"━━━▶":"◀━━━"}</div><small>{e.Bytes.toLocaleString(t("en-GB","tr-TR"))} B · {e.Sensor} {e.Observation==="undefined"?"":kvText(e.Observation,t)}</small></div><button type="button" style={{...box,overflowWrap:"anywhere"}} onClick={()=>setPeer(e.Peer)}>{name(e.Peer)}</button></div>)}</div>}
 </section>
}

function AdviceNote({advice:a,ready,t}:{advice?:LocalAdvice;ready:boolean;t:Translator}){
 if(!ready || (a && Date.now()/1000-a.Checked>660))return <small>{t("Current AI analysis unavailable","Güncel yapay zekâ analizine erişilemiyor")}</small>;
 if(!a)return <small>{t("No verified match for this alert","Bu alarm için doğrulanmış analiz yok")}</small>;
 const guide:Record<string,[string,string]>={
 check_availability:[t("Target unavailable.","Hedefe erişilemiyor."),t("Check the scrape error, exporter health and last successful sample.","Ölçüm hatasını, exporter durumunu ve son başarılı örneği karşılaştırın.")],
 check_policy:[t("Public firewall profile reported off. Policy origin is unconfirmed.","Genel ağ profili kapalı görünüyor. Politikanın kaynağı henüz doğrulanmadı."),
 t("Compare effective GPO with local firewall settings and approved exceptions. If unintended, correct the source policy and verify the effective profile.","Etkin GPO ile yerel güvenlik duvarı ayarını ve onaylı istisnaları karşılaştırın. Kasıtsız bir değişiklikse kaynak politikayı düzeltip etkin profili doğrulayın.")],
 check_profile:[t("The reported firewall profile needs verification.","Bildirilen güvenlik duvarı profili doğrulanmalı."),t("Check the active network category and the effective profile before planning a correction.","Düzeltme planlamadan önce etkin ağ kategorisini ve uygulanan profili doğrulayın.")],
 check_array:[t("PowerStore reports a hardware condition. The affected component is not confirmed.","PowerStore donanım uyarısı var. Etkilenen bileşen henüz doğrulanmadı."),
 t("Compare current REST events and counter deltas with the matching switch port. If errors are increasing, add timestamps to the existing support case.","REST olaylarını ve sayaç artışını karşılık gelen ağ anahtarının portuyla aynı zaman aralığında karşılaştırın. Hatalar artıyorsa mevcut destek kaydına zaman bilgilerini ekleyin.")],
 check_port:[t("A link fault is possible.","Bağlantı hatası olasılığı var."),t("Compare both port counters and optics before scheduling maintenance.","Bakım planlamadan önce iki uçtaki port sayaçlarını ve optik değerleri karşılaştırın.")],
 check_delivery:[t("Log delivery may be interrupted.","Günlük iletimi kesilmiş olabilir."),t("Compare the source event time, Alloy queue and Loki ingestion. Restore the failing stage and verify a recent event.","Kaynak olay zamanını, Alloy kuyruğunu ve Loki alımını karşılaştırın. Aksayan aşamayı düzeltip yeni bir olayla doğrulayın.")],
 inspect:[t("Cause unconfirmed.","Neden doğrulanmadı."),t("Compare device metrics and logs at the alert time.","Alarm anındaki cihaz metriklerini ve günlüklerini karşılaştırın.")]};
 const g=guide[a.Action];if(!g)return null;
 const when=(v:number)=>new Date(v*1000).toLocaleString(t('en-GB','tr-TR'));
 return <div style={{padding:"12px 14px",borderLeft:"3px solid #20b6a1",background:"#20b6a110",lineHeight:1.55}}>
 <strong>{t("Local AI","Yerel yapay zekâ")}</strong><p>{g[0]}</p>
 <b>{t("Recommended steps","Çözüm önerisi")}</b><p>{g[1]}</p>
 <small>{t("Analyzed","Analiz")} {when(a.Analyzed)} · {t("Last checked","Son kontrol")} {when(a.Checked)} · {t("Advisory only","Yalnız öneri")}</small></div>
}

function CaseList({assets,t}:{assets:DiscoveredAsset[];t:Translator}){
 const [site,select]=React.useState("all"),[query,search]=React.useState("");
 const rows=assets.filter(a=>site==="all"||a.Site===site).filter(a=>a.Name.toLowerCase().includes(query.trim().toLowerCase()));
 const now=Date.now()/1000;
 const fresh=rows.filter(a=>a.Card && now-a.Card.At<=300 && a.Card.Sources.alerts);
 const cases=new Map<string,{asset:DiscoveredAsset;alerts:LiveCard["Alerts"]}>();
 let total=0;
 for(const a of fresh)for(const x of a.Card!.Alerts){
  const key=a.ID+"-"+(x.AI?.Case??("pending-"+total++));
  const row=cases.get(key)??{asset:a,alerts:[] as LiveCard["Alerts"]};
  row.alerts.push(x);cases.set(key,row);
 }
 const all=Array.from(cases.values()).sort((a,b)=>Number(b.alerts[0].Severity==="critical")-Number(a.alerts[0].Severity==="critical")||b.alerts[0].At-a.alerts[0].At);
 const matched=all.filter(r=>r.alerts[0].AI && now-r.alerts[0].AI.Checked<=660);
 const available=fresh.some(a=>a.Card?.Sources.ai);
 return <section aria-label={t("AI case center","Yapay Zekâ Vaka Merkezi")}>
 <p>{t("Primary and DRC · The local model selects a diagnostic step. Guidance comes from the runbook. No actions or messages are triggered here.","PROD ve DRC · Yerel model teşhis adımını seçer. Öneri metni işletim rehberinden gelir. Bu ekran işlem başlatmaz veya bildirim göndermez.")}</p>
 <div className="tools">{["all","primary","drc"].map((s,i)=><button key={s} aria-pressed={site===s} onClick={()=>select(s)}>{[t("All","Tümü"),t("Primary","PROD"),"DRC"][i]}</button>)}
 <input aria-label={t("Search devices","Cihaz ara")} placeholder={t("Search devices","Cihaz ara")} value={query} onChange={e=>search(e.target.value)}/></div>
 {!rows.length?<p>{t("No matching devices","Eşleşen cihaz yok")}</p>:!fresh.length?<p role="status">{t("Waiting for current alert data","Güncel alarm verisi bekleniyor")}</p>:<>
 <div style={{display:"flex",gap:12,flexWrap:"wrap",margin:"16px 0"}}>
 {[[t("Active device alerts","Aktif cihaz alarmı"),all.reduce((n,r)=>n+r.alerts.length,0)],[t("AI cases","Yapay zekâ vakası"),matched.length],[t("Alerts without current analysis","Güncel analizi olmayan alarm"),all.filter(r=>!matched.includes(r)).reduce((n,r)=>n+r.alerts.length,0)]].map(([label,n])=><div key={label} style={{border:"1px solid #8797ac55",borderRadius:10,padding:16,flex:"1 1 170px"}}><strong style={{fontSize:26,display:"block"}}>{n}</strong>{label}</div>)}</div>
 {!available&&<p role="status">{t("Analysis service data unavailable","Analiz servisinin verisi alınamadı")}</p>}
 {fresh.length<rows.length&&<p>{t("Incomplete coverage","Eksik kapsam")} · {fresh.length}/{rows.length}</p>}
 {!all.length&&<p>{t("No active alerts on matched devices","Eşleşen cihazlarda aktif alarm yok")}</p>}
 {all.map(({asset:a,alerts},i)=><article key={a.ID+i} style={{marginBottom:14,padding:16,borderRadius:10,border:"1px solid #8797ac55"}}>
 <h4>{a.Name} · {a.Site==="drc"?"DRC":t("Primary","PROD")} · {alerts.length} {t("alert(s)","alarm")}</h4>
 {alerts.map((x,j)=><p key={j}><strong style={{color:x.Severity==="critical"?"#ee6659":"inherit"}}>{kvText(x.Name,t)}</strong> · {x.Severity==="critical"?t("Critical","Kritik"):x.Severity==="warning"?t("Warning","Uyarı"):x.Severity} · {new Date(x.At*1000).toLocaleString(t("en-GB","tr-TR"))}</p>)}
 <AdviceNote advice={alerts[0].AI} ready={!!a.Card?.Sources.ai} t={t}/></article>)}</>}
 </section>
}

const productionMode=true;
type ProdEvent={Asset:string;Start:number;Action:string;Plan:string;Stage:string;Site:string;Actor:string;At:number;Solution:string};
type ProdScore={Site:string;Action:string;Samples:number;Failed:number;Score:number;Streak:number;Recent:number};
type ProdKey=Pick<ProdEvent,"Asset"|"Action"|"Plan"|"Start">;
function samePlan(a:ProdKey,b:ProdKey){return a.Asset===b.Asset&&a.Action===b.Action&&a.Plan===b.Plan&&a.Start===b.Start}
function useProduction(){
 const [entries,set]=React.useState<{events:ProdEvent[];scores:RankEvidence[]}|null>(null);
 const [busy,lock]=React.useState(false),[problem,fail]=React.useState(false);
 const generation=React.useRef(0);
 const endpoint=base+"api/office/production";
 async function read(){
  const seq=++generation.current;
  try{
   const r=await fetch(endpoint,{headers:{},cache:"no-store",mode:"same-origin",redirect:"error"});
   if(!r.ok) throw Error();
   const data=await r.json();
   if(seq===generation.current)set({events:data.events,scores:data.scores.map((s:ProdScore)=>({site:s.Site,action:s.Action,samples:s.Samples,failed:s.Failed,streak:s.Streak,score:s.Score,recent:s.Recent}))});
  }catch{if(seq===generation.current)set(null)}
 }
 React.useEffect(()=>{
   if(!productionMode)return;
   read(); const id=setInterval(()=>{if(!document.hidden)read()},30000);
   return ()=>{clearInterval(id);generation.current++};
 },[]);
 async function save(d:ProdKey,stage:string,solution:string){
   if(!entries||busy)return;
   lock(true);fail(false);
   try{
    const r=await fetch(endpoint,{method:"POST",mode:"same-origin",redirect:"error",headers:{"Content-Type":"application/json"},body:JSON.stringify({Asset:d.Asset,Action:d.Action,Plan:d.Plan,Start:d.Start,Stage:stage,Solution:solution})});
    if(!r.ok||!(await r.json()).saved)throw Error();
   }catch{fail(true)}
   finally{await read();lock(false)}
 }
 async function validate(d:ProdKey){
   if(!entries||busy)return false;
   lock(true);fail(false);
   try{
    const r=await fetch(endpoint,{method:"POST",mode:"same-origin",redirect:"error",headers:{"Content-Type":"application/json"},body:JSON.stringify({Asset:d.Asset,Action:d.Action,Plan:d.Plan,Start:d.Start,Stage:"validate"})});
    if(!r.ok||!(await r.json()).eligible)throw Error();
    return true;
   }catch{fail(true);return false}
   finally{lock(false)}
 }
 return {entries,busy,problem,save,validate};
}
type ProdState=ReturnType<typeof useProduction>;
function prodLabels(t:Translator){
 const u=officeText;
 return {approved:t("Approve plan",u.pa),cancelled:t("Cancel approval",u.pc),applied:t("Record manual application",u.pm),success:t("Confirm success",u.ps),failure:t("Confirm failure",u.pf),rollback:t("Confirm rollback",u.pr)};
}
function solutions(t:Translator):Record<string,string>{
 const u=officeText;
 return {diagnosis:t("Selected diagnostic only",u.pDiag),gpo:t("GPO correction",u.pGpo),local:t("Local policy correction",u.pLocal),exception:t("Approved exception documented",u.pExcept),link:t("Physical link repair",u.pLink),storage:t("Storage configuration correction",u.pStore),vendor:t("Vendor remediation",u.pVendor)};
}
function RecordActions({state,d,t}:{state:ProdState;d:ProdKey;t:Translator}){
 const [step,ask]=React.useState(""),[solution,select]=React.useState("");
 const u=officeText,labels:Record<string,string>=prodLabels(t),options=solutions(t);
 const current=state.entries?.events.find(x=>samePlan(x,d));
 const next=!current?["approved"]:current.Stage==="approved"?["applied","cancelled"]:current.Stage==="applied"?["success","failure","rollback"]:[];
 const win=["check_policy","check_profile"].includes(d.Action);
 if(!state.entries)return null;
 return <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center",marginTop:7}}>
 {current&&<small>{prodStages(t)[current.Stage]} · {current.Actor} · {new Date(current.At*1000).toLocaleString(t("en-GB","tr-TR"))}</small>}
 {!step&&next.map(x=><button type="button" disabled={state.busy} key={x} onClick={async()=>{if(x!=="approved"||await state.validate(d))ask(x)}}>{labels[x]}</button>)}
 {step&&next.includes(step)&&<div style={{background:"#1c344a",padding:12,borderRadius:8}}>
 <b>{labels[step]}</b><p>{t("Records only. No device command. Results affect production scores.",u.pConfirm)}</p>
 {step==="applied"&&<select value={solution} aria-label={t("Choose the applied solution",u.pChoose)} onChange={e=>select(e.currentTarget.value)}>
 <option value="">{t("Choose the applied solution",u.pChoose)}</option>
 {["diagnosis",...(win?["gpo","local","exception"]:["link","storage","vendor"])].map(x=><option key={x} value={x}>{options[x]}</option>)}</select>}
 <button type="button" disabled={state.busy||(step==="applied"&&!solution)} onClick={async()=>{await state.save(d,step,step==="applied"?solution:"");ask("");select("")}}>{t("Confirm record",u.pSave)}</button>
 <button type="button" disabled={state.busy} onClick={()=>ask("")}>{t("Back",u.pBack)}</button>
 </div>}
 </div>
}
function prodStages(t:Translator):Record<string,string>{
 const u=officeText;
 return {approved:t("Approved",u.pApproved),applied:t("Applied",u.pApplied),cancelled:t("Cancelled",u.pCancelled),success:t("Successful",u.pSuccess),failure:t("Failed",u.pFailure),rollback:t("Rolled back",u.pRollback)}
}
function ProdJournal({state,assets,t}:{state:ProdState;assets:DiscoveredAsset[];t:Translator}){
 const u=officeText,events=state.entries?.events;
 if(!events)return <small>{t("Production records unavailable or access restricted",u.pNo)}</small>;
 const open=events.filter((e,i)=>["approved","applied"].includes(e.Stage)&&events.findIndex(x=>samePlan(x,e))===i);
 return <div style={{margin:"10px 0",padding:12,background:"#122339",borderRadius:10}}>
 {state.problem&&<p role="alert">{t("Could not confirm save. Check the latest records.",u.pErr)}</p>}
 <details><summary style={{cursor:"pointer"}}>{t("Production records",u.pTitle)} · {t("Pending",u.pWait)} {open.length}</summary>
 <p>{t("Manual decisions only · Last 200 events and pending work · 90 days of verified outcomes for scoring",u.pInfo)}</p>
 <div style={{maxHeight:360,overflow:"auto"}}>
 {[...open,...events.filter(x=>!open.includes(x))].map(e=><div key={[e.Asset,e.Action,e.Start,e.Plan,e.Stage].join("/")} style={{padding:9,borderTop:"1px solid #385270"}}>
 <b>{assets.find(a=>a.ID===e.Asset)?.Name||e.Asset} · {prodStages(t)[e.Stage]}</b> · {kvText(e.Action,t)} / {kvText(e.Plan,t)} · {solutions(t)[e.Solution]||""}
 <div>{new Date(e.At*1000).toLocaleString(t("en-GB","tr-TR"))} · {e.Actor} · {t("Alarm",u.alarm)} {new Date(e.Start*1000).toLocaleString(t("en-GB","tr-TR"))}</div>
 {open.includes(e)&&<RecordActions state={state} d={e} t={t}/>}
 </div>)}
 {!events.length&&<p>{t("No production records yet",u.pEmpty)}</p>}
 </div></details></div>
}

const officeEvidence: RankEvidence[]=[];
// Inputs are scoped to this Grafana inventory. No action or command endpoint.
type RankEvidence = Pick<OfficeLesson,"site"|"action"|"samples"|"failed"|"streak"|"score"|"recent">;
function rankDiagnostics(action:string, site:string, history:RankEvidence[], management:boolean, delta:number|null, now:number) {
  const storage = ["check_array","check_port"].includes(action);
  if (!storage && !["check_policy","check_profile"].includes(action)) return [];
  const candidates = storage
    ? [["main",1],["capture",2],["physical",delta!==null && delta>0 ? 1 : 3]] as const
    : [["main",2],["inventory",1],["preserve",management ? 1 : 3]] as const;
  return candidates.map(([id,risk])=>{
    const key=id==="main"?action:action+"/alt/"+id;
    const h=history.find(l=>l.site===site && l.action===key && l.recent<=now && now-l.recent<90*86400 && l.samples>0);
    const blocked=(h?.streak??0)>=2 || (id==="preserve"&&!management) || (id==="physical"&&(delta===null||delta<=0));
    const success=h?100*(h.samples-h.failed)/h.samples:0;
    // Missing history is not a success. Only use the risk ordering if all options are unobserved.
    const value=(h?0.65*h.score+0.35*success:0)-10*(risk-1);
    return {id,risk,h,blocked,value};
  }).sort((a,b)=>Number(a.blocked)-Number(b.blocked)||b.value-a.value||a.risk-b.risk);
}

function OfficeRanking({journal,start,asset,advice,t,now,delta=null,history}:{
  journal:ProdState;start:number;asset:DiscoveredAsset;advice:LocalAdvice;t:Translator;now:number;delta?:number|null;history?:OfficeLesson[];
}) {
  const card=asset.Card, u=officeText;
  if(!card || !card.Sources.ai || !card.Sources.alerts || now<card.At || now-card.At>300 ||
     now<advice.Checked || now-advice.Checked>660 || !["primary","drc"].includes(asset.Site))return null;
  const management=card.Sources.flows && now>=card.FlowEnd && now-card.FlowEnd<=300 &&
    (card.Edges||[]).some(e=>e.Proto==="TCP"&&[3389,5985,5986].includes(e.Port));
  const records=productionMode?(journal.entries?.scores??[]):history??officeEvidence;
  const choices=rankDiagnostics(advice.Action,asset.Site,records,management,delta,now);
  if(!choices.length)return null;
  const best=choices.find(x=>!x.blocked);
  const names={
    main:advice.Action==="check_policy"||advice.Action==="check_profile"
      ? t("Compare GPO and local policy",u.rankPolicy):t("Match REST events to switch counters",u.rankArray),
    capture:t("Correlate receive traffic and buffer loss",u.rankCapture),
    physical:t("Check physical error increments",u.rankPhysical),
    inventory:t("Verify management paths in inventory",u.rankInventory),
    preserve:t("Review observed RDP and WinRM paths",u.rankAccess)
  };
  return <section style={{flexBasis:"100%",padding:14,margin:"10px 0",background:"#101e32",borderRadius:10,color:"#e0ecfa"}}>
    <strong>{t("AI plan comparison",u.rankTitle)}</strong>
    <p style={{color:"#75e3d0",marginTop:8}}>{best?t("For operator approval",u.rankApproval)+" · "+names[best.id]:t("Manual review required",u.rankManual)}</p>
    <small>{choices.some(x=>x.h)?productionMode?t("Confirmed production outcomes · 90 days",u.pScores):t("Lab outcomes only · production success unknown",u.rankLab):t("No verified outcomes · ordered by risk",u.rankEmpty)}</small>
    {productionMode&&journal.problem&&<p role="alert">{t("Check the latest records.",u.pErr)}</p>}
    {choices.map(x=><div key={x.id} style={{borderTop:"1px solid #354563",padding:"9px 0"}}>
      <b>{names[x.id]}</b>
      <div>{t("Success",u.rankSuccess)} {x.h?(x.h.samples-x.h.failed)+"/"+x.h.samples:"—"} · {t("Confidence",u.rankConfidence)} {x.h?x.h.score+"/100":"—"} · {t("Risk",u.rankRisk)} {[ "",t("Low",u.rankLow),t("Medium",u.rankMid),t("High",u.rankHigh)][x.risk]}</div>
      {productionMode&&!x.blocked&&<RecordActions state={journal} d={{Asset:asset.ID,Start:start,Action:advice.Action,Plan:x.id}} t={t}/>}
      {x.blocked && <small style={{color:"#ffbf59"}}>{(x.h?.streak??0)>=2?t("Repeated rollback",u.rankBlocked):t("Insufficient supporting evidence",u.rankMissing)}</small>}
    </div>)}
    <details><summary>{t("Selection rationale",u.rankWhy)}</summary>
      <p>{t("65% confidence and 35% success, minus 10 points per risk level above low. Risk reflects diagnostic scope and access uncertainty. Two consecutive rollbacks block selection.",u.rankFormula)}</p>
      <p>{productionMode?t("Manual recording only. No automatic changes.",u.pConfirm):t("Read-only proposal. Approval is external. No device changes.",u.rankRead)}</p>
    </details>
  </section>
}

const officeText={"title": "\u0130nceleme bekleyen kay\u0131tlar", "short": "Adres e\u015fle\u015fti, cihaz ad\u0131 do\u011frulanmad\u0131", "address": "Adres bir sanal makine ile e\u015fle\u015fti. Ansible ad\u0131yla sanal makine ad\u0131 e\u015fle\u015fmedi. Sanal makine kimli\u011fini ve ba\u011fl\u0131 a\u011f kart\u0131n\u0131 do\u011frulay\u0131n. Do\u011frulanmam\u0131\u015f kay\u0131tlar i\u00e7in cihaz verileri g\u00f6sterilmez.", "ad": "AD kayd\u0131 e\u015fle\u015fmedi. Bilgisayar ad\u0131n\u0131 ve etki alan\u0131n\u0131 kontrol edin.", "vm": "Sanal makine e\u015fle\u015fmedi. Sanal makine ad\u0131n\u0131 ve lokasyonu kontrol edin.", "conflict": "Birden fazla aday bulundu. Cihaz kimliklerini kar\u015f\u0131la\u015ft\u0131r\u0131n.", "stale": "G\u00fcncel envanter bekleniyor", "back": "Listeye d\u00f6n", "first": "\u0130lk g\u00f6r\u00fclme", "last": "Son g\u00f6r\u00fclme", "gone": "Bu kay\u0131t art\u0131k inceleme listesinde de\u011fil.", "hint": "Birden fazla kay\u0131t ayn\u0131 sanal makineye ait olabilir. Cihaz detaylar\u0131n\u0131 g\u00f6rmek i\u00e7in kayd\u0131 se\u00e7in.", "all": "T\u00fcm\u00fc", "empty": "\u0130nceleme bekleyen kay\u0131t yok", "rooms": "Veri merkezleri", "services": "Servis sinyalleri \u00b7 3D", "alarm": "Aktif alarm", "signal": "Metrik var", "unknown": "Veri s\u0131n\u0131rl\u0131", "pending": "\u0130nceleme bekleyen", "connections": "G\u00f6zlenen ba\u011flant\u0131lar", "summary": "Kay\u0131t", "clear": "Se\u00e7imi kald\u0131r", "hintMap": "Mavi hatlar g\u00f6zlenen trafi\u011fi, k\u0131rm\u0131z\u0131 hatlar do\u011frulanm\u0131\u015f port alarmlar\u0131n\u0131 g\u00f6sterir. K\u0131rm\u0131z\u0131 bir hatt\u0131 se\u00e7erek kan\u0131tlar\u0131 inceleyin.", "plan": "M\u00fcdahale plan\u0131n\u0131 \u00f6nizle", "safe": "Salt okunur prova. \u00d6nce alarm\u0131 ve cihaz kimli\u011fini do\u011frulay\u0131n. \u0130\u015flem i\u00e7in ayr\u0131ca onay ve geri d\u00f6n\u00fc\u015f plan\u0131 gerekir. Komut \u00e7al\u0131\u015ft\u0131r\u0131lmad\u0131.", "none": "G\u00fcncel ba\u011flant\u0131 kayd\u0131 yok", "details": "Cihaz detaylar\u0131", "analysis": "Yapay zek\u00e2 analizi", "partial": "K\u0131smi g\u00f6r\u00fcn\u00fcm \u00b7 cihaz kart\u0131 ba\u015f\u0131na en fazla 16 ak\u0131\u015f. Sens\u00f6rler ayr\u0131 g\u00f6sterilir.", "lab": "Mant\u0131ksal yerle\u015fim", "emptyCard": "G\u00fcncel cihaz kart\u0131 yok", "allLinks": "T\u00fcm ba\u011flant\u0131lar", "expand": "Ayr\u0131nt\u0131", "minute": "dk", "view3": "3D odalar", "view2": "2D harita", "server": "Sunucu / sanal makine", "array": "Depolama", "network": "A\u011f", "other": "T\u00fcr\u00fc belirsiz", "home": "G\u00f6r\u00fcn\u00fcm\u00fc s\u0131f\u0131rla", "turn": "D\u00f6nd\u00fcr", "zoom": "Yak\u0131nla\u015ft\u0131r", "out": "Uzakla\u015ft\u0131r", "choose": "Cihaz se\u00e7in", "w": "G\u00fcncel", "i": "Beklemede", "err": "Hata", "missing": "Sinyal yok", "matched": "e\u015fle\u015fen alarm", "hint3": "Kabinetten bir cihaz se\u00e7erek trafik ba\u011flant\u0131lar\u0131n\u0131 ve alarm detaylar\u0131n\u0131 inceleyin. Kabinetler mant\u0131ksal gruplard\u0131r.", "allSites": "\u0130ki oda", "net": "G\u00fcvenlik duvar\u0131", "pending3": "\u0130nceleme", "kind": "T\u00fcr", "wide": "Geni\u015flet", "shrink": "Daralt", "ports": "Port alarmlar\u0131", "fault": "Paket kayb\u0131", "rate": "PowerStore al\u0131m kayb\u0131", "diff": "A\u011f anahtar\u0131 hata ve d\u00fc\u015f\u00fcrme saya\u00e7 art\u0131\u015f\u0131 \u00b7 20 dk", "per": "paket/sn", "cause": "Kayb\u0131n g\u00f6r\u00fcld\u00fc\u011f\u00fc yer", "why": "PowerStore y\u00f6netim portunda kullan\u0131labilir al\u0131m tamponu kalmad\u0131\u011f\u0131 i\u00e7in paketler d\u00fc\u015f\u00fcyor. Tamponlar\u0131n neden t\u00fckendi\u011fi hen\u00fcz do\u011frulanmad\u0131.", "quiet": "Kar\u015f\u0131 portta saya\u00e7 art\u0131\u015f\u0131 yok. A\u011f anahtar\u0131 ar\u0131zas\u0131 veya GBIC de\u011fi\u015fimi i\u00e7in bu veriler yeterli de\u011fil.", "busy": "Kar\u015f\u0131 portta da hata veya d\u00fc\u015f\u00fcrme art\u0131\u015f\u0131 var. \u0130ki u\u00e7taki saya\u00e7lar\u0131 ayn\u0131 zaman aral\u0131\u011f\u0131nda kar\u015f\u0131la\u015ft\u0131r\u0131n.", "na": "A\u011f anahtar\u0131 i\u00e7in yeterli g\u00fcncel saya\u00e7 \u00f6rne\u011fi yok.", "advice": "Yapay zek\u00e2 \u00f6nerisi", "guide": "Y\u00f6netim trafi\u011findeki art\u0131\u015flar\u0131 PowerStore REST olaylar\u0131yla kar\u015f\u0131la\u015ft\u0131r\u0131n. Kay\u0131p s\u00fcr\u00fcyorsa \u00f6l\u00e7\u00fcmleri ve zamanlar\u0131 Dell destek kayd\u0131na ekleyin.", "when": "\u00d6l\u00e7\u00fcm", "verify": "Kontrol", "dismiss": "Kapat", "expired": "Port kan\u0131t\u0131 g\u00fcncelli\u011fini yitirdi veya alarm art\u0131k a\u00e7\u0131k de\u011fil.", "missingAI": "G\u00fcncel yapay zek\u00e2 \u00f6nerisi al\u0131namad\u0131.", "portHint": "Yaln\u0131zca aktif alarm, \u00f6l\u00e7\u00fcm ve port e\u015fle\u015ftirmesi birlikte do\u011frulan\u0131rsa ba\u011flant\u0131 k\u0131rm\u0131z\u0131 g\u00f6sterilir.", "noLinks": "Do\u011frulanm\u0131\u015f port alarm\u0131 yok veya kan\u0131t eksik.", "simArray": "Kay\u0131p PowerStore al\u0131m taraf\u0131nda. CRC h\u0131z\u0131 s\u0131f\u0131r ve a\u011f anahtar\u0131 saya\u00e7lar\u0131nda art\u0131\u015f yok. Bak\u0131m karar\u0131 \u00f6ncesinde REST olaylar\u0131n\u0131 trafik ge\u00e7mi\u015fiyle kar\u015f\u0131la\u015ft\u0131r\u0131n.", "simCompare": "CRC veya a\u011f anahtar\u0131 saya\u00e7lar\u0131nda da hata g\u00f6r\u00fcld\u00fc. Bak\u0131m \u00f6ncesinde iki ucu birlikte inceleyin.", "simPolicy": "Son denetimde \u00fc\u00e7 profil de kapal\u0131yd\u0131. Kural de\u011fi\u015ftirmeden \u00f6nce GPO kayna\u011f\u0131n\u0131, yerel politikay\u0131 ve onayl\u0131 istisnalar\u0131 do\u011frulay\u0131n. Eri\u015fim etkisi hen\u00fcz bilinmiyor.", "simConflict": "Denetim sonucu alarm ile \u00e7eli\u015fiyor. \u00d6nce profil denetimini yenileyin.", "simIncomplete": "Karar i\u00e7in yeterli kan\u0131t yok. Eksik \u00f6l\u00e7\u00fcmleri do\u011frulay\u0131n.", "simBusy": "Ansible denetliyor\u2026", "simGo": "Ansible ile sim\u00fcle et", "simExpired": "Vaka veya kan\u0131t de\u011fi\u015fti. G\u00fcncel \u00f6neriyi tekrar deneyin.", "simActive": "Ba\u015fka bir sim\u00fclasyon devam ediyor.", "simError": "Sim\u00fclasyon sonucu do\u011frulanamad\u0131.", "simDone": "Sim\u00fclasyon tamamland\u0131", "simPassed": "g\u00f6rev ge\u00e7ti", "simChanges": "de\u011fi\u015fiklik", "simImpact": "Etki analizi", "simDevices": "cihaz kapsamda", "simLinks": "y\u00f6netim ba\u011flant\u0131s\u0131", "simPeers": "g\u00f6zlenen kar\u015f\u0131 cihaz", "simPorts": "protokol/port \u00e7ifti", "simNoPeers": "Do\u011frulanm\u0131\u015f ba\u011flant\u0131 verisi yok", "simBounds": "Uzak komut, politika de\u011fi\u015fikli\u011fi, yeniden ba\u015flatma ve e-posta yok. Canl\u0131 m\u00fcdahalenin etkisi \u00f6l\u00e7\u00fclmedi.", "simOn": "a\u00e7\u0131k", "simOff": "kapal\u0131", "simNext": "Bulgu ve sonraki kontrol", "approveHeading": "Laboratuvar onay\u0131", "labPolicy": "G\u00fcvenlik duvar\u0131 profil denetimi", "labArray": "Depolama portu te\u015fhisi", "labScope": "Ge\u00e7ici Docker servisinde bir te\u015fhis profili de\u011fi\u015fecek. Cihazlara eri\u015fim yok. Onay tek kullan\u0131ml\u0131k ve en fazla 3 dakika ge\u00e7erli.", "labFault": "HTTP 503 ile otomatik geri d\u00f6n\u00fc\u015f\u00fc test et", "labDrill": "Geri d\u00f6n\u00fc\u015f provas\u0131n\u0131 onayla", "labApply": "Onayla ve laboratuvarda uygula", "labRunning": "Ansible uygulamas\u0131 ve servis kontrolleri s\u00fcr\u00fcyor\u2026", "labUnknown": "Sonu\u00e7 do\u011frulanamad\u0131. Yeni bir sim\u00fclasyon ba\u015flat\u0131n.", "labBack": "Otomatik geri d\u00f6n\u00fc\u015f do\u011fruland\u0131", "labOK": "Uyguland\u0131 ve do\u011fruland\u0131", "labBefore": "\u00d6nce", "labAfter": "Sonra", "labFinal": "Son kontrol", "labExact": "\u0130lk yap\u0131land\u0131rma ve ilk sa\u011fl\u0131k yan\u0131t\u0131 birebir geri geldi.", "labExpected": "Te\u015fhis servisi beklenen bulguyu d\u00f6nd\u00fcrd\u00fc.", "labWrites": "laboratuvar yazma i\u015flemi", "labGone": "Ge\u00e7ici konteyner kald\u0131r\u0131ld\u0131", "hApplied": "Uyguland\u0131", "hRollback": "Geri al\u0131nd\u0131", "hApproved": "Onayland\u0131", "hRunning": "\u00c7al\u0131\u015f\u0131yor", "hUnknown": "Do\u011frulanamad\u0131", "hTitle": "\u0130\u015flem ge\u00e7mi\u015fi", "hFilter": "Ge\u00e7mi\u015fte cihaz se\u00e7", "hAll": "T\u00fcm cihazlar", "hRefresh": "Yenile", "hHint": "Laboratuvar te\u015fhis ge\u00e7mi\u015fi. Hata provalar\u0131 ve belirsiz sonu\u00e7lar \u00f6\u011frenmeye kat\u0131lmaz.", "hError": "Ge\u00e7mi\u015f okunamad\u0131", "hEmpty": "Hen\u00fcz kay\u0131t yok", "hDrill": "Hata provas\u0131", "hStart": "Ba\u015flad\u0131", "hTasks": "g\u00f6rev", "hNew": "Daha yeni", "hOld": "Daha eski", "hReviewArray": "\u00d6nce geri al\u0131nan te\u015fhis profilini ve a\u011f anahtar\u0131 portu e\u015fle\u015fmesini inceleyin.", "hReviewPolicy": "\u00d6nce geri al\u0131nan denetimin veri kayna\u011f\u0131n\u0131 ve politika istisnalar\u0131n\u0131 kontrol edin.", "hPreferArray": "\u0130lk ad\u0131m olarak port saya\u00e7lar\u0131n\u0131 kar\u015f\u0131la\u015ft\u0131r\u0131n.", "hPreferPolicy": "\u0130lk ad\u0131m olarak \u00fc\u00e7 g\u00fcvenlik duvar\u0131 profilini birlikte denetleyin.", "hLimited": "\u00d6rnek say\u0131s\u0131 az. \u00d6nceki te\u015fhis s\u0131ras\u0131n\u0131 koruyun.", "hLearning": "Laboratuvar deneyimi", "hSuccess": "ba\u015far\u0131l\u0131 vaka", "hScope": "Ayn\u0131 saha, eylem ve s\u00fcr\u00fcm \u00b7 90 g\u00fcn \u00b7 yaln\u0131z te\u015fhis profilinin ba\u015far\u0131s\u0131", "score": "Te\u015fhis g\u00fcveni", "scoreEmpty": "Do\u011frulanm\u0131\u015f ge\u00e7mi\u015f yok", "streak": "ard\u0131\u015f\u0131k geri d\u00f6n\u00fc\u015f", "scoreWhy": "Puan nas\u0131l hesapland\u0131?", "scoreHow": "100 \u00d7 (ba\u015far\u0131l\u0131 vaka + 1) / (toplam vaka + 2). Ayn\u0131 cihaz ve alarm ba\u015flang\u0131c\u0131 tek vaka say\u0131l\u0131r. Provalar ve belirsiz sonu\u00e7lar hari\u00e7tir. Art arda iki geri d\u00f6n\u00fc\u015fte ayn\u0131 plan\u0131n onay\u0131 durur.", "altStorage": "Tekrarlayan geri d\u00f6n\u00fc\u015fler nedeniyle \u00f6nce ilgili portun al\u0131m trafi\u011fini ve kay\u0131p saya\u00e7lar\u0131n\u0131 ayr\u0131 inceleyin.", "altWindows": "Tekrarlayan geri d\u00f6n\u00fc\u015fler nedeniyle \u00f6nce y\u00f6netim eri\u015fimi ba\u011f\u0131ml\u0131l\u0131klar\u0131n\u0131 inceleyin.", "altCapture": "Bu porttaki trafik ve tampon kayb\u0131n\u0131 ayn\u0131 zaman aral\u0131\u011f\u0131nda kaydedin. Donan\u0131m bak\u0131m\u0131ndan \u00f6nce REST olaylar\u0131yla kar\u015f\u0131la\u015ft\u0131r\u0131n.", "altPhysical": "Bak\u0131m karar\u0131 \u00f6ncesinde iki u\u00e7taki CRC ve paket d\u00fc\u015f\u00fcrme art\u0131\u015flar\u0131n\u0131 kar\u015f\u0131la\u015ft\u0131r\u0131n.", "altPreserve": "G\u00f6zlenen RDP veya WinRM yollar\u0131n\u0131 koruyun. Politika de\u011fi\u015fikli\u011fi \u00f6ncesinde ba\u011f\u0131ms\u0131z eri\u015fim yolunu do\u011frulay\u0131n.", "altInventory": "\u00d6rnekte y\u00f6netim yolu g\u00f6r\u00fcnm\u00fcyor. Politika de\u011fi\u015fikli\u011fi \u00f6ncesi eri\u015fimi envanterden do\u011frulay\u0131n.", "altGo": "Alternatifi Ansible ile sim\u00fcle et", "altCompare": "Alternatifi kar\u015f\u0131la\u015ft\u0131r", "altTitle": "Alternatif \u00e7\u00f6z\u00fcm", "altPort": "Port baz\u0131nda te\u015fhis", "altAccess": "Y\u00f6netim eri\u015fimi denetimi", "altBlocked": "Tekrarlayan geri d\u00f6n\u00fc\u015f nedeniyle \u00f6nceki plan\u0131n onay\u0131 durduruldu.", "altManual": "\u0130ste\u011fe ba\u011fl\u0131 kar\u015f\u0131la\u015ft\u0131rma", "altPeers": "G\u00f6zlenen RDP / WinRM kar\u015f\u0131 cihazlar\u0131", "altPredicted": "\u00f6ng\u00f6r\u00fclen profil de\u011fi\u015fikli\u011fi", "altChanged": "uygulanan de\u011fi\u015fiklik", "pa": "Plan\u0131 onayla", "pc": "Onay\u0131 iptal et", "pm": "Uygulanan \u00e7\u00f6z\u00fcm\u00fc kaydet", "ps": "Ba\u015far\u0131y\u0131 do\u011frula", "pf": "Ba\u015far\u0131s\u0131zl\u0131\u011f\u0131 do\u011frula", "pr": "Geri d\u00f6n\u00fc\u015f\u00fc do\u011frula", "pDiag": "Yaln\u0131z se\u00e7ilen te\u015fhis uyguland\u0131", "pGpo": "GPO d\u00fczeltmesi", "pLocal": "Yerel politika d\u00fczeltmesi", "pExcept": "Onayl\u0131 istisna belgelendi", "pLink": "Fiziksel ba\u011flant\u0131 onar\u0131m\u0131", "pStore": "Depolama yap\u0131land\u0131rmas\u0131 d\u00fczeltildi", "pVendor": "\u00dcretici \u00e7\u00f6z\u00fcm\u00fc uyguland\u0131", "pConfirm": "Yaln\u0131z kay\u0131t olu\u015fturulur. Cihaza komut g\u00f6nderilmez. Do\u011frulanan sonu\u00e7lar \u00fcretim puan\u0131n\u0131 etkiler.", "pChoose": "Uygulanan \u00e7\u00f6z\u00fcm\u00fc se\u00e7in", "pSave": "Kayd\u0131 do\u011frula", "pBack": "Vazge\u00e7", "pApproved": "Onayland\u0131", "pApplied": "Uyguland\u0131", "pCancelled": "\u0130ptal edildi", "pSuccess": "Ba\u015far\u0131l\u0131", "pFailure": "Ba\u015far\u0131s\u0131z", "pRollback": "Geri al\u0131nd\u0131", "pNo": "\u00dcretim kay\u0131tlar\u0131 al\u0131namad\u0131 veya yetki yok", "pErr": "Kay\u0131t do\u011frulanamad\u0131. Son kay\u0131tlar\u0131 kontrol edin.", "pTitle": "\u00dcretim kay\u0131tlar\u0131", "pWait": "Bekleyen", "pInfo": "Otomatik m\u00fcdahale kapal\u0131 \u00b7 Son 200 i\u015flem ve a\u00e7\u0131k kay\u0131tlar \u00b7 G\u00fcven puan\u0131 son 90 g\u00fcn\u00fcn do\u011frulanm\u0131\u015f sonu\u00e7lar\u0131na dayan\u0131r.", "pEmpty": "Hen\u00fcz \u00fcretim kayd\u0131 yok", "pScores": "Do\u011frulanm\u0131\u015f \u00fcretim sonu\u00e7lar\u0131 \u00b7 90 g\u00fcn", "rankPolicy": "GPO ve yerel politikay\u0131 kar\u015f\u0131la\u015ft\u0131r", "rankArray": "REST olaylar\u0131n\u0131 a\u011f anahtar\u0131 saya\u00e7lar\u0131yla e\u015fle\u015ftir", "rankCapture": "Al\u0131m trafi\u011fini tampon kayb\u0131yla kar\u015f\u0131la\u015ft\u0131r", "rankPhysical": "Fiziksel hata art\u0131\u015flar\u0131n\u0131 incele", "rankInventory": "Y\u00f6netim yollar\u0131n\u0131 envanterden do\u011frula", "rankAccess": "G\u00f6zlenen RDP ve WinRM yollar\u0131n\u0131 incele", "rankTitle": "Yapay zek\u00e2 \u00e7\u00f6z\u00fcm kar\u015f\u0131la\u015ft\u0131rmas\u0131", "rankApproval": "Operat\u00f6r onay\u0131na \u00f6nerilen te\u015fhis", "rankManual": "Operat\u00f6r incelemesi gerekiyor", "rankLab": "Laboratuvar sonu\u00e7lar\u0131 \u00b7 \u00dcretim ba\u015far\u0131s\u0131 bilinmiyor", "rankEmpty": "Do\u011frulanm\u0131\u015f sonu\u00e7 yok \u00b7 Riske g\u00f6re s\u0131raland\u0131", "rankSuccess": "Ba\u015far\u0131", "rankConfidence": "G\u00fcven", "rankRisk": "Risk", "rankLow": "D\u00fc\u015f\u00fck", "rankMid": "Orta", "rankHigh": "Y\u00fcksek", "rankBlocked": "Tekrarlayan geri d\u00f6n\u00fc\u015f", "rankMissing": "Destekleyici kan\u0131t yetersiz", "rankWhy": "Se\u00e7im gerek\u00e7esi", "rankFormula": "G\u00fcven puan\u0131n\u0131n %65\u2019i ve ba\u015far\u0131 oran\u0131n\u0131n %35\u2019i toplan\u0131r. D\u00fc\u015f\u00fck riskin \u00fczerindeki her kademe i\u00e7in 10 puan d\u00fc\u015f\u00fcl\u00fcr. Risk, te\u015fhis kapsam\u0131 ve eri\u015fim belirsizli\u011fiyle belirlenir. Art arda iki geri d\u00f6n\u00fc\u015fte plan elenir.", "rankRead": "Salt okunur \u00f6neri. Onay ekran d\u0131\u015f\u0131nda verilir. Cihazda de\u011fi\u015fiklik yap\u0131lmaz.", "altScore": "Alternatifin g\u00fcven puan\u0131", "altStop": "Alternatif iki kez geri al\u0131nd\u0131. Operat\u00f6r incelemesi gerekiyor.", "altApply": "Alternatif te\u015fhis profili"};
function OfficeHost({ t }: { t: Translator }) {
  const [review, setReview] = React.useState("rooms");
  const useTurkish=t("en","tr")==="tr";
  const node = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (review === "rooms" || review === "list" || !node.current) return;
    return officeBundle().mount(
      node.current,
      () => getBackendSrv().get(base + "api/office/state"),
      () => setReview("list"),
      useTurkish,
    );
  }, [review,useTurkish]);
  return (
    <section>
      <button
        type="button"
        onClick={() => setReview(review === "services" ? "rooms" : "services")}
      >
        {review === "services"
          ? t("Data centers", officeText.rooms)
          : t("Service signals · 3D", officeText.services)}
      </button>
      {review === "services" ? (
        <div ref={node} />
      ) : (
        <PublishedInventory org={1} t={t} officeReview={review} />
      )}
    </section>
  );
}
function officeBundle() {return scene as unknown as OfficeModule;}
type OfficeModule = {
  mountHall: (
    el: HTMLElement,
    get: () => Promise<unknown>,
  ) => { update: (v: HallProps) => void; dispose: () => void };
  mount: (
    node: HTMLElement,
    get: () => Promise<unknown>,
    review: () => void,
    useTurkish: boolean,
  ) => () => void;
};

function OfficeReviews({
  view,
  t,
  start,
}: {
  start: string;
  view: PhysicalView;
  t: Translator;
}) {
  const [list, showList] = React.useState(start === "list");
  const [id, pick] = React.useState("");
  const [site, filter] = React.useState("all");
  const heading = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => {
    heading.current?.focus();
  }, [id, list]);
  const reasons: Record<string, string> = {
    "Adres eşleşti · doğrula": t(
      "Address matches a VM, but the inventory name does not. Verify the VM and its network adapter.",
      officeText.address,
    ),
    "AD eşleşmedi": t(
      "No matching directory object. Check the computer name and domain.",
      officeText.ad,
    ),
    "VM eşleşmedi": t(
      "No matching virtual machine. Check the VM name and site.",
      officeText.vm,
    ),
    "Kimlik çakışması": t(
      "Multiple candidates. Compare the device identifiers.",
      officeText.conflict,
    ),
  };
  const label = (s: string) => (s === "primary" ? t("Primary","PROD") : "DRC");
  if (
    view.Org !== 1 ||
    view.Stale ||
    view.SourceStale ||
    view.Editable ||
    !view.Assets
  )
    return (
      <p role="status">
        {t("Waiting for current inventory", officeText.stale)}
      </p>
    );
  const rows = view.Assets.filter((a) =>
    Object.prototype.hasOwnProperty.call(reasons, a.Review),
  ).sort(
    (a, b) => b.Site.localeCompare(a.Site) || a.Name.localeCompare(b.Name),
  );
  const chosen = rows.find((a) => a.ID === id);
  const visible = rows.filter((a) => site === "all" || a.Site === site);
  const title = t("Pending review", officeText.title);
  const date = (n: number) =>
    new Date(n * 1000).toLocaleString(t("en-GB", "tr-TR"));
  return (
    <section className="kv-pending">
      <style>{`
      .kv-pending{margin-top:14px;color:#ecf5ff;background:#0d192a;border:1px solid #304862;border-radius:14px;padding:clamp(12px,3%,24px)}
      .kv-pending h3{margin:4px 0 14px;overflow-wrap:anywhere;color:#f4f8ff}
      .kv-pending .kv-filters{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0}
      .kv-pending .kv-filters button[aria-pressed=true]{background:#174e51;color:#a6fff1;border-color:#41caba}
      .kv-pending button.kv-line{display:grid;width:100%;grid-template-columns:1fr auto;text-align:left;white-space:normal;gap:6px 12px;padding:14px;margin:7px 0;background:#12243a;color:#eaf5ff;border:1px solid #294360;border-radius:9px;cursor:pointer}
      .kv-pending button.kv-line:hover,.kv-pending button.kv-line:focus-visible{border-color:#53decb;background:#18334b}
      .kv-line b{overflow-wrap:anywhere}.kv-line small{color:#70e9da}.kv-line span{grid-column:1/-1;color:#ffcf86;font-size:13px}
      .kv-pending .kv-explain{color:#c6d8ed;line-height:1.55;font-size:14px}
      .kv-pending .kv-reason{padding:12px;border-left:3px solid #ffc067;background:#282534;color:#ffe1af;margin:12px 0}
    `}</style>
      {!list ? (
        <Rooms
          assets={view.Assets}
          pending={rows}
          t={t}
          onReview={(key: string) => {
            pick(key);
            showList(true);
          }}
        />
      ) : (
        <>
          <button
            type="button"
            onClick={() => {
              pick("");
              showList(false);
            }}
          >
            ← {t("Data centers", officeText.rooms)}
          </button>
          <h3 ref={heading} tabIndex={-1}>
            {chosen ? chosen.Name : title + " · " + rows.length}
          </h3>
          {id ? (
            <>
              <button type="button" onClick={() => pick("")}>
                ← {t("Back to list", officeText.back)}
              </button>
              {chosen ? (
                <div key={chosen.ID}>
                  <p className="kv-explain">
                    {label(chosen.Site)} ·{" "}
                    {[kvText(chosen.Kind,t), chosen.Sources]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </p>
                  <div className="kv-reason">{reasons[chosen.Review]}</div>
                  <div className="kv-explain">
                    {t("First seen", officeText.first)} ·{" "}
                    {date(chosen.FirstSeen)}
                    <br />
                    {t("Last seen", officeText.last)} · {date(chosen.LastSeen)}
                  </div>
                  <DeviceCard asset={chosen} assets={view.Assets} t={t} />
                  <MonitoringTips assets={[chosen]} t={t} />
                  <AssetCoverage e={chosen.Evidence} t={t} />
                </div>
              ) : (
                <p role="status">
                  {t("This record is no longer pending.", officeText.gone)}
                </p>
              )}
            </>
          ) : (
            <>
              <div className="kv-explain">
                {t(
                  "Multiple inventory records can refer to the same VM. Select a record for device details.",
                  officeText.hint,
                )}
              </div>
              <div className="kv-filters">
                {["all", "primary", "drc"].map((s) => (
                  <button
                    type="button"
                    key={s}
                    aria-pressed={site === s}
                    onClick={() => filter(s)}
                  >
                    {s === "all" ? t("All", officeText.all) : label(s)} ·{" "}
                    {s === "all"
                      ? rows.length
                      : rows.filter((a) => a.Site === s).length}
                  </button>
                ))}
              </div>
              {visible.map((a) => (
                <button
                  className="kv-line"
                  type="button"
                  key={a.ID}
                  onClick={() => pick(a.ID)}
                >
                  <b>{a.Name}</b>
                  <small>{label(a.Site)} ↗</small>
                  <span>
                    {t(
                      a.Review === "Adres eşleşti · doğrula"
                        ? "Address match only"
                        : reasons[a.Review],
                      a.Review === "Adres eşleşti · doğrula"
                        ? officeText.short
                        : reasons[a.Review],
                    )}
                  </span>
                </button>
              ))}
              {!visible.length && (
                <p role="status">{t("No pending records", officeText.empty)}</p>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
type HallProps = {
  devices: {
    id: string;
    site: string;
    name: string;
    kind: string;
    kindLabel: string;
    color: string;
    state: string;
    label: string;
    dim: boolean;
  }[];
  links: string[][];
  faults: {
    key: string;
    src: string;
    dst: string;
    node: string;
    port: number;
    label: string;
  }[];
  openFault: (key: string) => void;
  id: string;
  peer: string;
  select: (id: string, peer?: string) => void;
  turkish: boolean;
};
function HallView(data: HallProps) {
  const node = React.useRef<HTMLDivElement>(null);
  const hall = React.useRef<ReturnType<
    ReturnType<typeof officeBundle>["mountHall"]
  > | null>(null);
  React.useEffect(() => {
    if (!node.current) return;
    const instance = officeBundle().mountHall(node.current, () =>
      getBackendSrv().get(base + "api/office/state"),
    );
    hall.current = instance;
    return () => {
      hall.current = null;
      instance.dispose();
    };
  }, []);
  React.useEffect(() => {
    hall.current?.update(data);
  }, [data]);
  return <div ref={node} />;
}
function Rooms({
  assets,
  pending,
  t,
  onReview,
}: {
  assets: DiscoveredAsset[];
  pending: DiscoveredAsset[];
  t: Translator;
  onReview: (key: string) => void;
}) {
  const [hasHistory, setHistory] = React.useState(false);
  const journal=useProduction();
  const log = useOfficeHistory(hasHistory);
  const [enabled, enable] = React.useState(false);
  React.useEffect(() => {
    if (window.location.hostname !== "127.0.0.1") return;
    const c = new AbortController();
    fetch(base + "api/office/check-enabled", {
      signal: c.signal,
      mode: "same-origin",
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((v) => {
        enable(v?.enabled === true);
        setHistory(v?.history === true);
      })
      .catch(() => {});
    return () => c.abort();
  }, []);
  const [wide, expand] = React.useState(false);
  React.useEffect(() => {
    if (!wide) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") expand(false);
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [wide]);
  const [flat, setFlat] = React.useState(false);
  const [id, pick] = React.useState("");
  const [faultKey, openFault] = React.useState("");
  const panel = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (faultKey) panel.current?.focus();
  }, [faultKey]);
  const [peer, link] = React.useState("");
  const [alarmsOnly, filter] = React.useState(false);
  const [plan, preview] = React.useState("");
  const u = officeText,
    now = Date.now() / 1000;
  const byID = new Map(assets.map((a) => [a.ID, a]));
  const wait = new Set(pending.map((a) => a.ID));
  const fresh = (a: DiscoveredAsset) =>
    a.Card && now - a.Card.At <= 300 ? a.Card : undefined;
  const alerts = (a: DiscoveredAsset) =>
    fresh(a)?.Sources.alerts
      ? fresh(a)!.Alerts.filter((x) => x.State === "active")
      : [];
  const red = "#ff687b",
    gold = "#ffbf59",
    mint = "#44e7c1",
    grey = "#829cb8";
  const color = (a: DiscoveredAsset) =>
    alerts(a).length
      ? red
      : wait.has(a.ID)
        ? gold
        : fresh(a)?.Sources.metrics && Object.keys(fresh(a)!.Series).length
          ? mint
          : grey;
  const faults = assets
    .flatMap((a) =>
      (fresh(a)?.PortFaults || []).flatMap((f) => {
        const b = byID.get(f.Peer);
        if (
          !b ||
          b.Site !== a.Site ||
          a.Kind !== "dell_powerstore" ||
          b.Kind !== "fortiswitch" ||
          now - f.Checked > 90 ||
          now - f.Measured > 1200 ||
          f.Rate <= 0
        )
          return [];
        const matches = alerts(a).filter(
          (x) => x.At === f.Start && x.Name.startsWith("PowerStore Ethernet"),
        );
        if (!matches.length) return [];
        const tip = matches[0].AI;
        const advice =
          tip &&
          a.Card?.Sources.ai &&
          now - tip.Checked <= 660 &&
          matches.every(
            (x) => x.AI?.Case === tip.Case && x.AI?.Action === tip.Action,
          ) &&
          tip.Action === "check_array"
            ? tip
            : undefined;
        return [
          {
            key: [a.ID, b.ID, f.Node, f.Port, f.Start].join("/"),
            src: a.ID,
            dst: b.ID,
            node: f.Node,
            port: f.Port,
            label:
              a.Name +
              " · " +
              f.Node +
              t(" Management ↔ "," Yönetim ↔ ") +
              b.Name +
              " · port" +
              f.Port,
            advice,
            f,
          },
        ];
      }),
    )
    .sort((a, b) => a.label.localeCompare(b.label));
  const issue = faults.find((x) => x.key === faultKey);
  const selected = byID.get(id);
  const alarmAssets = assets.filter((a) => alerts(a).length);
  const count = alarmAssets.reduce((n, a) => n + alerts(a).length, 0);
  const choose = (key: string, other = "") => {
    openFault("");
    pick(key);
    link(other);
    preview("");
    filter(false);
  };
  const groups = ["primary", "drc"].map((site) =>
    assets
      .filter((a) => a.Site === site)
      .sort((a, b) => a.ID.localeCompare(b.ID)),
  );
  const columns = groups.map((g) =>
    Math.max(3, Math.ceil(Math.sqrt(g.length * 1.05))),
  );
  const width = columns.map((n) => n * 70 + 30),
    height =
      80 +
      Math.max(...groups.map((g, i) => Math.ceil(g.length / columns[i]))) * 74;
  const W = width[0] + width[1] + 68;
  const pos = new Map<string, { x: number; y: number }>();
  groups.forEach((g, i) =>
    g.forEach((a, j) =>
      pos.set(a.ID, {
        x: (i ? width[0] + 68 : 0) + 50 + 70 * (j % columns[i]),
        y: 88 + 74 * Math.floor(j / columns[i]),
      }),
    ),
  );
  // Each flow can appear on either or both endpoint cards. Preserve sensor and observation.
  const edges = new Map<
    string,
    {
      src: string;
      dst: string;
      e: LiveCard["Edges"][number];
      end: number;
      mins: number;
    }
  >();
  for (const a of assets) {
    const c = fresh(a);
    if (!c?.Sources.flows || !c.FlowEnd || now - c.FlowEnd > 300) continue;
    for (const e of c.Edges) {
      if (
        !pos.has(e.Peer) ||
        !pos.has(a.ID) ||
        e.Peer === a.ID ||
        !["in", "out"].includes(e.Direction)
      )
        continue;
      const [src, dst] =
        e.Direction === "out" ? [a.ID, e.Peer] : [e.Peer, a.ID];
      edges.set(
        JSON.stringify([
          src,
          dst,
          e.Sensor,
          e.Observation,
          e.Proto,
          e.Port,
          c.FlowEnd,
        ]),
        { src, dst, e, end: c.FlowEnd, mins: c.Minutes },
      );
    }
  }
  const flows = [...edges.values()]
    .filter((f) => !selected || f.src === id || f.dst === id)
    .sort((a, b) => b.e.Bytes - a.e.Bytes);
  const pairs = new Map<string, string[]>();
  for (const f of flows)
    pairs.set([f.src, f.dst].sort().join("/"), [f.src, f.dst]);
  const visible = flows.filter(
    (f) => !peer || peer === f.src || peer === f.dst,
  );
  const focus = selected ? [selected] : alarmsOnly ? alarmAssets : [];
  const tag = (a: DiscoveredAsset) =>
    a.Name.replace(/^LAB-(PRIMARY|DRC)-/, "").padStart(2, "0");
  const legend = [
    [red, t("Active alerts", u.alarm)],
    [gold, t("Pending review", u.pending)],
    [mint, t("Metrics", u.signal)],
    [grey, t("Limited data", u.unknown)],
  ];
  const ai = assets.flatMap((a) =>
    alerts(a).filter(
      (x) => fresh(a)?.Sources.ai && x.AI && now - x.AI.Checked <= 660,
    ),
  ).length;
  return (
    <div
      className="kv-rooms"
      style={
        wide
          ? {
              position: "fixed",
              inset: 0,
              zIndex: 1500,
              overflowY: "auto",
              padding: 16,
              background: "#091529",
            }
          : {}
      }
    >
      <style>{`
 .kv-rooms .kv-top{display:flex;flex-wrap:wrap;gap:9px;align-items:center;margin:10px 0 14px}
 .kv-rooms .kv-top button,.kv-rooms summary{cursor:pointer;white-space:normal;border-radius:8px;background:#182e49;color:#e3f3ff;padding:8px 11px;border:1px solid #365372}
 .kv-rooms .kv-top button:hover,.kv-rooms .kv-top [aria-pressed=true]{border-color:#70dfff;background:#214269}
 .kv-rooms svg [role=button]{cursor:pointer;outline:none}
 .kv-rooms svg [role=button]:is(:hover,:focus-visible) .rim{stroke:white;stroke-width:3}
 .kv-rooms article{background:#112339;padding:14px;margin:12px 0;border-radius:10px;overflow-wrap:anywhere}
 .kv-rooms .kv-flow{display:flex;gap:6px;flex-wrap:wrap;align-items:center;padding:9px 0;border-bottom:1px solid #2c4661}
 .kv-rooms .kv-flow button{overflow-wrap:anywhere;white-space:normal;color:#84ddff;background:none;border:0;cursor:pointer}
 `}</style>
      <h3>
        {t("Data centers", u.rooms)}{" "}
        <small style={{ color: "#9ab4d2" }}>
          {" "}
          · {t("Logical layout", u.lab)}
        </small>
      </h3>
      <div className="kv-top">
        <button onClick={() => choose("")}>
          {t("Records", u.summary)} · {assets.length}
        </button>
        <button
          style={{ color: red }}
          aria-pressed={alarmsOnly}
          onClick={() => {
            choose("");
            filter(!alarmsOnly);
          }}
        >
          {t("Active alerts", u.alarm)} ·{" "}
          {assets.some((a) => fresh(a)?.Sources.alerts) ? count : "—"}
        </button>
        <button style={{ color: gold }} onClick={() => onReview("")}>
          {t("Pending review", u.pending)} · {pending.length}
        </button>
        <span style={{ color: "#b4adff" }}>
          ◈ {t("AI analysis", u.analysis)} ·{" "}
          {assets.some((a) => fresh(a)?.Sources.ai) ? ai : "—"}
        </span>
      </div>
      {productionMode&&<ProdJournal state={journal} assets={assets} t={t}/>}
      <div className="kv-top">
        {hasHistory && (
          <button
            aria-pressed={log.opened}
            onClick={() =>
              log.opened ? log.toggle(false) : log.first(issue?.src || id)
            }
          >
            {t("Run history", u.hTitle)}
          </button>
        )}
        <button onClick={() => expand(!wide)}>
          {wide ? t("Exit full view", u.shrink) : t("Expand", u.wide)}
        </button>
        <button aria-pressed={!flat} onClick={() => setFlat(false)}>
          {t("3D rooms", u.view3)}
        </button>
        <button aria-pressed={flat} onClick={() => setFlat(true)}>
          {t("2D map", u.view2)}
        </button>
        <select
          style={{
            background: "#182e49",
            color: "white",
            padding: 8,
            maxWidth: "100%",
          }}
          value={id}
          aria-label={t("Select device", u.choose)}
          onChange={(e) => {
            const k = e.currentTarget.value;
            wait.has(k) ? onReview(k) : choose(k);
          }}
        >
          <option value="">{t("Select device", u.choose)}</option>
          {groups.map((g, i) => (
            <optgroup key={i} label={i ? "DRC" : "PROD"}>
              {g.map((v) => (
                <option key={v.ID} value={v.ID}>
                  {v.Name} · {kvText(v.Kind,t)}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
      {hasHistory && log.opened && (
        <OfficeLog log={log} assets={assets} t={t} />
      )}
      {!flat ? (
        <HallView
          devices={assets.map((v) => ({
            id: v.ID,
            site: v.Site,
            name: v.Name,
            kind: v.Kind,
            kindLabel: kvText(v.Kind,t),
            label: tag(v),
            color: color(v),
            state: legend.find((l) => l[0] === color(v))?.[1] || "—",
            dim: selected
              ? v.ID !== id &&
                peer !== v.ID &&
                !pairs.has([id, v.ID].sort().join("/"))
              : alarmsOnly && color(v) !== red,
          }))}
          links={Array.from(pairs.values())}
          faults={faults}
          openFault={openFault}
          id={id}
          peer={peer}
          select={(k, p) => (wait.has(k) ? onReview(k) : choose(k, p))}
          turkish={t("en", "tr") === "tr"}
        />
      ) : (
        <div
          style={{
            overflowX: "auto",
            background: "#081427",
            borderRadius: 12,
            padding: 6,
          }}
        >
          <svg
            width="100%"
            style={{
              display: "block",
              minWidth: 605,
              maxWidth: 1080,
              margin: "auto",
            }}
            viewBox={`-8 -8 ${W + 16} ${height + 24}`}
            aria-label={t("Data centers", u.rooms)}
          >
            {groups.map((g, i) => (
              <g key={i} transform={`translate(${i ? width[0] + 68 : 0} 0)`}>
                <rect
                  width={width[i]}
                  height={height}
                  fill={i ? "#181f3d" : "#0e263b"}
                  stroke={i ? "#635c9f" : "#285c78"}
                  rx="14"
                />
                <path d={`M12 46H${width[i] - 12}`} stroke="#405979" />
                <text
                  x="18"
                  y="30"
                  fontSize="21"
                  fontWeight="bold"
                  fill={i ? "#b9b1ff" : "#85dfff"}
                >
                  {i ? "DRC" : "PROD"} · {g.length}
                </text>
                <text
                  x={width[i] - 18}
                  y="30"
                  textAnchor="end"
                  fontSize="17"
                  fill={red}
                >
                  ! {g.reduce((n, a) => n + alerts(a).length, 0)}
                </text>
              </g>
            ))}
            {[...pairs].map(([key, [a, b]]) => {
              const p = pos.get(a)!,
                q = pos.get(b)!,
                other = a === id ? b : a;
              const run = () => choose(selected ? id : a, selected ? other : b);
              const d = `M${p.x} ${p.y} Q${(p.x + q.x) / 2 + 16} ${(p.y + q.y) / 2 - 34} ${q.x} ${q.y}`;
              return (
                <g
                  key={key}
                  role="button"
                  tabIndex={0}
                  aria-label={byID.get(a)!.Name + " ↔ " + byID.get(b)!.Name}
                  onClick={run}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") run();
                  }}
                >
                  <title>
                    {byID.get(a)!.Name} ↔ {byID.get(b)!.Name}
                  </title>
                  <path
                    d={d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth="10"
                  />
                  <path
                    className="rim"
                    d={d}
                    fill="none"
                    stroke={peer === other ? "#fff" : "#4acaff"}
                    opacity={
                      selected ? (peer && peer !== other ? 0.28 : 1) : 0.36
                    }
                    strokeWidth={selected ? 2.5 : 1.4}
                  />
                </g>
              );
            })}
            {faults.map((f) => {
              const p = pos.get(f.src)!,
                q = pos.get(f.dst)!;
              const path = `M${p.x} ${p.y} Q${(p.x + q.x) / 2 + (f.node === "A" ? 58 : -58)} ${(p.y + q.y) / 2 - 50} ${q.x} ${q.y}`;
              return (
                <g
                  role="button"
                  tabIndex={0}
                  aria-label={f.label}
                  key={f.key}
                  onClick={() => openFault(f.key)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") openFault(f.key);
                  }}
                >
                  <title>{f.label}</title>
                  <path
                    d={path}
                    fill="none"
                    stroke={red}
                    strokeWidth="5"
                    className="rim"
                  />
                </g>
              );
            })}
            {Array.from(pos, ([key, p]) => {
              const a = byID.get(key)!,
                c = color(a),
                active = id === key || peer === key;
              const dim = selected
                ? !active && !pairs.has([id, key].sort().join("/"))
                : alarmsOnly && c !== red;
              const run = () => (wait.has(key) ? onReview(key) : choose(key));
              return (
                <g
                  key={key}
                  role="button"
                  tabIndex={0}
                  aria-label={a.Name}
                  transform={`translate(${p.x} ${p.y})`}
                  opacity={dim ? 0.34 : 1}
                  onClick={run}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      run();
                    }
                  }}
                >
                  <title>
                    {a.Name} · {legend.find((l) => l[0] === c)?.[1]}
                  </title>
                  <ellipse rx="28" ry="9" cy="15" fill={c} opacity=".16" />
                  <path d="M-21 -15l9 -7h34l-9 7z" fill="#517595" />
                  <path d="M13 -15l9 -7v30l-9 7z" fill="#203654" />
                  <rect
                    className="rim"
                    x="-21"
                    y="-15"
                    width="34"
                    height="30"
                    rx="3"
                    fill="#091627"
                    stroke={active ? "white" : c}
                    strokeWidth={active ? 3 : 1.5}
                  />
                  {[-8, 0, 8].map((y) => (
                    <g key={y}>
                      <rect
                        x="-17"
                        y={y - 2}
                        width="17"
                        height="4"
                        fill="#36516f"
                      />
                      <circle cx="6" cy={y} r="2.4" fill={c} />
                    </g>
                  ))}
                  {(c === red || c === gold) && (
                    <>
                      <circle cx="18" cy="-16" r="10" fill={c} />
                      <text
                        x="18"
                        y="-11"
                        textAnchor="middle"
                        fontWeight="bold"
                        fontSize="15"
                        fill="#071528"
                      >
                        {c === red ? "!" : "?"}
                      </text>
                    </>
                  )}
                  <text
                    textAnchor="middle"
                    y="34"
                    fontSize="16"
                    fontWeight="bold"
                    fill={active ? "white" : c}
                  >
                    {tag(a).slice(0, 7)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}
      {faultKey && (
        <div
          tabIndex={-1}
          ref={panel}
          role="region"
          aria-label={t("Packet loss", u.fault)}
          style={{
            scrollMarginTop: 50,
            marginTop: 10,
            background: "#1d2338",
            borderLeft: "4px solid " + red,
            padding: 15,
            borderRadius: 8,
            overflowWrap: "anywhere",
          }}
        >
          <button style={{ float: "right" }} onClick={() => openFault("")}>
            × {t("Close", u.dismiss)}
          </button>
          {!issue ? (
            <p>{t("Evidence expired or alert no longer active", u.expired)}</p>
          ) : (
            <>
              <strong style={{ color: red }}>
                {t("Packet loss", u.fault)} · {issue.label}
              </strong>
              <p>
                {t("PowerStore receive loss", u.rate)} ·{" "}
                <b>
                  {issue.f.Rate.toLocaleString(t("en-US", "tr-TR"), {
                    maximumSignificantDigits: 4,
                  })}{" "}
                  {t("packets/s", u.per)}
                </b>
                <br />
                {t("Switch error and drop increments · 20 min", u.diff)} ·{" "}
                <b>{issue.f.SwitchDelta ?? "—"}</b>
              </p>
              <b>{t("Loss location", u.cause)}</b>
              <p>
                {t(
                  "The management port dropped packets because no receive buffers were available. The underlying cause is undetermined.",
                  u.why,
                )}{" "}
                {issue.f.SwitchDelta === null
                  ? t("Insufficient switch data.", u.na)
                  : issue.f.SwitchDelta > 0
                    ? t("Compare error increments at both ends.", u.busy)
                    : t(
                        "No switch counter increase. Evidence does not justify replacing optics.",
                        u.quiet,
                      )}
              </p>
              {issue.advice ? (
                <div
                  style={{
                    padding: 10,
                    background: "#11353d",
                    borderRadius: 8,
                  }}
                >
                  <strong>{t("AI recommendation", u.advice)}</strong>
                  <p>
                    {t(
                      "Compare management traffic with PowerStore REST events. Send samples and timestamps to support if persistent.",
                      u.guide,
                    )}
                  </p>
                  <small>
                    {t("AI analysis", u.analysis)} ·{" "}
                    {new Date(issue.advice.Analyzed * 1000).toLocaleString(t("en-GB","tr-TR"))}
                  </small>
                  {byID.has(issue.src) && <OfficeRanking key={issue.key} journal={journal} start={issue.f.Start} asset={byID.get(issue.src)!} advice={issue.advice} t={t} now={now} delta={issue.f.SwitchDelta} history={log.data?.lessons} />}
                  {enabled && (
                    <OfficeCheck
                      history={hasHistory}
                      lessons={log.data?.lessons}
                      site={byID.get(issue.src)?.Site}
                      key={
                        issue.key + issue.advice.Case + issue.advice.Analyzed
                      }
                      lesson={log.data?.lessons.find(
                        (l) =>
                          l.site === byID.get(issue.src)?.Site &&
                          l.action === issue.advice?.Action,
                      )}
                      refresh={log.reload}
                      asset={issue.src}
                      advice={issue.advice}
                      start={issue.f.Start}
                      fault={issue.f}
                      t={t}
                    />
                  )}
                </div>
              ) : (
                <p>{t("No current AI recommendation", u.missingAI)}</p>
              )}
              <small>
                {t("Sample", u.when)} ·{" "}
                {new Date(issue.f.Measured * 1000).toLocaleString(t("en-GB","tr-TR"))} ·{" "}
                {t("Checked", u.verify)} ·{" "}
                {new Date(issue.f.Checked * 1000).toLocaleTimeString(t("en-GB","tr-TR"))}
              </small>
              <div className="kv-top">
                {[issue.src, issue.dst].map((k) => (
                  <button key={k} onClick={() => choose(k)}>
                    {byID.get(k)?.Name} ↗
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      <div className="kv-top">
        <b>
          {t("Port alerts", u.ports)} · {faults.length || "—"}
        </b>
        {!faults.length && (
          <small>
            {t("No confirmed port alerts or insufficient evidence.", u.noLinks)}
          </small>
        )}
        {faults.map((f) => (
          <button
            key={f.key}
            style={{ color: "#ff99aa", borderColor: "#773749", fontSize: 13 }}
            onClick={() => openFault(f.key)}
          >
            {f.label}
          </button>
        ))}
      </div>
      <div className="kv-top">
        {legend.map(([c, l]) => (
          <span key={c} style={{ color: c }}>
            ● {l}
          </span>
        ))}
      </div>
      <small>
        {t(
          "Blue lines indicate traffic. Red lines indicate verified port alarms. Select a red link for evidence.",
          u.hintMap,
        )}
      </small>
      {(selected || alarmsOnly) && (
        <div className="kv-top">
          <button onClick={() => choose("")}>× {t("Clear", u.clear)}</button>
        </div>
      )}
      {focus.map((a) => (
        <article key={a.ID}>
          <h3>
            {a.Name} · {a.Site === "primary" ? "PROD" : "DRC"} · {kvText(a.Kind,t)}
          </h3>
          {!fresh(a) && <p>{t("No current device card", u.emptyCard)}</p>}
          {alerts(a).map((x, i) => {
            const key = [a.ID, x.Name, x.At, i, x.AI?.Action].join("/");
            return (
              <div
                key={key}
                style={{
                  borderLeft: "3px solid " + red,
                  paddingLeft: 12,
                  marginBottom: 12,
                }}
              >
                <b style={{ color: red }}>
                  {kvText(x.Name,t)} · {kvText(x.Severity,t)}
                </b>{" "}
                · {new Date(x.At * 1000).toLocaleString(t("en-GB","tr-TR"))}
                <AdviceNote advice={x.AI} ready={!!a.Card?.Sources.ai} t={t} />
                {x.AI && a.Card?.Sources.ai && now - x.AI.Checked <= 660 && (
                  <div className="kv-top">
                    <button
                      aria-expanded={plan === key}
                      onClick={() => preview(plan === key ? "" : key)}
                    >
                      {t("Preview intervention", u.plan)}
                    </button>
                    <OfficeRanking journal={journal} start={x.At} asset={a} advice={x.AI} t={t} now={now} history={log.data?.lessons} />
                    {enabled && (
                      <OfficeCheck
                        history={hasHistory}
                        lessons={log.data?.lessons}
                        site={a.Site}
                        key={key + x.AI.Case + x.AI.Analyzed}
                        lesson={log.data?.lessons.find(
                          (l) => l.site === a.Site && l.action === x.AI?.Action,
                        )}
                        refresh={log.reload}
                        asset={a.ID}
                        advice={x.AI}
                        start={x.At}
                        t={t}
                      />
                    )}
                    {plan === key && (
                      <div className="kv-reason">
                        {a.Name} · {kvText(x.Name,t)}
                        <p>
                          {t(
                            "Read-only preview. Check identity, approval and rollback first. No command executed.",
                            u.safe,
                          )}
                        </p>
                        <AdviceNote advice={x.AI} ready t={t} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {selected ? (
            <details>
              <summary>{t("Device details", u.details)}</summary>
              <DeviceCard asset={a} assets={assets} t={t} />
            </details>
          ) : (
            <button onClick={() => choose(a.ID)}>
              {t("Device details", u.details)} ↗
            </button>
          )}
        </article>
      ))}
      <h3>
        {t("Observed links", u.connections)} · {pairs.size}
      </h3>
      <small>
        {t(
          "Partial view · max 16 flows per card. Sensors shown separately.",
          u.partial,
        )}
      </small>
      {peer && (
        <div className="kv-top">
          <button onClick={() => choose(id)}>
            {t("All connections", u.allLinks)}
          </button>
        </div>
      )}
      <div style={{ maxHeight: 320, overflowY: "auto" }} key={id + peer}>
        {visible.map(({ src, dst, e, end, mins }, i) => (
          <div className="kv-flow" key={i}>
            <button onClick={() => choose(src)}>{byID.get(src)!.Name}</button>→
            <button onClick={() => choose(dst)}>{byID.get(dst)!.Name}</button>
            <b>
              {e.Proto}/{e.Port}
            </b>{" "}
            · {e.Bytes.toLocaleString(t("en-GB","tr-TR"))} B · {e.Sensor}{" "}
            {e.Observation === "undefined" ? "" : kvText(e.Observation,t)} · {mins}{" "}
            {t("min", u.minute)} · {new Date(end * 1000).toLocaleTimeString(t("en-GB","tr-TR"))}
          </div>
        ))}
        {!visible.length && <p>{t("No current flow records", u.none)}</p>}
      </div>
    </div>
  );
}
function OfficeCheck({
  lesson,
  lessons,
  site,
  history,
  refresh,
  asset,
  advice,
  start,
  fault,
  t,
}: {
  lesson?: OfficeLesson;
  lessons?: OfficeLesson[];
  site?: string;
  history: boolean;
  refresh: () => void;
  asset: string;
  advice: LocalAdvice;
  start: number;
  fault?: { Peer: string; Node: string; Port: number };
  t: Translator;
}) {
  type Result = {
    approval?: string;
    alternate?: {
      kind: string;
      step: string;
      tasks: number;
      triggered: boolean;
      elapsed: number;
      changed: number;
      predicted: number;
      management: number;
    };
    preview?: { changed: number; final: boolean };
    at: number;
    elapsed: number;
    tasks: number;
    changed: number;
    verdict: string;
    devices: number;
    peers: number;
    port_count: number;
    profiles: number[];
    audit: number;
    ports: {
      node: string;
      port: number;
      loss: number;
      delta: number | null;
      rx: number | null;
      crc: number | null;
    }[];
  };
  type Outcome = {
    tasks: number;
    changed: number;
    restored: boolean;
    before: boolean;
    after: boolean;
    final: boolean;
    profile: string;
    injected: boolean;
    elapsed: number;
  };
  const [outcome, setOutcome] = React.useState<Outcome | null>(null);
  const [applying, setApplying] = React.useState(false);
  const [faultMode, inject] = React.useState(false);
  const [spent, consume] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, fail] = React.useState(0);
  const [result, show] = React.useState<Result | null>(null);
  const title = officeText;
  const control = React.useRef<AbortController | null>(null);
  React.useEffect(
    () => () => {
      control.current?.abort();
    },
    [],
  );
  async function run(manual = false) {
    if (control.current) return;
    const controller = new AbortController();
    control.current = controller;
    const timer = setTimeout(() => controller.abort(), 55000);
    fail(0);
    show(null);
    setOutcome(null);
    consume(false);
    inject(false);
    setBusy(true);
    try {
      const res = await fetch(
        base + (manual ? "api/office/alternative" : "api/office/check"),
        {
          method: "POST",
          mode: "same-origin",
          redirect: "error",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            "X-Katvero-Check": "1",
          },
          body: JSON.stringify({
            asset,
            case: advice.Case,
            action: advice.Action,
            start,
            analysis: advice.Analyzed,
            node: fault?.Node || "",
            peer: fault?.Peer || "",
            port: fault?.Port || 0,
          }),
        },
      );
      if (!res.ok) {
        fail(res.status);
        return;
      }
      const data = await res.json();
      if (
        data.changed !== 0 ||
        data.tasks !== 5 ||
        data.action !== advice.Action
      )
        throw Error();
      show(data);
    } catch {
      fail(503);
    } finally {
      clearTimeout(timer);
      setBusy(false);
      control.current = null;
    }
  }
  async function approve() {
    if (!result?.approval || control.current || spent) return;
    const controller = new AbortController();
    control.current = controller;
    const timer = setTimeout(() => controller.abort(), 80000);
    consume(true);
    setApplying(true);
    fail(0);
    try {
      const response = await fetch(base + "api/office/approve", {
        method: "POST",
        mode: "same-origin",
        redirect: "error",
        signal: controller.signal,
        headers: { "Content-Type": "application/json", "X-Katvero-Check": "1" },
        body: JSON.stringify({
          approval: result.approval,
          mode: faultMode ? "fault" : "normal",
        }),
      });
      if (!response.ok) {
        fail(response.status);
        return;
      }
      const data = await response.json();
      if (!data.before || !data.final || (!data.after && !data.restored))
        throw Error();
      setOutcome(data);
    } catch {
      fail(503);
    } finally {
      clearTimeout(timer);
      setApplying(false);
      refresh();
      control.current = null;
    }
  }
  const alternateLesson = result?.alternate && lessons?.find(
    (x) => x.site === site && x.action === advice.Action + "/alt/" + result.alternate?.step,
  );
  const repeated = lesson?.priority === "alternative";
  const alternatives: Record<string, string> = {
    capture: t(
      "Capture a time-aligned traffic and buffer-loss window for this port. Check REST events before hardware maintenance.",
      title.altCapture,
    ),
    physical: t(
      "Compare CRC and drop increments on the two endpoints before considering maintenance.",
      title.altPhysical,
    ),
    preserve: t(
      "Preserve observed RDP or WinRM paths. Validate an independent access path before any policy change.",
      title.altPreserve,
    ),
    inventory: t(
      "No management path is visible in the sample. Verify access from inventory before any policy change.",
      title.altInventory,
    ),
    conflict: t(
      "Reconcile inconsistent profiles before planning a policy change.",
      title.simConflict,
    ),
    incomplete: t(
      "Insufficient evidence. Refresh the measurements.",
      title.simIncomplete,
    ),
  };
  const verdicts: Record<string, string> = {
    array: t(
      "Loss on the array. No CRC or switch counter increase. Compare REST events and traffic history before maintenance.",
      title.simArray,
    ),
    compare: t(
      "Errors are also present on the link. Compare both endpoints before maintenance.",
      title.simCompare,
    ),
    policy: t(
      "All three profiles were off at audit time. Verify GPO, local policy and exceptions before any change.",
      title.simPolicy,
    ),
    conflict: t(
      "The audit conflicts with the alert. Refresh the audit first.",
      title.simConflict,
    ),
    incomplete: t(
      "Insufficient evidence for a conclusion.",
      title.simIncomplete,
    ),
  };
  const locale = t("en-GB", "tr-TR");
  const num = (v: number | null) =>
    v == null ? "—" : v.toLocaleString(locale, { maximumSignificantDigits: 5 });
  return (
    <div style={{ flexBasis: "100%", marginTop: 10, color: "#e6efff" }}>
      {history && !lesson && (
        <p>
          {t("Diagnostic confidence", title.score)} · —{" "}
          {t("No verified history", title.scoreEmpty)}
        </p>
      )}
      {lesson && <LearnedAdvice lesson={lesson} t={t} action={advice.Action} />}
      <button
        type="button"
        style={{
          background: "#71e3cf",
          color: "#092831",
          padding: "9px 16px",
          fontWeight: 600,
          borderRadius: 8,
          cursor: "pointer",
          border: "none",
        }}
        disabled={busy || applying}
        onClick={() => run(!!repeated)}
      >
        {busy
          ? t("Checking…", title.simBusy)
          : repeated
            ? t("Simulate alternative with Ansible", title.altGo)
            : t("Simulate with Ansible", title.simGo)}
      </button>
      {history &&
        !repeated &&
        ["check_array", "check_port", "check_policy", "check_profile"].includes(
          advice.Action,
        ) && (
          <button
            type="button"
            style={{
              margin: 6,
              padding: "8px 12px",
              border: "1px solid #6193b9",
              color: "#c8edff",
              borderRadius: 8,
              background: "#14334b",
              cursor: "pointer",
            }}
            disabled={busy || applying}
            onClick={() => run(true)}
          >
            {t("Compare alternative", title.altCompare)}
          </button>
        )}
      <small style={{ marginLeft: 10 }}>LAB · localhost · --check</small>
      <div aria-live="polite">
        {!!error && (
          <p role="alert">
            {error === 409
              ? t("Evidence changed. Refresh and retry.", title.simExpired)
              : error === 429
                ? t("Another check is running.", title.simActive)
                : t("Check could not be verified.", title.simError)}
          </p>
        )}
        {result && (
          <section
            style={{
              background: "#0b1d31",
              padding: 14,
              borderRadius: 10,
              marginTop: 10,
              border: "1px solid #37607c",
            }}
          >
            <strong style={{ color: "#7ce7dc" }}>
              {t("Check complete", title.simDone)} · {num(result.elapsed)} s ·{" "}
              {new Date(result.at * 1000).toLocaleString(locale)}
            </strong>
            <p>
              {result.tasks} {t("tasks passed", title.simPassed)} ·{" "}
              {result.changed} {t("changes", title.simChanges)}
            </p>
            <b>{t("Impact", title.simImpact)}</b>
            <p>
              {result.devices} {t("devices in scope", title.simDevices)} ·{" "}
              {result.ports.length
                ? result.ports.length +
                  " " +
                  t("management links", title.simLinks)
                : result.peers
                  ? result.peers +
                    " " +
                    t("observed peers", title.simPeers) +
                    " · " +
                    result.port_count +
                    " " +
                    t("protocol/port pairs", title.simPorts)
                  : t("No verified peer data", title.simNoPeers)}
            </p>
            <p>
              {t(
                "No remote commands, policy changes, restarts or email. Live impact not measured.",
                title.simBounds,
              )}
            </p>
            {result.ports.map((p) => (
              <div
                key={p.node}
                style={{ padding: "6px 0", borderTop: "1px solid #33445b" }}
              >
                <b>
                  {p.node} · port{p.port}
                </b>{" "}
                · RX {num(p.rx)} B/s · CRC {num(p.crc)}/s · no-buffer{" "}
                {num(p.loss)}/s · Δ switch {num(p.delta)}
              </div>
            ))}
            {result.profiles.length === 3 && (
              <p>
                {new Date(result.audit * 1000).toLocaleString(locale)} ·{" "}
                {["Domain", "Private", "Public"]
                  .map(
                    (name, i) =>
                      name +
                      " " +
                      (result.profiles[i]
                        ? t("on", title.simOn)
                        : t("off", title.simOff)),
                  )
                  .join(" · ")}
              </p>
            )}
            <b>{t("Finding and next step", title.simNext)}</b>
            <p>{verdicts[result.verdict]}</p>
            {result.alternate && (
              <section
                style={{
                  marginTop: 12,
                  background: "#132e46",
                  padding: 12,
                  borderLeft: "3px solid #6dceff",
                }}
              >
                <strong>
                  {t("Alternative", title.altTitle)} ·{" "}
                  {result.alternate.kind === "isolate_port"
                    ? t("Per-port diagnosis", title.altPort)
                    : t("Management access audit", title.altAccess)}
                </strong>
                <p>
                  {result.alternate.triggered
                    ? t(
                        "Repeated rollback. Original approval disabled.",
                        title.altBlocked,
                      )
                    : t("Manual comparison", title.altManual)}
                </p>
                <p>{alternatives[result.alternate.step]}</p>
                {result.alternate.kind === "audit_dependencies" && (
                  <p>
                    {t("Observed RDP / WinRM peers", title.altPeers)} ·{" "}
                    {result.alternate.management}
                  </p>
                )}
                <small>
                  {result.alternate.tasks} {t("tasks passed", title.simPassed)}{" "}
                  · {num(result.alternate.elapsed)} s ·{" "}
                  {result.alternate.predicted}{" "}
                  {t("predicted profile changes", title.altPredicted)} ·{" "}
                  {result.alternate.changed}{" "}
                  {t("applied changes", title.altChanged)}
                </small>
                <p>
                  {t("Alternative confidence", title.altScore)} ·{" "}
                  {alternateLesson
                    ? alternateLesson.score + "/100 · " +
                      (alternateLesson.samples - alternateLesson.failed) + "/" +
                      alternateLesson.samples + " " + t("successful cases", title.hSuccess)
                    : t("No verified history", title.scoreEmpty)}
                </p>
                {alternateLesson?.priority === "alternative" && (
                  <p role="alert">{t("Repeated rollback. Manual review required.", title.altStop)}</p>
                )}
              </section>
            )}
            {(result.alternate ? alternateLesson?.priority !== "alternative" : !repeated) && result.approval && result.preview?.final && (
              <div
                style={{
                  borderTop: "1px solid #435973",
                  marginTop: 12,
                  paddingTop: 12,
                }}
              >
                <strong>
                  {t("Lab approval", title.approveHeading)} ·{" "}
                  {result.alternate ? t("Alternative diagnostic profile", title.altApply) : ["check_profile", "check_policy"].includes(advice.Action)
                    ? t("Firewall audit", title.labPolicy)
                    : t("Storage port diagnostics", title.labArray)}
                </strong>
                <p>
                  {t(
                    "One profile change in a disposable Docker service. No device access. Single use, valid up to 3 minutes.",
                    title.labScope,
                  )}
                </p>
                {!spent && (
                  <>
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        marginBottom: 10,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={faultMode}
                        onChange={(e) => inject(e.currentTarget.checked)}
                      />
                      {t(
                        "Test automatic rollback with HTTP 503",
                        title.labFault,
                      )}
                    </label>
                    <button
                      type="button"
                      style={{
                        borderRadius: 8,
                        border: 0,
                        padding: "10px 14px",
                        background: faultMode ? "#ffc476" : "#73dfbd",
                        color: "#07182e",
                        cursor: "pointer",
                        fontWeight: 600,
                      }}
                      onClick={approve}
                    >
                      {faultMode
                        ? t("Approve rollback drill", title.labDrill)
                        : t("Approve and apply in lab", title.labApply)}
                    </button>
                  </>
                )}
                {applying && (
                  <p role="status">
                    {t("Checking the lab service…", title.labRunning)}
                  </p>
                )}
                {spent && !applying && !outcome && (
                  <p role="alert">
                    {t(
                      "No verified outcome. Run a new simulation.",
                      title.labUnknown,
                    )}
                  </p>
                )}
                {outcome && (
                  <div
                    style={{
                      padding: 12,
                      marginTop: 8,
                      background: "#102e39",
                      borderRadius: 8,
                    }}
                  >
                    <strong
                      style={{
                        color: outcome.restored ? "#ffc476" : "#80ffda",
                      }}
                    >
                      {outcome.restored
                        ? t("Automatic rollback verified", title.labBack)
                        : t("Applied and verified", title.labOK)}
                    </strong>
                    <p>
                      {t("Before", title.labBefore)} ✓ →{" "}
                      {t("After", title.labAfter)}{" "}
                      {outcome.after
                        ? "✓"
                        : outcome.injected
                          ? "✕ HTTP 503"
                          : "✕"}{" "}
                      → {t("Final check", title.labFinal)} ✓
                    </p>
                    <p>
                      {outcome.restored
                        ? t(
                            "Original configuration and initial health response matched exactly.",
                            title.labExact,
                          )
                        : t(
                            "The diagnostic service returned the expected finding.",
                            title.labExpected,
                          )}
                    </p>
                    <small>
                      {outcome.tasks} {t("tasks passed", title.simPassed)} ·{" "}
                      {outcome.changed} {t("lab writes", title.labWrites)} ·{" "}
                      {num(outcome.elapsed)} s ·{" "}
                      {t("Container removed", title.labGone)}
                    </small>
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
type OfficeLesson = {
  site: string;
  action: string;
  samples: number;
  failed: number;
  score: number;
  streak: number;
  priority: "alternative" | "review" | "prefer" | "limited";
  recent: number;
};
type OfficeRecord = {
  id: number;
  asset: string;
  site: string;
  node: string;
  peer: string;
  port: number;
  action: string;
  version: string;
  actor: string;
  mode: string;
  status: string;
  approved: number;
  started: number | null;
  finished: number | null;
  initial: number | null;
  post: number | null;
  final: number | null;
  injected: number | null;
  elapsed: number | null;
  tasks: number | null;
  writes: number | null;
  devices: number;
  peers: number;
  analysis: number;
  episode: number;
};
type LogPage = {
  items: OfficeRecord[];
  more: boolean;
  lessons: OfficeLesson[];
};
function useOfficeHistory(on: boolean) {
  const [opened, toggle] = React.useState(false);
  const [asset, filter] = React.useState("");
  const [pages, setPages] = React.useState<number[]>([0]);
  const [rev, refresh] = React.useState(0);
  const [data, set] = React.useState<LogPage | null>(null);
  const [error, fail] = React.useState(false);
  const cursor = pages[pages.length - 1];
  function first(k: string) {
    filter(k);
    setPages([0]);
    set(null);
    toggle(true);
    refresh((n) => n + 1);
  }
  function reload() {
    setPages([0]);
    refresh((n) => n + 1);
  }
  React.useEffect(() => {
    if (!on) return;
    const abort = new AbortController();
    let pending = false;
    async function read() {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const r = await fetch(
          base + "api/office/history?asset=" + asset + "&before=" + cursor,
          { mode: "same-origin", signal: abort.signal, cache: "no-store" },
        );
        if (!r.ok) throw Error();
        const v = await r.json();
        if (!abort.signal.aborted) {
          set(v);
          fail(false);
        }
      } catch {
        if (!abort.signal.aborted) {
          fail(true);
          set(null);
        }
      } finally {
        pending = false;
      }
    }
    read();
    const timer = setInterval(read, opened ? 10000 : 30000);
    document.addEventListener("visibilitychange", read);
    return () => {
      abort.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [on, asset, cursor, rev, opened]);
  return { opened, toggle, asset, first, reload, data, error, pages, setPages };
}
function OfficeLog({
  log,
  t,
  assets,
}: {
  log: ReturnType<typeof useOfficeHistory>;
  t: Translator;
  assets: DiscoveredAsset[];
}) {
  const u = officeText;
  const labels: Record<string, string> = {
    applied: t("Applied", u.hApplied),
    rollback: t("Rolled back", u.hRollback),
    approved: t("Approved", u.hApproved),
    running: t("Running", u.hRunning),
    unknown: t("Unverified", u.hUnknown),
  };
  const when = (stamp: number | null) =>
    stamp ? new Date(stamp * 1000).toLocaleString(t("en-GB", "tr-TR")) : "—";
  const flag = (v: number | null) => (v === 1 ? "✓" : v === 0 ? "✕" : "—");
  const names = new Map(assets.map((a) => [a.ID, a.Name]));
  const rows = log.data?.items || [];
  return (
    <section
      style={{
        padding: 14,
        borderRadius: 10,
        border: "1px solid #325573",
        background: "#08182a",
        marginBottom: 12,
      }}
    >
      <div className="kv-top">
        <b>{t("Approval and execution history", u.hTitle)} · SQLite</b>
        <select
          style={{
            background: "#152c45",
            padding: 7,
            color: "white",
            maxWidth: "100%",
          }}
          value={log.asset}
          aria-label={t("History filter", u.hFilter)}
          onChange={(e) => log.first(e.currentTarget.value)}
        >
          <option value="">{t("All devices", u.hAll)}</option>
          {[...assets]
            .sort((a, b) => a.Name.localeCompare(b.Name))
            .map((a) => (
              <option key={a.ID} value={a.ID}>
                {a.Site === "primary" ? "PROD" : "DRC"} · {a.Name}
              </option>
            ))}
        </select>
        <button onClick={log.reload}>{t("Refresh", u.hRefresh)}</button>
        <button onClick={() => log.toggle(false)}>
          × {t("Close", u.dismiss)}
        </button>
      </div>
      <p>
        {t(
          "Lab diagnostic outcomes only. Drills and unknown outcomes are excluded from learning.",
          u.hHint,
        )}
      </p>
      {log.error ? (
        <p role="alert">{t("History unavailable", u.hError)}</p>
      ) : !log.data ? (
        <p>…</p>
      ) : !rows.length ? (
        <p>{t("No history", u.hEmpty)}</p>
      ) : null}
      <div
        style={{ maxHeight: 380, overflowY: "auto" }}
        key={log.asset + log.pages.length}
      >
        {rows.map((r) => (
          <details key={r.id} style={{ marginBottom: 6 }}>
            <summary>
              <span
                style={{
                  color: r.status === "applied" ? "#6de5c2" : "#ffcb7c",
                }}
              >
                #{r.id} · {labels[r.status]}{" "}
                {r.mode === "fault" ? " · " + t("Drill", u.hDrill) : ""}
              </span>{" "}
              · {r.site === "primary" ? "PROD" : "DRC"} ·{" "}
              {names.get(r.asset) || "—"}{" "}
              {r.node &&
                " · " +
                  r.node +
                  " ↔ " +
                  (names.get(r.peer) || "—") +
                  " / " +
                  r.port}{" "}
              · {when(r.approved)}
            </summary>
            <div style={{ padding: 12, lineHeight: 1.8 }}>
              {r.actor} · {r.action} · {r.version}
              <br />
              {t("AI analysis", u.analysis)} · {when(r.analysis)}
              <br />
              {t("Approved", u.hApproved)} · {when(r.approved)} →{" "}
              {t("Started", u.hStart)} · {when(r.started)} → {labels[r.status]}{" "}
              · {when(r.finished)}
              <br />
              {t("Before", u.labBefore)} {flag(r.initial)} →{" "}
              {t("After", u.labAfter)} {flag(r.post)}{" "}
              {r.injected ? "HTTP 503" : ""} → {t("Final check", u.labFinal)}{" "}
              {flag(r.final)}
              <br />
              {r.devices} {t("devices in scope", u.simDevices)} · {r.peers}{" "}
              {t("observed peers", u.simPeers)} · {r.tasks ?? "—"}{" "}
              {t("tasks", u.hTasks)} · {r.writes ?? "—"}{" "}
              {t("lab writes", u.labWrites)} · {r.elapsed ?? "—"} s
            </div>
          </details>
        ))}
      </div>
      <div className="kv-top">
        {log.pages.length > 1 && (
          <button onClick={() => log.setPages((p) => p.slice(0, -1))}>
            ← {t("Newer", u.hNew)}
          </button>
        )}
        {log.data?.more && (
          <button
            onClick={() =>
              log.setPages((p) => [...p, rows[rows.length - 1].id])
            }
          >
            {t("Older", u.hOld)} →
          </button>
        )}
      </div>
    </section>
  );
}
function LearnedAdvice({
  lesson,
  t,
  action,
}: {
  lesson: OfficeLesson;
  t: Translator;
  action: string;
}) {
  const u = officeText;
  const storage = action === "check_array" || action === "check_port";
  const advice =
    lesson.priority === "alternative"
      ? storage
        ? t(
            "Repeated rollbacks. Check one port and its receive path first.",
            u.altStorage,
          )
        : t(
            "Repeated rollbacks. Check management dependencies before reusing the policy profile.",
            u.altWindows,
          )
      : lesson.priority === "review"
        ? storage
          ? t(
              "Review the failed collector and switch mapping first.",
              u.hReviewArray,
            )
          : t(
              "First check the audit source and policy exceptions.",
              u.hReviewPolicy,
            )
        : lesson.priority === "prefer"
          ? storage
            ? t("Prioritize comparing port counters.", u.hPreferArray)
            : t("Prioritize the three-profile audit.", u.hPreferPolicy)
          : t(
              "Limited history. Keep the original diagnostic plan.",
              u.hLimited,
            );
  return (
    <div
      style={{
        borderLeft: "3px solid " + (lesson.failed ? "#ffbf59" : "#77c9ff"),
        padding: "6px 12px",
        margin: "8px 0",
        background: "#123048",
      }}
    >
      <div
        style={{
          display: "flex",
          gap: 12,
          alignItems: "center",
          flexWrap: "wrap",
          marginBottom: 6,
        }}
      >
        <strong>
          {t("Diagnostic confidence", u.score)} · {lesson.score}/100
        </strong>
        <meter
          min={0}
          max={100}
          value={lesson.score}
          aria-label={t("Diagnostic confidence", u.score)}
          style={{ width: 125 }}
        />
        {lesson.streak > 0 && (
          <span style={{ color: "#ffbc81" }}>
            {lesson.streak} {t("consecutive rollbacks", u.streak)}
          </span>
        )}
      </div>
      <b>
        {t("Lab learning", u.hLearning)} · {lesson.samples - lesson.failed}/
        {lesson.samples} {t("successful cases", u.hSuccess)}
      </b>
      <p style={{ margin: "4px 0" }}>{advice}</p>
      <details>
        <summary>{t("How is this calculated?", u.scoreWhy)}</summary>
        <p>
          {t(
            "100 × (successful cases + 1) / (cases + 2). One case per device and alert start. Drills and unknown outcomes excluded. Two consecutive rollbacks block repeat approval.",
            u.scoreHow,
          )}
        </p>
      </details>
      <small>
        {t(
          "Same site, action and version · 90 days · diagnostic profile only",
          u.hScope,
        )}
      </small>
    </div>
  );
}

type KDevice={ID:string;Name:string;Site:string;Selected:boolean;Network?:string;Up:boolean};
type KSetup={vaultState?:boolean;services:Record<string,any>;policies:Record<string,boolean>;missing:string[];customer?:{id:string;name:string;networks:string[]};cas:string[];readers:string[];cfg:Record<string,any>;revision:number;stored:string[];linked:string[];mail:boolean;queue:Record<string,number>;signals:Record<string,any>;completed:boolean;external:boolean;undo:boolean;history:{device?:string;profile?:string;result?:string;name:string;at:number;actor:string;action:string}[]};
function PortableWizard({t,manage,go,discovery,section,setName}:{section?:string;setName?:(v:string)=>void;t:Translator;discovery:boolean;manage:boolean;go:(s:string)=>void}){
 const [eventName,eventPick]=React.useState("");
 const [localFile,chooseFile]=React.useState<File|null>(null);
 const [chosen,selectService]=React.useState("");
 const [view,set]=React.useState<KSetup>(),[rows,devices]=React.useState<KDevice[]>([]),[ids,pick]=React.useState<string[]>([]);
 const [step,move]=React.useState(manage?1:0),[edit,open]=React.useState(""),[draft,form]=React.useState<Record<string,any>>({});
 const [secret,pass]=React.useState(""),[token,vault]=React.useState(""),[tokens,keys]=React.useState<Record<string,string>>({}),[linked,link]=React.useState(false);
 const [ca,cert]=React.useState(""),[resetCA,reset]=React.useState(false),[people,allow]=React.useState("");
 const [busy,lock]=React.useState(false),[msg,note]=React.useState(""),[err,error]=React.useState(false),[confirm,ask]=React.useState("");
 const url=base+"api/office/",names:Record<string,string>={intake:t("Event receiver TLS","Olay alıcısı TLS"),discovery:t("Service catalog","Servis kataloğu"),targets:t("Monitoring target file","İzleme hedefleri dosyası"),heading:t("Customer heading","Müşteri başlığı"),customer:t("Workspace","Müşteri"),sources:t("Data sources","Veri kaynakları"),smtp:"SMTP",akvorado:"Akvorado",ad:"Active Directory",vault:"Vault",all:t("All settings","Tüm ayarlar")};
 const actions:Record<string,string>={importCatalog:t("Stored in Vault","Vault’a kaydedildi"),discover:t("Catalog synchronized","Katalog eşitlendi"),enroll:t("Verification completed","Doğrulama tamamlandı"),withdraw:t("Service removed","Servis çıkarıldı"),automatic:t("Automatic repair enabled","Otomatik onarım açıldı"),manual:t("Approval required","Onay gerekli"),repair:t("File restored","Dosya yeniden oluşturuldu"),customer:t("Workspace saved","Müşteri kaydedildi"),save:t("Saved","Kaydedildi"),undo:t("Restored","Geri alındı"),finish:t("Setup completed","Kurulum tamamlandı"),send:t("Delivery enabled","Gönderim açıldı"),pause:t("Delivery paused","Gönderim durduruldu")};
 const blanks:Record<string,any>={smtp:{host:"",port:587,user:"",sender:"",recipient:"",window:60},akvorado:{url:"",user:"",table:"akvorado.flows",minutes:5,aliases:{}},ad:{host:"",port:636,bind_dn:"",base_dn:"",groups:{}},vault:{url:"",mount:"kv",path:"",fields:{}}};
 const summaries:Record<string,string>={smtp:t("Group alerts and deliver recommendations","Alarmları birleştir ve önerileri ilet"),akvorado:t("ClickHouse traffic and device links","ClickHouse trafiği ve cihaz bağlantıları"),ad:t("LDAPS sign-in and organization roles","LDAPS ile giriş ve organizasyon rolleri"),vault:t("Read service credentials from KV v2","Servis kimliklerini KV v2 üzerinden al")};
 const glyph:Record<string,string>={smtp:"M2 5h20v14H2z M2 6l10 8L22 6",akvorado:"M3 7h17l-4-4m5 14H4l4 4M2 7v0m20 10v0",ad:"M4 20v-2a6 6 0 0112 0v2M10 3a4 4 0 110 8 4 4 0 010-8M17 4a4 4 0 010 7M18 13q4 1 4 7",vault:"M4 10h16v11H4zM7 10V7a5 5 0 0110 0v3M12 14v3",sources:"M4 5q8-6 16 0v14q-8 6-16 0zM4 5q8 6 16 0M4 12q8 6 16 0"};
 const tests:Record<string,string>={smtp:t("STARTTLS checked. No email sent.","STARTTLS doğrulandı. E-posta gönderilmedi."),ad:t("LDAPS service bind verified.","LDAPS servis hesabı doğrulandı."),vault:t("Vault fields read. No values displayed.","Vault alanları okundu. Gizli değerler gösterilmez."),akvorado:t("ClickHouse query succeeded.","ClickHouse sorgusu başarılı."),sources:t("Source checks passed.","Kaynak kontrolleri başarılı.")};
 const fail:Record<string,string>={scope:t("Withdraw registered services before changing scope.","Kapsam değişikliğinden önce kayıtlı servisleri çıkarın."),discovery:t("Check the catalog and permissions. Retry after one minute.","Kataloğu ve yetkileri kontrol edin. Bir dakika sonra tekrar deneyin."),cert:t("Choose a public CA certificate in PEM format.","PEM biçiminde yalnız açık CA sertifikası seçin."),connection:t("Connection failed. Check address, CA and credentials.","Bağlantı kurulamadı. Adresi, sertifika zincirini ve kimlik bilgilerini kontrol edin."),secret:t("Enter a new password for this endpoint.","Bu bağlantı için yeni parola girin."),token:t("Provide a temporary Vault token.","Geçici Vault tokenı girin."),vault:t("Configure this key in Vault first.","Önce Vault içinde ilgili alanı tanımlayın."),stale:t("Settings changed. Refresh first.","Ayarlar değişmiş. Önce yenileyin."),address:t("Address not allowed.","Bu adrese bağlantıya izin verilmiyor."),external:t("LDAP is managed by the external Grafana owner.","LDAP ayarları harici Grafana yöneticisine ait."),denied:t("An authorized Grafana Admin is required.","Yetkili bir Grafana yöneticisi gerekli."),invalid:t("Check required fields and formats.","Zorunlu alanları ve biçimleri kontrol edin.")};
 async function api(path:string,body?:any){
  const r=await fetch(url+path,{method:body?"POST":"GET",credentials:"same-origin",mode:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json","X-Katvero-Setup":"1"},body:body?JSON.stringify(body):undefined});
  const j=await r.json().catch(()=>({}));if(!r.ok)throw Error(r.status===403?"denied":j.error||"connection");return j;
 }
 function clear(){cert("");reset(false);pass("");vault("");keys({});ask("");note("");error(false)}
 function begin(k:string){clear();allow((view?.readers||[]).join(", "));open(k);form(k?(view?.cfg[k]||blanks[k]||{}):{networks:view?.customer?.networks.join(", ")||""});link(!!view?.linked.includes(k))}
 function trouble(e:any){error(true);note(fail[e.message]||fail.connection)}
 async function refresh(){lock(true);clear();try{const v=await api("setup");set(v);if(!v.customer)move(0);else if(manage)move(1);form({networks:v.customer?.networks.join(", ")||""})}catch(e){trouble(e)}finally{lock(false)}}
 React.useEffect(()=>{void refresh()},[]);
 async function inventory(){
  lock(true);clear();
  try{const a:KDevice[]=(await api("connections")).Candidates||[];devices(a);pick(a.filter(x=>x.Selected).map(x=>x.ID));move(2)}
  catch(e){trouble(e)}finally{lock(false)}
 }
 async function act(action:string){
  if(!view)return;lock(true);note("");error(false);
  try{
   if(action==="finish")await api("connections",ids);
   const val={...draft};
   if(action==="importCatalog"){
     if(!localFile||localFile.size>48000)throw Error("discovery");
     val.catalog=JSON.parse(await localFile.text());
   }
   if(action==="customer"){
     val.name=view.customer?.name||draft.name;
     val.networks=(draft.networks||"").split(",").map((x:string)=>x.trim()).filter(Boolean)
   }
   if(edit==="smtp"&&!val.user)delete val.user;
   if(edit==="ad"||edit==="vault"){
    const key=edit==="ad"?"groups":"fields";
    val[key]=Object.fromEntries(Object.entries(val[key]||{}).filter(([,x])=>!!x));
   }
   if(edit==="akvorado"&&val.pairs){if(val.pairs.some((a:string[])=>!a[0]||!a[1])||new Set(val.pairs.map((a:string[])=>a[0])).size!==val.pairs.length)throw Error("invalid");val.aliases=Object.fromEntries(val.pairs.filter((a:string[])=>a[0]&&a[1]));delete val.pairs}
   const result=await api("setup",{action:action==="remove"?"save":action,name:["repair","manual","automatic"].includes(action)?eventName:edit||"smtp",id:chosen,revision:view.revision,value:action==="remove"?null:val,secret,token,tokens,useVault:linked,ca,resetCA,readers:people.split(",").map(x=>x.trim()).filter(Boolean)});
   set(result);ask("");chooseFile(null);
   if(action==="test"){note(tests[edit]);return}
   clear();open("");form({});
   if(action==="save")form({networks:result.customer?.networks.join(", ")||""});
   if(action==="customer"){setName?.(result.customer.name);form({networks:result.customer.networks.join(", ")});if(manage)move(1)}
   if(action==="finish")move(4);
   note((actions[action]||t("Connection removed","Bağlantı kaldırıldı"))+(edit==="ad"?t(" · Grafana reloads in a few seconds."," · Grafana birkaç saniye içinde yeniden açılır."):""));
  }catch(e){trouble(e)}finally{lock(false)}
 }
 function field(key:string,label:string,ph="",numeric=false){
   return <label key={key}>{label}<input autoComplete="off" type={numeric?"number":"text"} placeholder={ph} value={draft[key]??""} onChange={e=>form({...draft,[key]:numeric?Number(e.target.value):e.target.value})}/></label>
 }
 const icon=(k:string)=><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={glyph[k]}/></svg>;
 const btn=(s:string,f:()=>void,primary=false,off=false)=><button type="button" className={primary?"kp":""} disabled={busy||off} onClick={f}>{s}</button>;
 const back=t("Back","Geri"),next=t("Continue","Devam"),cancel=t("Cancel","Vazgeç");
 const group=t("Groups","Gruplar"),host=t("Server","Sunucu"),login=t("Username","Kullanıcı adı");
 const steps=[names.customer,t("Integrations","Entegrasyonlar"),t("Inventory","Envanter"),t("Review","İnceleme")];
 const serviceState:Record<string,string>={pending:t("Pending","Bekliyor"),up:t("Monitored","İzleniyor"),down:t("Unavailable","Erişilemiyor"),waiting:t("Waiting for data","Ölçüm bekleniyor"),applying:t("Applying with Ansible","Ansible uyguluyor"),mismatch:t("Wrong service","Servis türü uyuşmuyor"),denied:t("Access denied","Erişim reddedildi"),tls:t("TLS error","TLS hatası"),oversize:t("Response too large","Yanıt çok büyük"),unavailable:t("Unavailable","Bağlantı kurulamadı"),removed:t("Removed","Çıkarıldı"),verified:t("Verified","Doğrulandı")};
 const current=view?.cfg||{},sig=view?.signals||{};
 const details=(k:string)=>k==="smtp"?t("Pending","Bekleyen")+"  "+(view?.queue.pending||0)+"   ·   "+t("Accepted","Kabul edilen")+"  "+(view?.queue.accepted||0)+"   ·   "+t("Uncertain","Belirsiz")+"  "+(view?.queue.unknown||0):k==="akvorado"?(sig.Edges||0)+t(" directional records"," yönlü kart kaydı"):k==="ad"?Object.keys(current.ad?.groups||{}).join(" · "):"KV v2  ·  "+Object.keys(current.vault?.fields||{}).length+t(" fields"," alan");
 const status=(k:string)=>!current[k]?t("Off","Kapalı"):k==="smtp"?view?.mail?t("Sending enabled","Gönderim açık"):t("Paused","Beklemede"):k==="akvorado"?sig.Akvorado?t("Connected","Bağlı"):t("No connection","Bağlantı yok"):t("Configured","Yapılandırıldı");
 const passwords=(k:string)=>view?.stored.includes(k)?t("Saved · leave blank to keep","Kayıtlı · korumak için boş bırakın"):t("Not stored","Kayıtlı değil");
 const pairs:string[][]=draft.pairs||Object.entries(draft.aliases||{});
 const targetRows:any[]=draft.targets||[];
 const links=Object.keys(blanks).filter(k=>section==="credentials"?k==="vault":section==="integrations"?k!=="vault":true);
 const confirmText:Record<string,string>={importCatalog:t("Replace the approved service catalog in local Vault? Removed or changed services stop being monitored.","Yerel Vault servis kataloğu değiştirilsin mi? Kaldırılan veya değişen servislerin izlemesi durur."),discover:t("Sync this customer's approved Vault catalog? Removed or changed profiles lose monitoring.","Müşterinin onaylı Vault kataloğu eşitlensin mi? Kaldırılan veya değişen profillerin izlemesi durur."),enroll:t("Verify the approved exporter and enable monitoring on success?","Onaylı metrik servisi doğrulanıp başarılıysa izleme açılsın mı?"),withdraw:t("Remove this service from monitoring?","Bu servis izlemeden çıkarılsın mı?"),repair:names[eventName]+t(" · Restore the missing file from saved settings?"," · Eksik dosya kayıtlı ayarlardan oluşturulsun mu?"),automatic:names[eventName]+t(" · Automatically restore whenever missing?"," · Dosya eksildiğinde otomatik olarak oluşturulsun mu?"),manual:names[eventName]+t(" · Require approval?"," · Yönetici onayı zorunlu olsun mu?"),send:t("Send queued active alerts to the saved recipient?","Kuyruktaki aktif alarmlar kayıtlı alıcıya gönderilsin mi?"),undo:t("Restore the previous settings? Delivery will pause. LDAP changes restart Grafana.","Önceki ayarlara dönülsün mü? Gönderim durur. LDAP değiştiyse Grafana yeniden açılır."),remove:t("Remove this connection?","Bu bağlantı kaldırılsın mı?"),save:t("Apply the LDAP role changes and restart this Grafana?","LDAP rollerini uygulayıp bu Grafana örneğini yeniden başlatmak istiyor musunuz?")};
 return <section className="kvsetup"><style>{`
 .kvsetup{container-type:inline-size;border:0!important;margin-top:0!important;--mint:#5ee3c3;--line:#334359;color:#e5edf7;font-size:14px;max-width:1150px;margin:0 auto;padding:8px 0 28px}
 .kvsetup .kzrow,.kvsetup .kzfoot{display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:space-between}
 .kvsetup .kzgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin:14px 0}
 .kvsetup .kzcard{background:#132133;border:1px solid var(--line);border-radius:14px;padding:16px;min-width:0;display:flex;flex-direction:column;gap:12px}
 .kvsetup .kzhead{font-size:17px;font-weight:650;display:flex;align-items:center;gap:10px}
 .kvsetup .kzhead svg{color:var(--mint)}.kvsetup .kzmuted,.kvsetup small{font-size:13px;color:#afc0d3;line-height:1.6}
 .kvsetup .kzfoot{padding-top:14px;margin-top:auto;border-top:1px solid var(--line)}
 .kvsetup .kzpill{font-size:12px;font-weight:600;padding:5px 10px;background:#27374b;color:#c6d4e4;border-radius:20px}
 .kvsetup .on{color:var(--mint);background:#123b3c}.kvsetup .warn{color:#ffd28a;background:#433221}
 .kvsetup button{background:#1d3046;border:1px solid #41546c;box-shadow:none;color:#e7f1ff;border-radius:8px;font:inherit;font-weight:550;padding:8px 12px;cursor:pointer;line-height:1.35}
 .kvsetup button.kp{background:var(--mint);color:#092924;border-color:var(--mint)}.kvsetup button:hover{border-color:var(--mint);filter:brightness(1.12)}
 .kvsetup button:disabled{opacity:.55;cursor:default}.kvsetup label{display:flex;flex-direction:column;gap:6px;font-size:13px;color:#cadaec;font-weight:500}
 .kvsetup input:not([type=checkbox]),.kvsetup select{display:block;width:100%;min-width:0;padding:10px 12px;background:#0b1726;border:1px solid #3e526a;border-radius:7px;color:#eef5ff;font:inherit;height:41px}
 .kvsetup label.kztick{flex-direction:row;align-items:center;cursor:pointer;padding:8px 0;font-size:14px}.kvsetup input[type=checkbox]{accent-color:#55dbbd;width:17px;height:17px}
 .kvsetup .kzsteps{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:0 0 20px}.kvsetup .kzsteps div{padding:10px 2px;border-bottom:3px solid #32445c;font-weight:600;color:#9bacc3}
 .kvsetup .kzsteps .kzactive{color:var(--mint);border-color:var(--mint)}.kvsetup .kzinfo{padding:14px 16px;margin:12px 0;border-radius:9px;overflow-wrap:anywhere}
 .kvsetup details summary{cursor:pointer;padding:12px 0;color:#b4d7ee}.kvsetup .kzfields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,215px),1fr));gap:12px}
 .kvsetup .kzpair{display:grid;grid-template-columns:1fr 1fr auto;align-items:end;gap:10px;margin:8px 0}
 .kvsetup .kzcard strong{color:#e4ecfa}.kvsetup .kzmini{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
 .kvsetup .kzrow{margin:0;padding:0;min-height:0;border:0}.kvsetup .kzcard{margin:0;overflow-wrap:anywhere}.kvsetup .kzactive{background:transparent!important}.kvsetup .kzhead{line-height:1.35}.kvsetup .kzfoot{min-height:0}.kvsetup .kzgrid>.kzcard{gap:10px}.kvsetup .kzgrid>.kzcard>.kzrow>.kzhead{gap:7px}
 @container(max-width:630px){.kvsetup .kzgrid{grid-template-columns:1fr}} @container(max-width:520px){.kvsetup .kzsteps{grid-template-columns:repeat(2,1fr)}.kvsetup .kzpair{grid-template-columns:1fr}}
 `}</style>
 {!manage&&step<4&&<div className="kzsteps">{steps.map((v,j)=><div className={j<=step?"kzactive":""} key={v}>0{j+1}　{v}</div>)}</div>}
 {!view&&!msg&&<p>{t("Loading…","Yükleniyor…")}</p>}
 {view&&edit&&<div className="kzcard">
 <div className="kzrow"><div className="kzhead">{icon(edit)}{names[edit]}</div><span className="kzpill">{current[edit]?t("Edit","Düzenle"):t("New connection","Yeni bağlantı")}</span></div>
 {edit==="sources"&&<>
 <strong>{current.sources.workspace}</strong>
 <small>{t("Keep bundled services or specify external HTTPS addresses. Metrics and Loki must be provided together.","Paket servislerini kullanmak için adresleri boş bırakın. Harici metrik ve Loki adreslerini birlikte girin.")}</small>
 <div className="kzfields">{["metrics","logs","alerts","model"].map((k,j)=><div key={k}>{field(k,["VictoriaMetrics","Loki",t("Grafana alerts","Grafana alarmları"),"llama.cpp"][j],"https://…")}
 {!!draft[k]&&<label>Bearer token<input type="password" autoComplete="new-password" placeholder={passwords(k)} value={tokens[k]||""} onChange={e=>keys({...tokens,[k]:e.target.value})}/></label>}</div>)}</div>
 {field("selector",t("Loki selector","Loki seçicisi"))}
 {!draft.metrics&&!view.vaultState&&<><strong>{t("Additional Prometheus targets","Ek Prometheus hedefleri")}</strong>
 {targetRows.map((item,j)=><div key={j} className="kzpair"><label>{t("Address and port","Adres ve port")}<input value={item.address} placeholder="exporter:9100" onChange={e=>form({...draft,targets:targetRows.map((x,n)=>n===j?{...x,address:e.target.value}:x)})}/></label>
 <label>{t("Site","Lokasyon")}<select value={item.site} onChange={e=>form({...draft,targets:targetRows.map((x,n)=>n===j?{...x,site:e.target.value}:x)})}><option value="primary">PROD</option><option value="drc">DRC</option></select></label>
 {btn(t("Remove","Kaldır"),()=>form({...draft,targets:targetRows.filter((_,n)=>n!==j)}))}</div>)}
 <div>{btn(t("Add target","+ Hedef ekle"),()=>form({...draft,targets:[...targetRows,{address:"",site:"primary"}]}))}</div></>}</>}
 {edit==="smtp"&&<><small>{t("STARTTLS is required. Tests never send mail.","STARTTLS zorunludur. Bağlantı testi posta göndermez.")}</small><div className="kzfields">{field("host",host)}{field("port","Port","",true)}{field("user",login)}{field("sender",t("Sender","Gönderen"))}{field("recipient",t("Recipient","Alıcı"))}{field("window",t("Grouping window (seconds)","Birleştirme süresi (sn)"),"",true)}</div></>}
 {edit==="akvorado"&&<><div className="kzfields">{field("url","ClickHouse HTTPS")}{field("user",login)}{field("table",t("Database.table","Veritabanı.tablo"))}{field("minutes",t("Window (minutes)","Zaman aralığı (dk)"),"",true)}</div>
 <strong>{t("IP mappings","IP eşleştirmeleri")}</strong>
 {pairs.map((pair,j)=><div className="kzpair" key={j}>{pair.map((v,i)=><label key={i}>{i?t("Device or instance","Cihaz veya hedef"):"IP"}<input value={v} onChange={e=>form({...draft,pairs:pairs.map((x,n)=>j===n?x.map((b,m)=>m===i?e.target.value:b):x)})}/></label>)}{btn(t("Remove","Kaldır"),()=>form({...draft,pairs:pairs.filter((_,n)=>n!==j)}))}</div>)}
 <div>{btn(t("Add mapping","+ Eşleştirme ekle"),()=>form({...draft,pairs:[...pairs,["",""]]}))}</div></>}
 {edit==="ad"&&<><small>{t("LDAPS service bind only. Keep local administrator access.","Yalnız LDAPS servis hesabı sınanır. Yerel yönetici erişimini koruyun.")}</small><div className="kzfields">{field("host",host)}{field("port","Port","",true)}{field("bind_dn",t("Bind DN","Servis hesabı DN"))}{field("base_dn",t("Search base DN","Arama kökü DN"))}</div></>}
 {edit==="vault"&&<><small>{t("KV v2 · The token is used for this request only.","KV v2 · Token yalnız bu istek için kullanılır. Kayıtlı bağlantılarda Vault seçildiğinde ilgili alan okunur.")}</small><div className="kzfields">{field("url","Vault HTTPS")}{field("mount",t("Mount","KV motoru"))}{field("path",t("Secret path","Kayıt yolu"))}</div></>}
 {["ad","vault"].includes(edit)&&<><strong>{edit==="ad"?group:t("Field mappings","Alan eşleştirmeleri")}</strong><div className="kzfields">{(edit==="ad"?["Admin","Editor","Viewer"]:["smtp","ad","akvorado",...(view.vaultState?["discovery","intake"]:[])]).map(k=>{const f=edit==="ad"?"groups":"fields";return <label key={k}>{names[k]||k}<input value={draft[f]?.[k]||""} onChange={e=>form({...draft,[f]:{...draft[f],[k]:e.target.value}})}/></label>})}</div></>}
 {(["ad","akvorado"].includes(edit)||(edit==="smtp"&&draft.user))&&<>
 <label className="kztick"><input type="checkbox" checked={linked} disabled={!current.vault?.fields?.[edit]&&!linked} onChange={e=>{pass("");vault("");link(e.target.checked)}}/>{t("Use Vault","Vault kullan")}</label>
 {!linked&&<label>{t("Password","Parola")}<input type="password" autoComplete="new-password" value={secret} placeholder={passwords(edit)} onChange={e=>pass(e.target.value)}/></label>}</>}
 {(edit==="vault"||linked)&&<label>{t("Temporary Vault token","Geçici Vault tokenı")}<input type="password" autoComplete="new-password" placeholder={edit==="vault"?t("Required","Zorunlu"):t("Enter to refresh password","Parolayı yenilemek için girin")} value={token} onChange={e=>vault(e.target.value)}/></label>}
 {edit==="ad"&&<label>{t("Additional Katvero users (comma separated)","Ek Katvero kullanıcıları (virgülle ayırın)")}<input value={people} onChange={e=>allow(e.target.value)}/></label>}
 <details><summary>{t("TLS trust · optional","TLS güveni · isteğe bağlı")} {view.cas.includes(edit)?"✓":""}</summary>
 <small>{t("Public PEM certificate only. Never upload a private key.","Yalnız açık PEM sertifikası seçin. Özel anahtar yüklemeyin.")}</small>
 <input aria-label="CA PEM" type="file" accept=".pem,.crt" onChange={async e=>{const f=e.target.files?.[0];cert("");if(!f)return;const b=f.size<32768?await f.text():"";if(!b.includes("BEGIN CERTIFICATE")||b.includes("PRIVATE KEY")){trouble(Error("cert"));return}reset(false);cert(b)}}/>
 {view.cas.includes(edit)&&<label className="tick"><input type="checkbox" checked={resetCA} onChange={e=>{cert("");reset(e.target.checked)}}/>{t("Remove custom CA","Özel CA kaydını kaldır")}</label>}</details>
 <div className="kzfoot"><div className="kzmini">{btn(cancel,()=>begin(""))}{current[edit]&&edit!=="sources"&&btn(t("Disconnect","Bağlantıyı kaldır"),()=>ask("remove"))}</div><div className="kzmini">{btn(t("Test connection","Bağlantıyı test et"),()=>act("test"))}{btn(t("Verify and save","Doğrula ve kaydet"),()=>edit==="ad"||edit==="vault"&&view.linked.includes("ad")?ask("save"):act("save"),true)}</div></div></div>}
 {view&&!edit&&step===0&&<div className="kzcard">
 <div className="kzrow"><div className="kzhead">{icon("sources")}{view.customer?.name||t("Create your workspace","İlk müşterinizi oluşturun")}</div>
 {view.customer&&<span className="kzpill on">{view.customer.id.slice(0,10)}</span>}</div>
 <small>{t("One workspace per installation. Subnets group observed targets without scanning or signing in.","Her kurulum tek müşteriye ayrılır. Alt ağlar gözlenen hedefleri sınıflandırır. Tarama ve oturum açma yapılmaz.")}</small>
 <div className="kzfields">{!view.customer&&field("name",t("Workspace name","Müşteri adı"))}
 {field("networks",t("Private subnets · optional","Özel alt ağlar · isteğe bağlı"),"10.240.101.0/24, 10.240.102.0/24")}</div>
 <div className="kzmini">{btn(view.customer?t("Save subnets","Alt ağları kaydet"):t("Create workspace","Müşteri oluştur"),()=>act("customer"),!view.customer,!view.customer&&!draft.name?.trim())}</div>
 </div>}
 {view?.customer&&!edit&&step===0&&<div className="kzcard">
 <div className="kzrow"><div className="kzhead">{icon("sources")}{current.sources.workspace}</div>{btn(t("Configure sources","Kaynakları düzenle"),()=>begin("sources"))}</div>
 <small>{t("Check your workspace and data sources before selecting devices.","Cihazları seçmeden önce çalışma alanını ve kaynakları kontrol edin.")}</small>
 <div className="kzgrid">{["Metrics","Logs","Alerts","Model"].map((k,n)=><div key={k} className="kzcard"><div className="kzrow"><strong>{[t("Metrics","Metrikler"),t("Logs","Günlükler"),t("Alerts","Alarmlar"),t("Local AI","Yerel AI")][n]}</strong><span className={sig[k]?"kzpill on":"kzpill warn"}>{sig[k]?t("Connected","Bağlı"):t("Unavailable","Veri yok")}</span></div><small>{["VictoriaMetrics","Loki",current.sources.alerts?"Grafana":"Prometheus · ALERTS","llama.cpp"][n]}</small></div>)}</div>
 <div className="kzfoot">{btn(t("Refresh","Yenile"),refresh)}{btn(next,()=>{clear();move(1)},true)}</div></div>}
 {view&&!edit&&step===1&&<>
 {discovery&&<div className="kzfoot"><strong>{view.customer?.name}</strong>{btn(t("Refresh","Yenile"),refresh)}</div>}
 {!discovery&&section!=="policies"&&section!=="history"&&<>
 <div className="kzrow"><div><div className="kzhead">{current.sources.workspace}</div><small>{t("Optional connections · Device actions are off","İsteğe bağlı bağlantılar · Cihazlara müdahale kapalı")}</small></div><div className="kzmini">{btn(t("Refresh","Yenile"),refresh)}{view.undo&&btn(t("Undo last change","Son değişikliği geri al"),()=>ask("undo"))}</div></div>
 <div className="kzgrid">{links.map(k=><div className="kzcard" key={k}>
 <div className="kzrow"><div className="kzhead">{icon(k)}{names[k]}</div><span className={"kzpill "+(!current[k]?"":k==="smtp"&&!view.mail||k==="akvorado"&&!sig.Akvorado?"warn":"on")}>{status(k)}</span></div>
 <span className="kzmuted">{summaries[k]}</span><strong>{current[k]?details(k):t("Optional","İsteğe bağlı")}</strong>
 <div className="kzfoot"><small>{view.linked.includes(k)?"Vault KV v2":k==="vault"?t("Temporary token","Geçici token"):current[k]?.host||current[k]?.table||"—"}</small>
 <div className="kzmini">{k==="smtp"&&current.smtp&&btn(view.mail?t("Pause","Durdur"):t("Enable delivery","Gönderimi aç"),()=>view.mail?act("pause"):ask("send"))}
 {btn(current[k]?t("Manage","Yönet"):t("Configure","Yapılandır"),()=>begin(k),false,k==="ad"&&view.external)}</div></div></div>)}</div>
 </>}
 {(discovery||!manage)&&view.vaultState&&view.customer&&<div className="kzcard">
 <div className="kzrow"><div className="kzhead">{names.discovery}</div><span className="kzpill on">Vault · Ansible</span></div>
 <small>{t("Customer ID","Müşteri kimliği")} · {view.customer.id}</small>
 <small>{view.customer.networks.join(" · ")||t("Add private subnets in Setup","İlk kurulumda özel alt ağ ekleyin")}</small>
 <details><summary>{t("Import approved records into local Vault","Yerel Vault’a onaylı kayıtları al")}</summary>
 <small>{t("Only import an authorized inventory. This replaces the previous service list.","Yalnız yetkili envanter dosyası seçin. Bu işlem önceki servis listesini değiştirir.")}</small>
 <input type="file" accept=".json" aria-label={t("Approved catalog","Onaylı katalog")} onChange={e=>chooseFile(e.target.files?.[0]||null)}/>
 {btn(t("Save to Vault","Vault’a kaydet"),()=>ask("importCatalog"),true,!localFile||!view.customer.networks.length)}</details>
 {current.vault?.fields?.discovery?<><label>{t("Temporary Vault token","Geçici Vault tokenı")}<input type="password" autoComplete="new-password" value={token} onChange={e=>vault(e.target.value)}/></label>
 <div className="kzmini">{btn(t("Sync approved services","Onaylı servisleri eşitle"),()=>ask("discover"),true,!token||!view.customer.networks.length)}</div></>:<small>{t("Set the service catalog field in Vault.","Vault kartında servis kataloğu alanını eşleştirin.")}</small>}
 {Object.entries(view.services||{}).map(([id,item])=><div className="kzfoot" key={id}>
 <div><strong>{item.device} · {item.kind}</strong><br/><small>{item.ip}:{item.port} · {item.profile} · {item.site}</small></div>
 <div className="kzmini"><span className={item.status==="up"?"kzpill on":"kzpill warn"}>{serviceState[item.status]}</span>
 {!["up","down","waiting","applying"].includes(item.status)&&btn(t("Verify and monitor","Doğrula ve izle"),()=>{selectService(id);ask("enroll")},true)}
 {btn(t("Remove","Çıkar"),()=>{selectService(id);ask("withdraw")})}</div></div>)}
 <small>{t("Refresh to see the first measurements.","İlk ölçümler için Yenile düğmesini kullanın.")}</small></div>}
 {discovery&&<>
 <div className="kzcard"><div className="kzhead">{t("Discovery · Loki","Keşif · Loki")}</div>
 <small>{t("Last 15 minutes · up to 500 log records and 100 IPs in customer subnets. Structured login failures only. No sign-in attempts.","Son 15 dakika · müşteri alt ağlarında en fazla 500 günlük kaydı ve 100 IP. Yalnız etiketli başarısız girişler sayılır. Oturum açma denenmez.")}</small>
 {!sig.Discovery?.length&&<strong>{!sig.Logs?t("Log source unavailable","Günlük kaynağına ulaşılamıyor"):t("No matching IP records","Eşleşen IP kaydı yok")}</strong>}
 {(sig.Discovery||[]).map((r:any)=><div key={r.ip} className="kzfoot"><strong>{r.ip} · {(r.services||[]).join(", ")||"—"}</strong><span className={r.known?"kzpill on":"kzpill warn"}>{r.known?t("Known","Kayıtlı"):t("Review","İnceleme bekliyor")}</span><small>{t("Failed logins","Başarısız girişler")} · {r.failed} · {new Date(r.last*1000).toLocaleString(t("en-GB","tr-TR"))}</small></div>)}</div>
 </>}
 {manage&&!discovery&&(!section||section==="policies")&&<>
 <div className="kzcard"><div className="kzhead">{t("Local repair policies","Yerel onarım politikaları")}</div>
 <small>{t("Only recreate missing Katvero files from saved settings. Never restart services or modify devices.","Yalnız eksik Katvero dosyalarını kayıtlı ayarlardan oluşturur. Servisleri yeniden başlatmaz, cihazları değiştirmez.")}</small>
 {["targets","heading"].map(k=><div className="kzfoot" key={k}><div><strong>{names[k]}</strong> · {view.missing.includes(k)?t("Missing","Eksik"):t("Present","Mevcut")}</div>
 <div className="kzmini"><span className="kzpill">{view.policies[k]?t("Automatic","Otomatik"):t("Approval required","Onay gerekli")}</span>
 {btn(view.policies[k]?t("Disable","Kapat"):t("Enable automatic repair","Otomatik onarımı aç"),()=>{eventPick(k);ask(view.policies[k]?"manual":"automatic")})}
 {view.missing.includes(k)&&btn(t("Restore","Yeniden oluştur"),()=>{eventPick(k);ask("repair")},true)}</div></div>)}</div></>}
 {section==="history"&&!view.history.length&&<p>No changes recorded yet.</p>}
 {(!section||section==="history")&&view.history.length>0&&<details open={section==="history"}><summary>{t("Change history","Değişiklik geçmişi")} · {view.history.length}</summary>{view.history.map((h,j)=><div key={j} className="kzfoot"><span>{names[h.name]} · {actions[h.action]} {h.device} {h.profile} {h.result&&serviceState[h.result]}</span><small>{h.actor} · {new Date(h.at*1000).toLocaleString(t("en-GB","tr-TR"))}</small></div>)}</details>}
 {!manage&&<div className="kzfoot">{btn(back,()=>move(0))}{btn(next,inventory,true)}</div>}</>}
 {view&&!edit&&step===2&&<div className="kzcard"><div className="kzrow"><div className="kzhead">{steps[2]}</div>{btn(t("Refresh","Yenile"),inventory)}</div>
 <small>{t("Select the devices to display. No commands will be sent.","Görüntülenecek cihazları seçin. Cihazlara komut gönderilmez.")}</small>
 {rows.map(x=><div key={x.ID} className="kzfoot"><label className="kztick"><input type="checkbox" checked={ids.includes(x.ID)} onChange={()=>pick(ids.includes(x.ID)?ids.filter(y=>y!==x.ID):[...ids,x.ID])}/>{x.Name}{x.Network&&<small>{x.Network}</small>}</label><div className="kzmini"><small>{x.Site==="primary"?"PROD":"DRC"}</small><span className={x.Up?"kzpill on":"kzpill warn"}>{x.Up?t("Up","Erişilebilir"):t("Down","Erişilemiyor")}</span></div></div>)}
 <div className="kzfoot">{btn(back,()=>move(1))}{btn(next,()=>move(3),true,!ids.length)}</div></div>}
 {view&&!edit&&step===3&&<div className="kzcard"><div className="kzhead">{current.sources.workspace} · {ids.length} {t("devices","cihaz")}</div><p>{rows.filter(x=>ids.includes(x.ID)).map(x=>x.Name).join(", ")}</p>
 {links.map(k=><div key={k} className="kzfoot">{names[k]}<small>{status(k)}</small></div>)}<small>{t("This saves the inventory filter. Connection settings were applied separately.","Bu adım envanter filtresini kaydeder. Bağlantı ayarları kendi ekranlarında uygulanır.")}</small>
 <div className="kzfoot">{btn(back,()=>move(2))}{btn(t("Finish setup","Kurulumu tamamla"),()=>act("finish"),true)}</div></div>}
 {step===4&&<div className="kzcard"><div className="kzhead">{t("Ready","Çalışma alanınız hazır")}</div><div className="kzrow">{btn(t("Open overview","Genel bakış"),()=>go("overview"))}{btn(t("Go to inventory","Envantere git"),()=>go("msp"),true)}</div></div>}
 {confirm&&<div className="kzinfo warn"><p>{confirmText[confirm]} {confirm==="remove"&&edit==="ad"&&t("Grafana will restart.","Grafana yeniden başlayacak.")}</p><div className="kzmini">{btn(cancel,()=>ask(""))}{btn(t("Confirm","Onayla"),()=>act(confirm),true)}</div></div>}
 {(busy||msg)&&<div className={"kzinfo "+(err?"warn":"on")} role="status">{busy?t("Checking…","Kontrol ediliyor…"):msg}</div>}
 </section>
}

function MonitoringPanel({section,t}:{section:string;t:Translator}){
 const logs=section==="logs", alerts=section==="alerts";
 const uid=logs?"loki":"victoria_metrics", type=logs?"loki":"prometheus";
 const title=alerts?t("Alerts","Alarmlar"):logs?t("Logs","Günlükler"):t("Metrics","Metrikler");
 const panes={kat:{datasource:uid,queries:[{refId:"A",datasource:{type,uid},expr:logs?'{job="katvero"}':"up"}],range:{from:"now-1h",to:"now"}}};
 const url=alerts?"/alerting/list?kiosk":"/explore?kiosk&schemaVersion=1&panes="+encodeURIComponent(JSON.stringify(panes));
 return <section><h2>{title}</h2><iframe key={section} title={title} src={url} style={{width:"100%",height:"calc(100vh - 155px)",minHeight:460,border:0,borderRadius:12}}/></section>
}
