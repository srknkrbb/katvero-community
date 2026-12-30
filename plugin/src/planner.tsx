import { CatalogEditor, Face, useCatalog } from "./panels";
import { matchPanel, Panel } from "./panelMatch";
import { panelStyle } from "./workspaceStyle";
import * as React from "react";
import { officeAPI } from "./assistant";
type Device = {
  HardwareRevision?: string;
  Name: string;
  Kind: string;
  Model: string;
  Services: string;
  U: number;
  Size: number;
  Parent: string;
};
type Rack = { Name: string; Height: number; Devices: Device[] };
type Plan = { Revision: number; Customers: { Name: string; Racks: Rack[] }[] };
const blank: Device = {
  Name: "",
  Kind: "Server",
  Model: "",
  Services: "",
  U: 1,
  Size: 1,
  Parent: "",
};
const url = officeAPI + "planning";
export function Planner() {
  const catalog = useCatalog(),
    items = catalog.list?.Items || [];
  const [plan, set] = React.useState<Plan>();
  const [ci, customer] = React.useState(0),
    [ri, rack] = React.useState(0),
    [di, device] = React.useState(-1);
  const [rear, flip] = React.useState(false),
    [message, show] = React.useState("Loading plans…"),
    [busy, wait] = React.useState(false);
  React.useEffect(() => {
    fetch(url, { cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((p) => {
        set(p);
        show("");
      })
      .catch(() => show("Cannot read plans. Reload to retry."));
  }, []);
  if (!plan) return <p>{message}</p>;
  const c = plan.Customers[ci],
    r = c?.Racks[ri],
    d = r?.Devices[di] || blank;
  async function save(p: Plan, next: () => void) {
    wait(true);
    show("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(p),
        mode: "same-origin",
      });
      if (!res.ok) {
        show(
          res.status === 409
            ? "Plan changed elsewhere. Reload before editing."
            : "Check unique names, model, host and available rack units. Use letters, numbers and basic punctuation.",
        );
        return;
      }
      set(await res.json());
      next();
      show("Plan saved");
    } catch {
      show("Save could not be confirmed. Reload to verify.");
    } finally {
      wait(false);
    }
  }
  function select(i: number, j = 0) {
    customer(i);
    rack(j);
    device(-1);
    show("");
  }
  function form(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!plan || busy) return;
    const f = new FormData(e.currentTarget),
      value = (k: string) => String(f.get(k) || "").trim();
    const p = structuredClone(plan),
      list = p.Customers,
      group = list[ci]?.Racks,
      cab = group?.[ri];
    const action = value("action"),
      Name = value("name");
    if (action === "customer") {
      list.push({ Name, Racks: [] });
      void save(p, () => select(list.length - 1));
    }
    if (action === "rename") {
      list[ci].Name = Name;
      void save(p, () => select(ci, ri));
    }
    if (action === "rack") {
      group.push({ Name, Height: Number(value("height")), Devices: [] });
      void save(p, () => select(ci, group.length - 1));
    }
    if (action === "unit") {
      const Kind = value("kind"),
        vm = Kind === "VM";
      const item = {
        Name,
        Kind,
        Model: value("model"),
        HardwareRevision: vm ? "" : value("revision"),
        Services: value("services"),
        Parent: vm ? value("parent") : "",
        U: vm ? 0 : Number(value("u")),
        Size: vm ? 0 : Number(value("size")),
      };
      cab.Devices[di < 0 ? cab.Devices.length : di] = item;
      void save(p, () => device(-1));
    }
  }
  const info =
    "Planning only · Monitoring and chat remain in the current Grafana workspace.";
  return (
    <div className="kwbody kplan">
      <style>{panelStyle}</style>
      <p>{info}</p>
      <CatalogEditor catalog={catalog} />
      <fieldset disabled={busy} key={plan.Revision}>
        <form onSubmit={form}>
          <input type="hidden" name="action" value="customer" />
          <input
            aria-label="Customer name"
            name="name"
            required
            placeholder="New customer name"
          />
          <button>Add customer</button>
        </form>
        {c && (
          <form onSubmit={form} key={ci}>
            <select
              aria-label="Customer"
              value={ci}
              onChange={(e) => select(+e.target.value)}
            >
              {plan.Customers.map((x, i) => (
                <option key={i} value={i}>
                  {x.Name}
                </option>
              ))}
            </select>
            <input type="hidden" name="action" value="rename" />
            <input
              name="name"
              aria-label="Edit customer name"
              defaultValue={c.Name}
              required
            />
            <button>Rename customer</button>
          </form>
        )}
        {c && (
          <form onSubmit={form}>
            {r && (
              <select
                aria-label="Rack"
                value={ri}
                onChange={(e) => select(ci, +e.target.value)}
              >
                {c.Racks.map((x, i) => (
                  <option key={i} value={i}>
                    {x.Name} · {x.Height}U
                  </option>
                ))}
              </select>
            )}
            <input type="hidden" name="action" value="rack" />
            <input name="name" required placeholder="Rack name" />
            <label>
              Height U{" "}
              <input
                type="number"
                name="height"
                defaultValue={42}
                min={1}
                max={52}
                required
              />
            </label>
            <button>Add rack</button>
          </form>
        )}
        <div role="status">{message}</div>
        {r && (
          <div className="kpgrid">
            <div>
              <h4>
                {c.Name} / {r.Name} ·{" "}
                {r.Height - r.Devices.reduce((a, b) => a + b.Size, 0)}U free
              </h4>
              <div>
                <button aria-pressed={!rear} onClick={() => flip(false)}>
                  Front
                </button>{" "}
                <button aria-pressed={rear} onClick={() => flip(true)}>
                  Rear
                </button>{" "}
                · {r.Devices.filter((x) => matchPanel(items, x, rear)).length}{" "}
                photos ·{" "}
                {
                  r.Devices.filter(
                    (x) => x.Kind !== "VM" && !matchPanel(items, x, rear),
                  ).length
                }{" "}
                schematics
              </div>
              <div
                className="cabinet"
                style={{ gridTemplateRows: "repeat(" + r.Height + ",32px)" }}
              >
                {Array.from({ length: r.Height }, (_, i) => (
                  <div key={i} style={{ gridRow: i + 1 }}>
                    {r.Height - i}
                  </div>
                ))}
                {r.Devices.map(
                  (v, i) =>
                    v.Kind !== "VM" && (
                      <button
                        type="button"
                        key={i}
                        aria-pressed={di === i}
                        title={v.Model}
                        style={{
                          gridRow:
                            r.Height - v.U - v.Size + 2 + " / span " + v.Size,
                        }}
                        onClick={() => device(i)}
                      >
                        <Face d={v} items={items} rear={rear} />
                      </button>
                    ),
                )}
              </div>
            </div>
            <div>
              <h4>Devices & virtual machines</h4>
              {r.Devices.map((v, i) => (
                <button className="kprow" key={i} onClick={() => device(i)}>
                  {v.Kind === "VM"
                    ? "VM on " + v.Parent
                    : "U" + v.U + " · " + v.Kind}{" "}
                  / {v.Name} · {v.Model} {v.Services && " · " + v.Services}
                </button>
              ))}
              <button onClick={() => device(-1)}>New device</button>
              <DeviceForm
                key={[ci, ri, di].join("-")}
                d={d}
                items={items}
                rack={r}
                form={form}
              />
            </div>
          </div>
        )}
      </fieldset>
    </div>
  );
}
function DeviceForm({
  d,
  items,
  rack,
  form,
}: {
  d: Device;
  items: Panel[];
  rack: Rack;
  form: React.FormEventHandler<HTMLFormElement>;
}) {
  const [kind, set] = React.useState(d.Kind);
  const [model, change] = React.useState(d.Model),
    [revision, rev] = React.useState(d.HardwareRevision || ""),
    [size, resize] = React.useState(String(d.Size || 1));
  const options = items.filter((p) => p.Kind === kind);

  return (
    <form onSubmit={form}>
      <input type="hidden" name="action" value="unit" />
      <select
        name="kind"
        value={kind}
        onChange={(e) => {
          set(e.target.value);
          change("");
          rev("");
        }}
      >
        {["Server", "Switch", "Storage", "VM"].map((k) => (
          <option key={k}>{k}</option>
        ))}
      </select>
      <input
        placeholder="Device name"
        required
        name="name"
        defaultValue={d.Name}
      />
      <input
        placeholder={kind === "VM" ? "Operating system" : "Brand and model"}
        name="model"
        required
        value={model}
        onChange={(e) => {
          change(e.target.value);
          rev("");
        }}
      />
      {kind !== "VM" && (
        <>
          <input
            name="revision"
            placeholder="Hardware revision"
            value={revision}
            onChange={(e) => rev(e.target.value)}
          />
          {options.length > 0 && (
            <select
              aria-label="Choose hardware"
              value=""
              onChange={(e) => {
                if (!e.target.value) return;
                const p = options[Number(e.target.value)];
                change(p.Vendor + " " + p.Model);
                rev(p.Revision);
                resize(String(p.Units));
              }}
            >
              <option value="">Use catalog model…</option>
              {options.map((p, i) => (
                <option key={i} value={i}>
                  {p.Vendor} {p.Model} · {p.Revision} · {p.Units}U · {p.Side}
                </option>
              ))}
            </select>
          )}
        </>
      )}
      <input placeholder="Services" name="services" defaultValue={d.Services} />
      {kind === "VM" ? (
        <select name="parent" required defaultValue={d.Parent}>
          <option value="">Select host</option>
          {rack.Devices.filter((x) => x.Kind === "Server").map((x) => (
            <option key={x.Name}>{x.Name}</option>
          ))}
        </select>
      ) : (
        <>
          <label>
            Bottom U{" "}
            <input
              name="u"
              type="number"
              required
              min={1}
              max={rack.Height}
              defaultValue={d.U || 1}
            />
          </label>
          <label>
            Size U{" "}
            <input
              name="size"
              type="number"
              required
              min={1}
              max={rack.Height}
              value={size}
              onChange={(e) => resize(e.target.value)}
            />
          </label>
        </>
      )}
      <button>Save device</button>
    </form>
  );
}
