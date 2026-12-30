import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { OrthographicCamera, Vector3 } from "three";
import { subscribe, type Get, type Agent } from "./data";
import tr from "./tr.json";

type Device = {
  id: string;
  site: string;
  name: string;
  kind: string;
  kindLabel: string;
  color: string;
  label: string;
  state: string;
  dim: boolean;
};
type Props = {
  devices: Device[];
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
type Point = [number, number];
const u = tr.reviewList;
const agentName = tr.agents.find((a) => a.id === "ai")!.name;
const category = (k: string) =>
  k === "fortiswitch"
    ? "SW"
    : k === "fortigate"
      ? "FW"
      : k.startsWith("dell_powerstore") || k === "dell_datadomain"
        ? "SAN"
        : k === "VM"
          ? "VM"
          : k === "unclassified" || !k
            ? "?"
            : k === "dell_idrac"
              ? "BMC"
              : "SRV";
const order = ["SW", "FW", "SAN", "SRV", "BMC", "VM", "?"];
const sorted = (a: Device, b: Device) =>
  order.indexOf(category(a.kind)) - order.indexOf(category(b.kind)) ||
  a.id.localeCompare(b.id);
const action = (run: () => void) => ({
  role: "button",
  tabIndex: 0,
  onClick: run,
  onKeyDown: (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      run();
    }
  },
});
function Hall({ data: d, get }: { data: Props; get: Get }) {
  const [ai, setAI] = useState<Agent>(),
    [angle, turn] = useState(25),
    [zoom, scale] = useState(1),
    [hover, over] = useState(""),
    [room, focus] = useState(-1);
  useEffect(
    () =>
      subscribe(false, get, (v) => setAI(v?.agents.find((a) => a.id === "ai"))),
    [get],
  );
  const t = (en: string, tr: string) => (d.turkish ? tr : en);
  const groups = ["primary", "drc"].map((k) =>
    d.devices.filter((x) => x.site === k).sort(sorted),
  );
  const sites = ["PROD", "DRC"],
    inks = ["#52d6ff", "#b695ff"];
  const signal =
    ai?.status === "working"
      ? "#52f5cf"
      : ai?.status === "error"
        ? "#ff7589"
        : "#9cacc9";
  const state =
    ai?.status === "working"
      ? t("Current", u.w)
      : ai?.status === "idle"
        ? t("Idle", u.i)
        : ai?.status === "error"
          ? t("Error", u.err)
          : t("No signal", u.missing);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  const a = (angle * Math.PI) / 180,
    elev = 0.59;
  camera.position
    .set(
      Math.sin(a) * Math.cos(elev),
      Math.sin(elev),
      Math.cos(a) * Math.cos(elev),
    )
    .multiplyScalar(35);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const loc = new Map<string, Point>();
  const active = d.devices.find((x) => x.id === (hover || d.id));
  const status = (v: Device) => v.name + " · " + v.kindLabel + " · " + v.state;
  const panels = groups.map((g, i) => {
    const cols = Math.max(2, Math.ceil(g.length / 12)),
      tiers = Math.max(1, Math.ceil(g.length / (cols * 2)));
    const width = cols * 2.38 + 0.96,
      depth = 11.8,
      c = inks[i],
      cx = i ? 965 : 315;
    const size = Math.min(
      41,
      589 / (width * Math.cos(a) + depth * Math.sin(a)),
    );
    const point = (x: number, y: number, z: number): Point => {
      const p = new Vector3(x, y, z).project(camera);
      return [cx + p.x * size, 348 - p.y * size];
    };
    // Project the visible faces and the local front plane with the same orthographic camera.
    function box(
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      b: number,
      top: string,
      side: string,
      front: string,
      line = "none",
    ) {
      const l = x - w / 2,
        r = x + w / 2,
        f = z + b / 2,
        k = z - b / 2;
      const poly = (pts: Point[], fill: string) => (
        <polygon
          points={pts.join(" ")}
          fill={fill}
          stroke={line}
          strokeWidth=".85"
          strokeLinejoin="round"
        />
      );
      return (
        <g>
          {poly(
            [
              point(l, y + h, k),
              point(r, y + h, k),
              point(r, y + h, f),
              point(l, y + h, f),
            ],
            top,
          )}
          {poly(
            [
              point(r, y + h, k),
              point(r, y, k),
              point(r, y, f),
              point(r, y + h, f),
            ],
            side,
          )}
          {poly(
            [
              point(l, y, f),
              point(r, y, f),
              point(r, y + h, f),
              point(l, y + h, f),
            ],
            front,
          )}
        </g>
      );
    }
    const floor = (x: number, z: number, X: number, Z: number) => (
      <line
        x1={point(x, 0, z)[0]}
        y1={point(x, 0, z)[1]}
        x2={point(X, 0, Z)[0]}
        y2={point(X, 0, Z)[1]}
        stroke={c}
        opacity=".14"
      />
    );
    const rack = (j: number) => {
      const units = g.slice(j * tiers, (j + 1) * tiers);
      if (!units.length) return null;
      const x = ((j % cols) - (cols - 1) / 2) * 2.38,
        z = j < cols ? -3.23 : 3.23,
        h = 3.18,
        f = z + 0.8;
      const face = point(x - 1, h, f),
        dx = point(x + 1, h, f),
        dy = point(x - 1, 0, f);
      const m = [
        (dx[0] - face[0]) / 100,
        (dx[1] - face[1]) / 100,
        (dy[0] - face[0]) / 144,
        (dy[1] - face[1]) / 144,
        ...face,
      ];
      return (
        <g key={j}>
          {box(
            x,
            0.01,
            z,
            2.23,
            0.09,
            1.85,
            "#132b48",
            "#0a1427",
            "#0a1427",
            c + "66",
          )}
          {box(
            x,
            0.1,
            z,
            2,
            h - 0.1,
            1.6,
            "url(#kvCap)",
            "#162b47",
            "#081429",
            "#526f91",
          )}
          {[0, 1, 2, 3, 4, 5].map((k) => (
            <g key={k}>
              {box(
                x,
                3.18,
                z - 0.42 + k * 0.16,
                1.24,
                0.014,
                0.067,
                "#13263c",
                "#0c1528",
                "#172943",
              )}
            </g>
          ))}
          <g transform={"matrix(" + m.join(" ") + ")"}>
            <rect x="3" y="1" width="94" height="5" rx="2" fill={c} />
            <rect
              x="3"
              y="9"
              width="94"
              height="122"
              fill="#030c19"
              stroke="#385375"
            />
            {Array.from({ length: 6 }, (_, n) => (
              <rect
                key={n}
                x="6"
                y={10 + n * 20}
                width="88"
                height="18"
                fill="#142237"
                stroke="#263c56"
              />
            ))}
            {units.map((v, n) => {
              const type = category(v.kind),
                sel = [d.id, d.peer, hover].includes(v.id),
                lit = v.color;
              loc.set(v.id, point(x + 0.91, h - ((19 + n * 20) * h) / 144, f));
              return (
                <g
                  key={v.id}
                  {...action(() => d.select(v.id))}
                  aria-label={status(v)}
                  onMouseEnter={() => over(v.id)}
                  onMouseLeave={() => over("")}
                  onFocus={() => over(v.id)}
                  onBlur={() => over("")}
                  transform={`translate(5 ${10 + n * 20})`}
                  opacity={v.dim && !sel ? 0.38 : 1}
                >
                  <title>{status(v)}</title>
                  <rect
                    className="rim"
                    width="90"
                    height="18"
                    rx="2"
                    stroke={sel ? "#fff" : lit}
                    strokeWidth={sel ? 2.8 : 0.8}
                    fill={
                      sel
                        ? "#306487"
                        : lit === "#ff687b"
                          ? "#672238"
                          : lit === "#ffbf59"
                            ? "#593d24"
                            : "#1c3450"
                    }
                  />
                  <rect width="4" height="18" fill={lit} />
                  <text
                    x="6"
                    y="13.5"
                    textLength={Math.min(70, v.label.length * 7)}
                    lengthAdjust="spacingAndGlyphs"
                    fontSize="13.5"
                    fontWeight="bold"
                    fill="#f2f8ff"
                  >
                    {v.label.length > 14
                      ? v.label.slice(0, 8) + "…" + v.label.slice(-5)
                      : v.label}
                  </text>
                  <g transform="translate(64 0) scale(.22 1)">
                    {type === "SAN" ? (
                      Array.from({ length: 8 }, (_, k) => (
                        <g key={k}>
                          <rect
                            x={31 + k * 6}
                            y="2"
                            width="5"
                            height="14"
                            fill="#9aadca"
                          />
                          <rect
                            x={32 + k * 6}
                            y="4"
                            width="3"
                            height="8"
                            fill="#233856"
                          />
                        </g>
                      ))
                    ) : type === "SW" || type === "FW" ? (
                      Array.from({ length: type === "SW" ? 14 : 6 }, (_, k) => (
                        <rect
                          key={k}
                          x={31 + (k % 7) * 7}
                          y={3 + Math.floor(k / 7) * 7}
                          width="5"
                          height="5"
                          fill="#04111c"
                          stroke={type === "SW" ? "#59d9ff" : "#ff9465"}
                        />
                      ))
                    ) : (
                      <>
                        <text
                          x="31"
                          y="13"
                          fontWeight="bold"
                          fontSize="11"
                          fill="#c9ddf8"
                        >
                          {type}
                        </text>
                        {[0, 1, 2, 3].map((k) => (
                          <rect
                            key={k}
                            x={60 + k * 4}
                            y="4"
                            width="2"
                            height="10"
                            fill="#7894b9"
                          />
                        ))}
                      </>
                    )}
                  </g>
                  <circle cx="84" cy="9" r="4" fill={lit} />
                </g>
              );
            })}
            <rect x="8" y="134" width="84" height="2" fill={c} opacity=".65" />
          </g>
        </g>
      );
    };
    const w = width / 2,
      h = depth / 2;
    return (
      <g key={i}>
        {box(
          0,
          -0.48,
          0,
          width,
          0.35,
          depth,
          "#11233c",
          "#0e1b33",
          "#182c46",
          "#345273",
        )}
        {box(
          0,
          -0.13,
          0,
          width,
          0.13,
          depth,
          i ? "#211f42" : "#102f46",
          c,
          c,
          c,
        )}
        {Array.from({ length: 13 }, (_, k) => (
          <g key={k}>
            {floor(-w, -h + (k * depth) / 12, w, -h + (k * depth) / 12)}
            {floor(-w + (k * width) / 12, -h, -w + (k * width) / 12, h)}
          </g>
        ))}
        {box(
          0,
          0,
          -h + 0.1,
          width,
          0.65,
          0.2,
          "#486283",
          "#162641",
          "#192d4b",
          c,
        )}
        {box(
          -w + 0.1,
          0,
          0,
          0.2,
          0.65,
          depth,
          "#486283",
          "#172c4b",
          "#192d4b",
          c,
        )}
        {Array.from({ length: cols * 2 }, (_, k) => rack(k))}
        <g
          transform={`translate(${cx + (i === 1 && room === -1 ? 55 : -272)} 15)`}
          {...action(() => focus(room === i ? -1 : i))}
          aria-label={sites[i] + " · " + g.length}
        >
          <rect width="206" height="42" rx="10" fill="#101f37" stroke={c} />
          <text x="16" y="29" fill={c} fontWeight="bold" fontSize="25">
            {sites[i]} · {g.length}
          </text>
          <text x="190" y="28" textAnchor="end" fontSize="19" fill="#ff8897">
            ! {g.filter((v) => v.color === "#ff687b").length}
          </text>
        </g>
      </g>
    );
  });
  const center = room === 0 ? 315 : room === 1 ? 965 : 640;
  const vw = room === -1 ? 1280 : 630;
  const badge = room === -1 ? 640 : center + 140;
  return (
    <div
      style={{
        background: "radial-gradient(ellipse at 50% 54%,#132944,#060e20 75%)",
        borderRadius: 14,
        border: "1px solid #28415c",
        overflow: "hidden",
      }}
    >
      <div className="kv-top" style={{ padding: "0 10px" }}>
        {[-1, 0, 1].map((i) => (
          <button key={i} aria-pressed={room === i} onClick={() => focus(i)}>
            {sites[i] || t("Both rooms", u.allSites)}
          </button>
        ))}
        <button
          aria-label={t("Rotate", u.turn)}
          onClick={() => turn(angle === 25 ? 15 : angle === 15 ? 32 : 25)}
        >
          ↻ {angle}°
        </button>
        <button
          aria-label={t("Zoom in", u.zoom)}
          onClick={() => scale(Math.min(2.5, zoom + 0.5))}
        >
          ＋
        </button>
        <button
          aria-label={t("Zoom out", u.out)}
          onClick={() => scale(Math.max(1, zoom - 0.5))}
        >
          −
        </button>
        <button
          title={t("Reset view", u.home)}
          onClick={() => {
            turn(25);
            scale(1);
            focus(-1);
            d.select("");
          }}
        >
          ⟲
        </button>
      </div>
      <div style={{ overflow: "auto", maxHeight: 680 }}>
        <svg
          role="group"
          aria-label={t("3D rooms", u.view3)}
          viewBox={`${center - vw / 2} 0 ${vw} 565`}
          style={{
            display: "block",
            width: zoom * 100 + "%",
            minWidth: 350 * zoom,
            fontFamily: "system-ui,sans-serif",
          }}
        >
          <defs>
            <linearGradient id="kvCap" x2="0.8" y2="1">
              <stop stopColor="#7797bb" />
              <stop offset="1" stopColor="#324968" />
            </linearGradient>
            <radialGradient id="kvHalo">
              <stop stopColor={signal} stopOpacity=".5" />
              <stop offset="1" stopColor={signal} stopOpacity="0" />
            </radialGradient>
          </defs>
          {panels.map((p, i) => (room === -1 || i === room ? p : null))}
          {room === -1 && (
            <g pointerEvents="none">
              <ellipse cx="640" cy="310" rx="85" ry="66" fill="url(#kvHalo)" />
              {[0, 1, 2].map((n) => (
                <ellipse
                  key={n}
                  cx="640"
                  cy={322 - n * 6}
                  rx={47 - n * 4}
                  ry="17"
                  fill="#112442"
                  stroke={signal}
                  strokeWidth="2"
                />
              ))}
              <path
                d="M607 310L624 253H656L673 310Z"
                fill={signal}
                opacity=".14"
              />
              <g transform="translate(640 254)">
                <rect
                  x="-19"
                  y="17"
                  width="38"
                  height="27"
                  rx="12"
                  fill="#bcdaef"
                  stroke={signal}
                  strokeWidth="3"
                />
                <rect
                  x="-30"
                  y="-26"
                  width="60"
                  height="45"
                  rx="17"
                  fill="#d3edff"
                  stroke={signal}
                  strokeWidth="3"
                />
                <rect
                  x="-25"
                  y="-18"
                  width="50"
                  height="29"
                  rx="13"
                  fill="#102543"
                />
                {[-10, 10].map((x) => (
                  <rect
                    key={x}
                    x={x - 3}
                    y="-10"
                    width="6"
                    height="13"
                    rx="3"
                    fill={signal}
                  />
                ))}
                <circle cy="31" r="6" fill="#164a69" />
              </g>
              <text
                x="640"
                y="375"
                textAnchor="middle"
                fill={signal}
                fontSize="21"
                fontWeight="bold"
              >
                {agentName}
              </text>
            </g>
          )}
          {d.links.map(([a, b]) => {
            const p = loc.get(a),
              q = loc.get(b);
            if (
              !p ||
              !q ||
              (room !== -1 &&
                !groups[room].some((v) => v.id === a || v.id === b))
            )
              return null;
            const match = d.peer === a || d.peer === b;
            const curve = `M${p} Q${(p[0] + q[0]) / 2} ${Math.max(66, Math.min(p[1], q[1]) - Math.min(190, Math.abs(q[0] - p[0]) * 0.24 + 58))} ${q}`;
            const run = () => d.select(d.id || a, d.id === b ? a : b);
            return (
              <g
                key={a + b}
                {...action(run)}
                aria-label={
                  d.devices.find((v) => v.id === a)?.name +
                  " ↔ " +
                  d.devices.find((v) => v.id === b)?.name
                }
              >
                <path
                  d={curve}
                  fill="none"
                  stroke="#63dfff"
                  strokeWidth={match ? 6 : 3}
                  opacity={d.id ? 0.18 : 0.04}
                  pointerEvents="none"
                />
                <path
                  pointerEvents="stroke"
                  fill="none"
                  stroke="transparent"
                  strokeWidth="5"
                  d={curve}
                />
                <path
                  className="rim"
                  d={curve}
                  fill="none"
                  stroke={match ? "white" : "#6ee1ff"}
                  strokeWidth={match ? 3 : d.id ? 2 : 1.3}
                  opacity={match ? 1 : d.id ? 0.78 : 0.32}
                />
              </g>
            );
          })}
          {d.faults.map((f) => {
            const p = loc.get(f.src),
              q = loc.get(f.dst);
            if (
              !p ||
              !q ||
              (room !== -1 && !groups[room].some((v) => v.id === f.src))
            )
              return null;
            const side = f.node === "A" ? 1 : -1;
            const x =
              side === 1
                ? Math.max(p[0], q[0]) + 70
                : Math.min(p[0], q[0]) - 132;
            const y = Math.max(91, Math.min(p[1], q[1]) - 54);
            const curve = `M${p} Q${x} ${p[1]} ${x} ${y} Q${x + side * 29} ${q[1] - 22} ${q}`;
            return (
              <g
                key={f.key}
                {...action(() => d.openFault(f.key))}
                aria-label={f.label}
              >
                <title>{f.label}</title>
                <path
                  d={curve}
                  stroke="#ff304f"
                  strokeWidth="12"
                  opacity=".22"
                  fill="none"
                />
                <path
                  className="rim"
                  d={curve}
                  stroke="#ff516b"
                  strokeWidth="4"
                  fill="none"
                />
                {[p, q].map(([xx, yy], i) => (
                  <circle
                    key={i}
                    cx={xx}
                    cy={yy}
                    r="4"
                    fill="#ffd6dc"
                    stroke="#ff304f"
                    strokeWidth="2"
                  />
                ))}
                <rect
                  x={x - 37}
                  y={y - 14}
                  width="74"
                  height="28"
                  rx="8"
                  stroke="#ff8997"
                  fill="#8d1934"
                />
                <text
                  x={x}
                  y={y + 6}
                  fill="white"
                  fontSize="17"
                  fontWeight="bold"
                  textAnchor="middle"
                >
                  ! {f.node} · {f.port}
                </text>
              </g>
            );
          })}
          <g transform={`translate(${badge} 12)`} pointerEvents="none">
            <rect
              x="-130"
              width="260"
              height="60"
              rx="11"
              fill="#101f37"
              stroke={signal}
            />
            <text
              textAnchor="middle"
              y="24"
              fill={signal}
              fontWeight="bold"
              fontSize="18"
            >
              {agentName} · {state}
            </text>
            <text textAnchor="middle" y="46" fill="#c5dcfa" fontSize="16">
              PROD + DRC · {ai?.metricValue ?? "—"} {t("matches", u.matched)}
            </text>
          </g>
        </svg>
      </div>
      <div
        style={{
          padding: "10px 16px",
          minHeight: 42,
          background: "#10213b",
          color: active?.color || "#bed4f4",
        }}
      >
        {active
          ? status(active)
          : t("Select a device. Cabinets are logical groups.", u.hint3)}
      </div>
    </div>
  );
}
export function mountHall(el: HTMLElement, get: Get) {
  const root = createRoot(el);
  return {
    update: (data: Props) => root.render(<Hall data={data} get={get} />),
    dispose: () => queueMicrotask(() => root.unmount()),
  };
}
