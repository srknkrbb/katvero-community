declare const OFFICE_LIVE: boolean;
import React, { useEffect, useState, useRef, useMemo, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html, OrbitControls, useGLTF } from "@react-three/drei";
import { EffectComposer, Bloom } from "@react-three/postprocessing";
import * as T from "three";
import chair from "./models/chairDesk.glb";
import plant from "./models/pottedPlant.glb";
import type { HistoryWindow, QueueView } from "./data";
import turkish from "./tr.json";
import english from "./en.json";
const Language=React.createContext<Omit<typeof turkish,"reviewList">>(turkish);
const localeOf=(v:typeof english)=>v===english?"en-GB":"tr-TR";
import { Agent, State, Get, colors, subscribe } from "./data";
const teal = "#2af3d1",
  ink = "#142748",
  blue = "#426ab4",
  ice = "#a5cbff";
type V = [number, number, number];
const box = new T.BoxGeometry();
function B({
  p,
  s,
  c = ink,
  lit = false,
}: {
  p: V;
  s: V;
  c?: string;
  lit?: boolean;
}) {
  return (
    <mesh geometry={box} position={p} scale={s}>
      {lit ? (
        <meshBasicMaterial
          color={new T.Color(c).multiplyScalar(2.4)}
          toneMapped={false}
        />
      ) : (
        <meshStandardMaterial color={c} roughness={0.68} />
      )}
    </mesh>
  );
}
class Safe extends React.Component<
  { children: React.ReactNode; fallback: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
function Model({ url, h }: { url: string; h: number }) {
  const glb = useGLTF(url, false, false);
  const obj = useMemo(() => {
    const r = glb.scene.clone(),
      bounds = new T.Box3().setFromObject(r),
      center = bounds.getCenter(new T.Vector3());
    const scale = h / (bounds.max.y - bounds.min.y);
    r.scale.multiplyScalar(scale);
    r.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);
    return r;
  }, [glb, h]);
  return <primitive object={obj} />;
}
function Prop({
  url,
  h,
  children,
}: {
  url: string;
  h: number;
  children: React.ReactNode;
}) {
  return (
    <Safe fallback={children}>
      <Suspense fallback={children}>
        <Model url={url} h={h} />
      </Suspense>
    </Safe>
  );
}
function Typist({ working, i }: { working: boolean; i: number }) {
  const arms = useRef<T.Group>(null);
  useFrame(({ clock }) => {
    arms.current!.rotation.z = working
      ? Math.sin(clock.elapsedTime * 13 + i) * 0.14
      : 0;
  });
  const suit = ["#4e78ff", "#ad74ff", "#11b2ac", "#f18757"][i % 4];
  return (
    <group position={[0, 0, 0.54]}>
      <Prop url={chair} h={1.03}>
        <B p={[0, 0.47, 0]} s={[0.6, 0.12, 0.6]} />
        <B p={[0, 0.78, 0.27]} s={[0.62, 0.65, 0.1]} c={blue} />
      </Prop>
      <B p={[0, 0.82, -0.03]} s={[0.48, 0.61, 0.38]} c={suit} />
      <B p={[0, 1.35, -0.045]} s={[0.55, 0.53, 0.5]} c="#f0ba96" />
      <B p={[0, 1.56, -0.04]} s={[0.59, 0.19, 0.54]} c="#243055" />
      <B p={[0, 1.39, 0.13]} s={[0.58, 0.32, 0.24]} c="#243055" />
      <B p={[0, 1.34, -0.305]} s={[0.5, 0.13, 0.04]} c={ink} />
      <group ref={arms} position={[0, 0.92, 0]}>
        {[-1, 1].map((d) => (
          <group key={d}>
            <B p={[d * 0.275, 0, -0.21]} s={[0.15, 0.17, 0.54]} c={suit} />
            <B p={[d * 0.275, 0, -0.52]} s={[0.14, 0.14, 0.15]} c="#efb494" />
          </group>
        ))}
      </group>
      {[-1, 1].map((d) => (
        <B key={d} p={[d * 0.3, 1.37, 0]} s={[0.09, 0.24, 0.2]} c={ice} />
      ))}
    </group>
  );
}
function Station({
  a,
  x,
  z,
  i,
  choose,
  small,
}: {
  a: Agent;
  x: number;
  z: number;
  i: number;
  choose: () => void;
  small: boolean;
}) {
  const tr=React.useContext(Language);
  const working = a.status === "working",
    vacant = a.status === "not_installed",
    color = colors[a.status];
  const pulse = useRef<T.Mesh>(null);
  useFrame(({ clock }) => {
    if (working) {
      const f = (clock.elapsedTime * 0.43 + i * 0.27) % 1;
      pulse.current!.position.set(
        x * Math.max(0, 1 - 2 * f),
        0.08,
        z * Math.min(1, 2 - 2 * f),
      );
    }
  });
  const [bubble, show] = useState(false);
  useEffect(() => {
    if (!a.lastMessage) {
      show(false);
      return;
    }
    show(true);
    const tm = setTimeout(() => show(false), 4000);
    return () => clearTimeout(tm);
  }, [a.lastMessage, a.lastMessageAt]);
  return (
    <group>
      <B
        p={[x / 2, 0.035, z]}
        s={[Math.abs(x) + 0.03, 0.024, 0.045]}
        c={working || a.status === "error" ? color : "#334c78"}
        lit={working}
      />
      <B
        p={[0, 0.033, z / 2]}
        s={[0.045, 0.02, Math.abs(z) + 0.02]}
        c={working ? teal : "#334c78"}
        lit={working}
      />
      {working && (
        <mesh ref={pulse}>
          <sphereGeometry args={[0.095, 8, 6]} />
          <meshBasicMaterial color={[2, 4, 4]} toneMapped={false} />
        </mesh>
      )}
      <group
        position={[x, 0, z]}
        rotation-y={x > 0 ? 1.05 : -1.02}
        onClick={(e) => {
          e.stopPropagation();
          choose();
        }}
      >
        <B p={[0, 0.07, 0.1]} s={[2.33, 0.1, 2]} c="#233a62" />
        <B
          p={[0, 0.13, -0.85]}
          s={[2.27, 0.04, 0.05]}
          c={color}
          lit={working}
        />
        {[-1, 1].map((d) => (
          <B
            key={d}
            p={[d * 0.83, 0.44, -0.29]}
            s={[0.12, 0.69, 0.76]}
            c={blue}
          />
        ))}
        <B p={[0, 0.79, -0.29]} s={[2, 0.12, 0.96]} c="#6784b2" />
        {!vacant && (
          <>
            <B p={[0, 0.99, -0.59]} s={[0.12, 0.33, 0.1]} />
            <B p={[0, 1.31, -0.59]} s={[1.12, 0.64, 0.1]} />
            <B p={[0, 1.31, -0.534]} s={[1, 0.54, 0.018]} c="#132343" />
            {[0.7, 0.42, 0.58, 0.32].map((w, j) => (
              <B
                key={j}
                p={[-0.41 + w / 2, 1.46 - j * 0.1, -0.52]}
                s={[w, 0.035, 0.013]}
                lit={working}
                c={j % 2 ? ice : color}
              />
            ))}
            <B p={[0, 1.3, -0.65]} s={[0.14, 0.14, 0.01]} c={color} lit />
            <B p={[0, 0.88, 0]} s={[0.83, 0.035, 0.28]} />
            <Typist working={working} i={i} />
          </>
        )}
      </group>
      <Html center position={[x, 2.16, z]} zIndexRange={[10, 2]}>
        <button
          className={"kv-tag" + (small ? " compact" : "")}
          onClick={choose}
          style={{
            borderColor: color,
            borderStyle: vacant ? "dashed" : "solid",
          }}
          title={tr[a.status]}
        >
          {bubble && a.lastMessage && (
            <span className="kv-bubble">{a.lastMessage}</span>
          )}
          <b>
            <em style={{ background: color }} />
            {a.name}
          </b>
          <span>
            {vacant
              ? tr.not_installed
              : a.metricLabel + " · " + (a.metricValue ?? "—")}
          </span>
        </button>
      </Html>
    </group>
  );
}
function Core() {
  return (
    <group>
      {[1.23, 1.12, 1, 0.87].map((r, i) => (
        <mesh key={r} position={[0, 0.1 + i * 0.105, 0]}>
          <cylinderGeometry args={[r, r, 0.12, 12]} />
          {i % 2 ? (
            <meshBasicMaterial color={[0.08, 1.8, 2]} />
          ) : (
            <meshStandardMaterial color={blue} />
          )}
        </mesh>
      ))}
      <mesh position={[0, 1.42, 0]}>
        <cylinderGeometry args={[0.88, 0.68, 1.95, 24, 1, true]} />
        <meshBasicMaterial
          color={teal}
          transparent
          opacity={0.09}
          side={T.DoubleSide}
        />
      </mesh>
      <mesh position={[0, 1.96, 0]}>
        <icosahedronGeometry args={[0.39, 1]} />
        <meshBasicMaterial color={[0.1, 2, 2]} wireframe />
      </mesh>
      <mesh position={[0, 1.1, 0]}>
        <cylinderGeometry args={[0.51, 0.28, 0.8, 8, 4]} />
        <meshBasicMaterial color={[0.1, 1.4, 2]} wireframe />
      </mesh>
      {[0.6, 1.5, 2.45].map((y) => (
        <mesh key={y} position={[0, y, 0]} rotation-x={Math.PI / 2}>
          <torusGeometry args={[0.84, 0.012, 4, 32]} />
          <meshBasicMaterial color={teal} />
        </mesh>
      ))}
    </group>
  );
}
function FrameRate() {
  const ref = useRef(0),
    start = useRef(0);
  useFrame(({ clock }) => {
    if (!start.current) start.current = clock.elapsedTime;
    ref.current++;
    const duration = clock.elapsedTime - start.current;
    if (duration > 2) {
      const label = document.querySelector("[data-office-rate]");
      if (label)
        label.textContent = Math.round(ref.current / duration) + " FPS";
      ref.current = 0;
      start.current = clock.elapsedTime;
    }
  });
  return null;
}
function Room({ data, select, review }: { review?:()=>void; data: State; select: (id: string) => void }) {
  const tr=React.useContext(Language);
  const { agents, summary: s } = data,
    n = agents.length;
  const pairs = Math.max(1, Math.ceil(n / 2)),
    cols = Math.max(1, Math.round(Math.sqrt(pairs / 2))),
    rows = Math.ceil(pairs / cols);
  const W = cols === 1 ? 14 : 4 + cols * 7.8,
    D = 5.2 + rows * 3.8;
  const { width, height } = useThree((x) => x.size);
  const zoom = Math.min(width / (W + 2.4), height / (D * 0.65 + 5.3));
  const camera = useThree((x) => x.camera);
  useEffect(() => {
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
  }, [camera, zoom]);
  return (
    <>
      <hemisphereLight args={["#f1faff", "#779cff", 1.8]} />
      <directionalLight position={[5, 8, 6]} intensity={2} />
      <group position={[0, -0.85, 0]}>
        <B p={[0, -0.25, 0]} s={[W, 0.42, D]} c="#162950" />
        <B p={[0, -0.14, D / 2]} s={[W, 0.04, 0.04]} c={teal} lit />
        <gridHelper
          args={[1, Math.ceil(W * 1.4), "#2587a4", "#27537e"]}
          scale={[W, 1, D]}
        />
        <B p={[0, 1.28, -D / 2]} s={[W, 2.8, 0.2]} />
        <B p={[0, 2.66, -D / 2]} s={[W, 0.045, 0.24]} c={teal} lit />
        {[-1, 1].map((d) => (
          <group key={d}>
            <B p={[(d * W) / 2, 0.4, 0]} s={[0.14, 0.9, D]} c="#243d69" />
            <B p={[(d * W) / 2, 0.88, 0]} s={[0.15, 0.035, D]} c={blue} lit />
            <group position={[d * (W / 2 - 0.78), 0, -D / 2 + 1]}>
              <Prop url={plant} h={1.65}>
                <B p={[0, 0.53, 0]} s={[0.44, 1, 0.44]} c={teal} />
              </Prop>
            </group>
            {Array.from({ length: 5 }, (_, j) => (
              <B
                key={j}
                p={[d * (W / 2 - 0.32 - j * 0.22), 1.53, -D / 2 + 0.15]}
                s={[0.06, 1.6 - j * 0.2, 0.05]}
                c={blue}
                lit
              />
            ))}
            {Array.from({ length: 4 }, (_, j) => (
              <group key={j}>
                <B
                  p={[d * (W / 2 - 0.4 - j * 0.16), 0.018, 0.3]}
                  s={[0.022, 0.02, D - 2 - j * 0.5]}
                  c={j % 2 ? "#2e789c" : blue}
                />
                <B
                  p={[
                    d * (W / 2 - 0.4 - j * 0.16),
                    0.025,
                    D / 2 - 0.7 - j * 0.25,
                  ]}
                  s={[0.1, 0.04, 0.1]}
                  c={ice}
                  lit
                />
              </group>
            ))}
          </group>
        ))}
        <Html position={[0, 1.63, -D / 2 + 0.3]} center zIndexRange={[1, 0]}>
          <div className="kv-board">
            {[
              [tr.active, s.working + " / " + s.total],
              [tr.waiting, s.waitingForYou],
              [
                s.history !== undefined && incomplete(s.history)
                  ? tr.limited
                  : tr.talk,
                s.conversations24h,
              ],
            ].map(([label, num]) => (
              <div
                key={label}
                title={
                  label === tr.waiting
                    ? tr.waitingHint
                    : label === tr.talk || label === tr.limited
                      ? tr.talkHint
                      : undefined
                }
              >
                {label === tr.waiting && review && typeof num==="number" ? (
                  <button className="kv-open-reviews" type="button" onClick={review}>
                    <small>{label}</small><b>{num}</b>
                  </button>
                ) : <><small>{label}</small><b>{num ?? "—"}</b></>}
              </div>
            ))}
          </div>
        </Html>
        <Core />
        {agents.map((a, i) => {
          const j = Math.floor(i / 2),
            x =
              (i % 2 ? 1 : -1) *
              ((cols === 1 ? 4.15 : 3.35) + 3.9 * (j % cols)),
            z =
              n === 3 && i === 1
                ? 1.25
                : (Math.floor(j / cols) - (rows - 1) / 2) * 3.8 + 1.12;
          return (
            <Station
              key={a.id}
              a={a}
              x={x}
              z={z}
              i={i}
              small={zoom < 52}
              choose={() => select(a.id)}
            />
          );
        })}
      </group>
      <OrbitControls
        makeDefault
        enablePan={false}
        minZoom={zoom * 0.88}
        maxZoom={zoom * 2.4}
        minAzimuthAngle={-0.38}
        maxAzimuthAngle={0.38}
        minPolarAngle={0.64}
        maxPolarAngle={1.14}
      />
      <EffectComposer multisampling={0}>
        <Bloom
          intensity={0.39}
          luminanceThreshold={0.94}
          mipmapBlur
          levels={4}
        />
      </EffectComposer>
    </>
  );
}
function incomplete(h?: HistoryWindow | null) {
  return (
    !h || !h.Prior || h.Delayed || h.Missing > 0 || h.Issues > 0 || !h.Count
  );
}

function Continuity({ h }: { h?: HistoryWindow | null }) {
  const tr=React.useContext(Language);
  const time = (at: number) =>
    new Date(at * 1000).toLocaleTimeString(localeOf(tr), {
      timeZone: "Europe/Istanbul",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  const bad = incomplete(h);
  const status = !h
    ? tr.unverified
    : !h.Count
      ? tr.empty
      : h.Delayed
        ? tr.delayed
        : bad
          ? tr.partial
          : tr.complete;
  const legends: Record<string, [string, string]> = {
    "-": ["#374969", tr.before],
    o: [teal, tr.healthy],
    g: ["#ffb457", tr.gap],
    e: ["#ff6681", tr.issue],
    p: ["#8da7d8", tr.short],
  };
  return (
    <div className="kv-history">
      <div>
        <b>{tr.continuity}</b>
        <strong style={{ color: bad ? "#ffc070" : teal }}>{status}</strong>
        {h && h.Count > 0 && (
          <span>
            {tr.last} {time(h.Last)} {tr.zone}
          </span>
        )}
      </div>
      {h && h.Count > 0 && (
        <>
          <div className="kv-track" role="img" aria-label={tr.timeline}>
            {Array.from(h.Hours, (code, i) => (
              <i
                key={i}
                style={{ background: legends[code][0] }}
                title={
                  24 -
                  i +
                  "–" +
                  (23 - i) +
                  " " +
                  tr.ago +
                  " · " +
                  legends[code][1]
                }
              />
            ))}
          </div>
          <div>
            <span>
              {h.Count} {tr.cycles}
            </span>
            {!h.Prior && (
              <span>
                {tr.start} {time(h.First)}
              </span>
            )}
            {h.Missing > 0 && (
              <span style={{ color: "#ffc070" }}>
                {h.Missing} {tr.missed} · {tr.gapTime} {time(h.GapStart)}–
                {time(h.GapEnd)}
              </span>
            )}
            {h.Issues > 0 && (
              <span style={{ color: "#ff8e9d" }}>
                {h.Issues} {tr.issue}
              </span>
            )}
          </div>
          {h.Legacy != null && h.Missing > 0 && (
            <div>
              {tr.archive} {h.Legacy} / {h.Missing} · {tr.separate}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function useQueueTime() {
 const tr=React.useContext(Language);
 return (at:number)=>{
  return new Date(at * 1000).toLocaleString(localeOf(tr), {
    timeZone: "Europe/Istanbul",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
}
function QueueRows({ q }: { q: QueueView }) {
  const tr=React.useContext(Language),queueTime=useQueueTime();
  return (
    <>
      <div className="kv-qstats">
        {[
          [tr.pending, q.Pending],
          [tr.recovered, q.Recovered],
          [tr.completed, q.Completed],
          [tr.openCalls, q.Open],
        ].map(([k, v]) => (
          <div key={k}>
            <small>{k}</small>
            <b>{v}</b>
          </div>
        ))}
      </div>
      {q.Items.length > 0 && (
        <>
          <strong>{tr.oldest}</strong>
          {q.Items.map((i) => (
            <div className="kv-qrow" key={i.At}>
              <span>{queueTime(i.At)}</span>
              <span>
                {i.Attempts} {tr.tries}
              </span>
            </div>
          ))}
        </>
      )}
      <strong>{tr.transfers}</strong>
      {q.Switches.length === 0 && <div>{tr.noSwitch}</div>}
      {q.Switches.map((s, i) => (
        <div className="kv-qrow" key={i}>
          <span>{queueTime(s.At)}</span>
          <b>
            {tr[s.From]} → {tr[s.To]}
          </b>
        </div>
      ))}
    </>
  );
}
function Recovery({ summary: s }: { summary: State["summary"] }) {
  const tr=React.useContext(Language);
  const queueTime=useQueueTime();
  const h = s.history,
    lab = s.lab,
    transfer = h?.Transition;
  return (
    <details className="kv-recovery">
      <summary>
        {tr.recovery}
        <span>
          {s.queue
            ? s.queue.Pending + " " + tr.pending.toLocaleLowerCase(localeOf(tr))
            : tr.noQueue}
        </span>
      </summary>
      <section>
        <strong>
          {tr.sourceGaps} · {tr.zone}
        </strong>
        {h?.Gaps?.length ? (
          h.Gaps.map((g) => (
            <div className="kv-qrow" key={g.Due}>
              <span>≈ {queueTime(g.Due)}</span>
              {g.Observed ? (
                <span style={{ color: teal }}>
                  {tr.legacy} · {queueTime(g.Observed)}
                </span>
              ) : (
                <span style={{ color: "#ffbf69" }}>
                  {h.Legacy === null ? tr.unverified : tr.uncovered}
                </span>
              )}
            </div>
          ))
        ) : (
          <div>{h?.Count && h.Missing === 0 ? tr.noGap : tr.unverified}</div>
        )}
        {transfer && (
          <>
            <strong>{tr.sourceChange}</strong>
            <div className="kv-qrow">
              <span>
                {tr.legacy} · {queueTime(transfer.Previous)}
              </span>
              <span>
                → {tr.permanent} · {queueTime(transfer.Resumed)}
              </span>
            </div>
          </>
        )}
        <strong>{tr.sourceQueue}</strong>
        {s.queue ? <QueueRows q={s.queue} /> : <div>{tr.noQueueInfo}</div>}
      </section>
      {lab && (
        <section className="kv-lab">
          <strong>
            {tr.rehearsal} · {lab.Final ? tr.finished : tr.running}
          </strong>
          <div>
            {queueTime(lab.Queue.At)} {tr.zone} ·{tr.modelCalls} {lab.Calls}
          </div>
          <div className="kv-qrow">
            <b>
              {tr.lagged} · {lab.Before.length}
            </b>
            <span>
              {lab.Before.map((v) => queueTime(v).split(" ").pop()).join(" · ")}
            </span>
          </div>
          <QueueRows q={lab.Queue} />
          <small>{tr.labNote}</small>
        </section>
      )}
    </details>
  );
}

function Office({ get, review }: { get: Get; review?:()=>void }) {
  const tr=React.useContext(Language);
  const mock = !OFFICE_LIVE && new URLSearchParams(location.search).get("mock") === "1";
  const [data, set] = useState<State | null>(),
    [chosen, select] = useState(""),
    [hidden, hide] = useState(document.hidden),
    [reset, bump] = useState(0);
  useEffect(() => subscribe(mock, get, v => {
    if(!v || tr===turkish){set(v);return;}
    set({...v,agents:v.agents.map(a=>{
      const entry=tr.agents.find(x=>x.id===a.id);
      return {...a,name:entry?.name??a.name,metricLabel:entry?.metricLabel??a.metricLabel,
        lastOutputSummary:a.lastOutputSummaryEN,
        lastMessage:mock&&a.lastMessage?tr.message:a.lastMessage,
        recentErrors:mock&&a.recentErrors?.length?[tr.sampleError]:a.recentErrors};
    })});
  }), [mock, get, tr]);
  useEffect(() => {
    function onChange() {
      hide(document.hidden);
      if (document.hidden) set(undefined);
    }
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  const stats = mock && new URLSearchParams(location.search).has("stats");
  const a = data?.agents.find((x) => x.id === chosen);
  const fallback = <p>{tr.unavailable}</p>;
  return (
    <section className="kv-office">
      <style>{styles}</style>
      <header>
        <strong>{tr.title}</strong>
        <small style={{ color: mock ? "#ffd491" : teal }}>
          {mock ? tr.demo : tr.live}
        </small>
        {stats && <small data-office-rate />}
        <select
          aria-label={tr.select}
          value={chosen}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">{tr.select}</option>
          {data?.agents.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <button
          title={tr.reset}
          aria-label={tr.reset}
          onClick={() => bump((x) => x + 1)}
        >
          ⟳
        </button>
      </header>
      {!mock && <Continuity h={data?.summary.history} />}
      {!mock && data && <Recovery summary={data.summary} />}
      <div
        className="kv-view"
        style={{
          minHeight: data && data.agents.length > 12 ? 840 : undefined,
          minWidth: data && data.agents.length > 6 ? 900 : 600,
        }}
      >
        {data ? (
          <Safe fallback={fallback}>
            <Canvas
              key={reset}
              orthographic
              camera={{ position: [2, 11, 14], near: 0.1, far: 100 }}
              dpr={[1, 1.4]}
              frameloop={hidden ? "never" : "always"}
              fallback={fallback}
            >
              {stats && <FrameRate />}
              <Room data={data} select={select} review={mock?undefined:review} />
            </Canvas>
          </Safe>
        ) : (
          <p>{data === null ? tr.failed : tr.loading}</p>
        )}
        {a && (
          <aside>
            <button onClick={() => select("")} aria-label={tr.close}>
              ×
            </button>
            <small style={{ color: colors[a.status] }}>{tr[a.status]}</small>
            <h2>{a.name}</h2>
            {[
              [a.metricLabel, a.metricValue],
              [
                tr.run,
                a.lastRunAt
                  ? new Date(a.lastRunAt).toLocaleString(localeOf(tr))
                  : null,
              ],
              [tr.output, a.lastOutputSummary],
              [tr.errors, a.recentErrors?.join(" · ") || null],
            ].map(([k, v]) => (
              <div key={k}>
                <small>{k}</small>
                <br />
                {v ?? "—"}
              </div>
            ))}
          </aside>
        )}
      </div>
      <footer>
        {(["working", "idle", "error", "unknown"] as const).map((k) => (
          <span key={k}>
            <em style={{ background: colors[k] }} />
            {tr[k]}
          </span>
        ))}
        <small>{tr.controls}</small>
      </footer>
    </section>
  );
}
const styles = `
.kv-office{font:14px/1.4 system-ui;color:#e7f6ff;background:radial-gradient(ellipse at center,#162c57,#071126 72%);border:1px solid #29436a;border-radius:16px;overflow:auto;isolation:isolate;container-type:inline-size}
.kv-office header,.kv-office footer,.kv-board{display:flex;align-items:center;gap:16px;padding:14px 20px;background:#0b182ec9;flex-wrap:wrap}
.kv-office strong{font-size:21px;letter-spacing:-.5px}
.kv-office small,.kv-office footer{color:#a2badb;font-size:12px}
.kv-office select,.kv-office button{font:inherit;background:#152849;color:#def;border-radius:8px;border:1px solid #325079;cursor:pointer;padding:6px 12px}
.kv-office select,.kv-office footer small{margin-left:auto}
.kv-history{padding:10px 20px;background:#101e38;border-block:1px solid #284467;font-size:12px;color:#c7d6ec;font-variant-numeric:tabular-nums}
.kv-history>div{display:flex;align-items:center;flex-wrap:wrap;gap:4px 14px}
.kv-history strong{font-size:13px;letter-spacing:0}
.kv-history b{color:#f0f7ff}
.kv-history>div:first-child span{margin-left:auto}
.kv-history>div.kv-track{display:grid;grid-template-columns:repeat(24,1fr);gap:3px;margin:8px 0}
.kv-track i{height:7px;border-radius:2px}
.kv-history>div:nth-child(4){margin-top:4px;color:#a6bddf}
.kv-recovery{font-size:12px;background:#09172b;color:#cbdef7;border-bottom:1px solid #284467}
.kv-recovery summary{cursor:pointer;font-size:14px;padding:11px 20px;font-weight:600;color:#ecf6ff;background:#122745}
.kv-recovery summary span{float:right;color:#ffc480;font-size:12px}
.kv-recovery section{padding:10px 20px}
.kv-recovery strong{display:block;font-size:13px;letter-spacing:0;color:#e4efff;margin:7px 0 5px}
.kv-qrow{display:flex;justify-content:space-between;gap:7px;flex-wrap:wrap;font-variant-numeric:tabular-nums;padding:5px 0;border-bottom:1px solid #274263}
.kv-qstats{display:grid;grid-template-columns:repeat(auto-fit,minmax(108px,1fr));gap:5px;margin:9px 0}
.kv-qstats div{background:#1b3151;border-radius:6px;padding:8px 10px}
.kv-qstats b{display:block;font-size:18px;color:#59ffe0}
.kv-lab{border-top:1px solid #354e78;background:#121e39}
.kv-lab strong:first-child{color:#bcafff}
.kv-lab>small{display:block;margin:8px 0}
.kv-view{height:clamp(500px,calc(100vh - 295px),830px);position:relative;overflow:hidden}
.kv-view p{text-align:center;padding:32px}
.kv-office em{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:7px}
.kv-office .kv-tag{background:#08162df5;white-space:nowrap;text-align:left;box-shadow:0 6px 24px #02071980;font-size:14px}
.kv-tag span{display:block;color:#bfd6ef;font-size:12px}
.kv-office button:hover{background:#26466f}
.kv-office .compact,.kv-office .compact span{font-size:11px;padding:2px 3px}
.kv-office .kv-bubble{position:absolute;bottom:115%;left:0;background:#e1fbff;color:#052142;border-radius:12px;padding:8px;white-space:normal;min-width:140px}
.kv-board{flex-wrap:nowrap;border:1px solid #3384a6;background:#071428f5;box-shadow:0 0 26px #2ddfff25;border-radius:10px;text-align:center;white-space:nowrap;padding:8px 14px;gap:0}
.kv-board div{padding:0 15px}.kv-board div+div{border-left:1px solid #294261}
.kv-board button.kv-open-reviews{pointer-events:auto;background:#13344a;border-color:#36857f;padding:2px 10px}.kv-board button.kv-open-reviews:hover,.kv-board button.kv-open-reviews:focus-visible{outline:2px solid #59ffe0}.kv-open-reviews b{text-decoration:underline;text-underline-offset:3px}
.kv-board b{display:block;font:600 22px monospace;color:#59ffe0}
.kv-office aside{position:absolute;top:12px;right:12px;bottom:12px;padding:22px;width:min(300px,80%);z-index:20;background:#0b182efa;border-radius:14px;border:1px solid #33577c;overflow:auto}
.kv-office aside div{padding:15px 0;border-top:1px solid #233856}.kv-office aside button{float:right}
@container(max-width:620px){.kv-board{transform:scale(.75)}.kv-office footer small{display:none}.kv-office header{gap:6px;padding:8px}.kv-office strong{font-size:16px}}
`;
export function mount(el: HTMLElement, get: Get, review?:()=>void, useTurkish=true) {
  const root = createRoot(el);
  root.render(<Language.Provider value={useTurkish?turkish:english}><Office get={get} review={review} /></Language.Provider>);
  return () => queueMicrotask(() => root.unmount());
}

export { mountHall } from "./hall";
