import * as React from "react";
import { Branch, Focus, same } from "./infrastructure";
export function Tree({
  nodes,
  current,
  select,
}: {
  nodes: Branch[];
  current?: Focus;
  select: (n: Focus) => void;
}) {
  return (
    <ul>
      {nodes.map(({ label, children, focus }, i) => {
        const row = (
          <button
            type="button"
            aria-pressed={!!current && same(current, focus)}
            onClick={() => select(focus)}
          >
            <small>{focus.level}</small>
            <span>{label}</span>
            <strong>{focus.targets.length || "–"}</strong>
          </button>
        );
        return (
          <li key={i}>
            {children.length ? (
              <details open>
                <summary>{row}</summary>
                <Tree nodes={children} current={current} select={select} />
              </details>
            ) : (
              row
            )}
          </li>
        );
      })}
    </ul>
  );
}
export const treeStyle = `
.kw .infLayout{display:grid;grid-template-columns: minmax(245px,26%) minmax(0,1fr);gap:18px;align-items:start}
.kw .infTree{background:#0e1929;border:1px solid #253a52;border-radius:12px;padding:13px 10px;max-height:78vh;overflow:auto}
.kw .infTree ul{list-style:none;margin:0;padding:0}
.kw .infTree ul ul{margin-left:7px;padding-left:6px;border-left:1px solid #29435b}
.kw .infTree summary{cursor:pointer;color:#75d7c3}
.kw .infTree li{margin:4px 0}
.kw .infTree li button{width:calc(100% - 16px);display:inline-grid;grid-template-columns:1fr auto;background:transparent;border:1px solid transparent;text-align:left;vertical-align:middle;padding:5px 8px;overflow-wrap:anywhere}
.kw .infTree li button small{grid-column:1/-1;text-transform:uppercase;letter-spacing:1.2px;font-size:9px}
.kw .infTree li button strong{color:#7cdcc8;padding-left:4px}
.kw .infTree li button[aria-pressed=true]{background:#123338;border-color:#4ebaa8}
.kw .infScope{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:14px 16px;background:#102639;border:1px solid #28506a;color:#a8e6fa;border-radius:10px;margin:12px 0;overflow-wrap:anywhere}
.kw .infScope b{flex:1 1 180px}
.kw .infScope button{background:#16364a;color:#bdeeea;border:1px solid #307076;border-radius:8px;padding:7px 12px}
.kw .infLayout details>summary{cursor:pointer;padding-block:4px}
.kw .infLayout section{min-width:0}
@media(max-width:1000px){.kw .infLayout{grid-template-columns:1fr}.kw .infTree{max-height:320px}}
`;
