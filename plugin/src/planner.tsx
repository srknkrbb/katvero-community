import { CatalogEditor, Face, useCatalog } from "./panels";
import { matchPanel, Panel } from "./panelMatch";
import { panelStyle } from "./workspaceStyle";
import * as React from "react";
import { officeAPI } from "./assistant";
import {
  Device,
  Rack,
  Plan,
  tree,
  flatten,
  Focus,
  same,
  Location,
} from "./infrastructure";
import { Tree } from "./tree";
import { collect } from "./evidence";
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
export function Planner({
  customer,
  onSaved,
  openCustomer,
  focus,
  choose,
  ask,
}: {
  customer?: string;
  onSaved?: (p: Plan, n: string) => void;
  openCustomer?: (p: Plan, n: string) => void;
  focus?: Focus;
  choose: (f: Focus | undefined) => void;
  ask: () => void;
}) {
  const [location, locate] = React.useState<Location>(
    focus || { ci: 0, si: -1, ri: -1, di: -1, service: "" },
  );
  const { ci, si, ri, di, service } = location;
  const [observed, discover] = React.useState<string[]>([]);
  React.useEffect(() => {
    if (customer) return;
    void collect(15).then((s) =>
      discover(
        [
          ...new Set([...(s.up || []), ...(s.logs || [])].map((x) => x.name)),
        ].filter((t) => /^[a-zA-Z0-9_.:\[\]-]{1,160}$/.test(t)),
      ),
    );
  }, []);

  const catalog = useCatalog(),
    items = catalog.list?.Items || [];
  const whole = React.useRef<Plan | undefined>(undefined);
  const [plan, set] = React.useState<Plan>();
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
        whole.current = p;
        set(
          customer
            ? {
                Revision: p.Revision,
                Customers: p.Customers.filter(
                  (c: Plan["Customers"][number]) => c.Name === customer,
                ),
              }
            : p,
        );
        show("");
      })
      .catch(() => show("Cannot read plans. Reload to retry."));
  }, []);
  React.useEffect(() => {
    if (plan) choose(flatten(tree(plan)).find((x) => same(x, location)));
  }, [plan, location, choose]);
  if (!plan) return <p>{message}</p>;
  const c = plan.Customers[ci],
    site = c?.Datacenters[si],
    r = site?.Racks[ri],
    d = r?.Devices[di] || blank;
  const nodes = tree(plan),
    current = flatten(nodes).find((x) => same(x, location));
  const descendants = (branches: typeof nodes): typeof nodes =>
    branches.flatMap((b) => [b, ...descendants(b.children)]);
  const children =
    descendants(nodes).find((n) => same(n.focus, location))?.children || [];
  const taken = new Set(nodes.flatMap((b) => b.focus.targets));
  const free = observed.filter(
    (t) =>
      !taken.has(t) &&
      (!t.startsWith("kvc:") || t.startsWith("kvc:" + c?.GrafanaOrg + ":")),
  );

  async function save(p: Plan, next: () => void) {
    wait(true);
    show("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          customer
            ? {
                Revision: p.Revision,
                Customers: whole.current!.Customers.map((c) =>
                  c.Name === customer ? p.Customers[0] : c,
                ),
              }
            : p,
        ),
        mode: "same-origin",
      });
      if (!res.ok) {
        show(
          res.status === 409
            ? "Plan changed or target reserved for another organization. Reload and check ownership."
            : "Check names, host, U positions and bindings. Unlink a service before renaming or removing it.",
        );
        return;
      }
      const saved = await res.json();
      whole.current = saved;
      set(
        customer ? { Revision: saved.Revision, Customers: p.Customers } : saved,
      );
      onSaved?.(saved, p.Customers[ci]?.Name || "");
      choose(undefined);
      next();
      show("Plan saved");
    } catch {
      show("Save could not be confirmed. Reload to verify.");
    } finally {
      wait(false);
    }
  }
  function select(i: number, j = -1) {
    locate({ ci: i, si: j, ri: -1, di: -1, service: "" });
    show("");
  }
  function device(di: number) {
    locate({ ...location, di, service: "" });
  }
  function form(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!plan || busy) return;
    const f = new FormData(e.currentTarget),
      value = (k: string) => String(f.get(k) || "").trim();
    const p = structuredClone(plan),
      list = p.Customers,
      sites = list[ci]?.Datacenters,
      group = sites?.[si]?.Racks,
      cab = group?.[ri];
    const action = value("action"),
      Name = value("name");
    if (action === "customer") {
      list.push({ Name, Datacenters: [] });
      void save(p, () => select(list.length - 1));
    }
    if (action === "organization") {
      list[ci].GrafanaOrg = Number(value("organization"));
      void save(p, () => select(ci));
    }
    if (action === "rename") {
      list[ci].Name = Name;
      void save(p, () => select(ci));
    }
    if (action === "site") {
      sites.push({ Name, Racks: [] });
      void save(p, () => select(ci, sites.length - 1));
    }
    if (action === "siteName") {
      sites[si].Name = Name;
      void save(p, () => select(ci, si));
    }
    if (action === "bind" || action === "unlink") {
      const item = cab.Devices[di];
      item.Bindings = (item.Bindings || []).filter(
        (b) => b.Instance !== value("target"),
      );
      if (action === "bind")
        item.Bindings.push({ Service: service, Instance: value("target") });
      void save(p, () => {});
    }
    if (action === "rack") {
      group.push({ Name, Height: Number(value("height")), Devices: [] });
      void save(p, () =>
        locate({ ci, si, ri: group.length - 1, di: -1, service: "" }),
      );
    }
    if (action === "unit") {
      const Kind = value("kind"),
        vm = Kind === "VM";
      if (d.Name !== Name && d.Kind === "Server")
        for (const vm of cab.Devices)
          if (vm.Parent === d.Name) vm.Parent = Name;
      const item = {
        Bindings: d.Bindings || [],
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
      void save(p, () => device(di < 0 ? cab.Devices.length - 1 : di));
    }
  }
  return (
    <div className="kwbody kplan">
      <style>{panelStyle}</style>
      <div className="infLayout">
        <aside className="infTree">
          <h3>Explorer</h3>
          <small>Numbers show linked targets</small>
          <Tree
            nodes={nodes}
            current={current}
            select={(n) => {
              locate(n);
              choose(n);
              show("");
            }}
          />
          <details>
            <summary>Unassigned targets ({free.length})</summary>
            {free.map((t) => (
              <p key={t}>{t}</p>
            ))}
          </details>
          {!customer && (
            <form onSubmit={form}>
              <input type="hidden" name="action" value="customer" />
              <input
                aria-label="Customer name"
                name="name"
                required
                placeholder="Customer name"
              />
              <button disabled={busy}>Add customer</button>
            </form>
          )}
          {!customer && c && openCustomer && (
            <button onClick={() => openCustomer(plan, c.Name)}>
              Open customer
            </button>
          )}
        </aside>
        <section>
          {current ? (
            <div className="infScope">
              <b>{current.path}</b>
              <span>
                {current.level} · {current.targets.length} linked
              </span>
              <button
                disabled={busy}
                onClick={() => {
                  choose(current);
                  ask();
                }}
              >
                Ask about scope
              </button>
            </div>
          ) : (
            <p>Select a customer or add one to begin.</p>
          )}
          {children.length > 0 && di < 0 && !r && (
            <div
              style={{
                display: "flex",
                gap: 8,
                flexWrap: "wrap",
                marginBottom: 12,
              }}
            >
              {children.map((b, i) => (
                <button key={i} onClick={() => locate(b.focus)}>
                  <small>{b.focus.level}</small>
                  <br />
                  <strong>{b.label}</strong>
                  <br />
                  {b.focus.targets.length} linked
                </button>
              ))}
            </div>
          )}
          <fieldset
            disabled={busy}
            key={[plan.Revision, ci, si, ri, di, service].join(":")}
          >
            {c && (
              <details open={!site}>
                <summary>Manage customer & datacenters</summary>
                <form onSubmit={form}>
                  <input type="hidden" name="action" value="organization" />
                  <label>
                    Customer Grafana org{" "}
                    <input
                      type="number"
                      name="organization"
                      min={2}
                      max={2147483647}
                      placeholder="None"
                      defaultValue={c.GrafanaOrg || ""}
                    />
                  </label>
                  <button>Save access</button>
                  <small>
                    Use a dedicated, provisioned Viewer organization without
                    data sources. Clear the field to revoke. Targets stay
                    reserved for the original organization.
                  </small>
                </form>
                <form onSubmit={form}>
                  <input type="hidden" name="action" value="rename" />
                  <input
                    name="name"
                    required
                    aria-label="Edit customer name"
                    defaultValue={c.Name}
                  />
                  <button>Rename customer</button>
                </form>
                <form onSubmit={form}>
                  <input type="hidden" name="action" value="site" />
                  <input name="name" required placeholder="Datacenter name" />
                  <button>Add datacenter</button>
                </form>
                {site && (
                  <form onSubmit={form}>
                    <input type="hidden" name="action" value="siteName" />
                    <input
                      name="name"
                      required
                      aria-label="Edit datacenter name"
                      defaultValue={site.Name}
                    />
                    <button>Rename datacenter</button>
                  </form>
                )}
              </details>
            )}
            {site && (
              <details open={!r}>
                <summary>Rack planning · {site.Name}</summary>
                <form onSubmit={form}>
                  <input type="hidden" name="action" value="rack" />
                  <input name="name" required placeholder="Rack name" />
                  <label>
                    Height U{" "}
                    <input
                      name="height"
                      type="number"
                      defaultValue={42}
                      min={1}
                      max={52}
                      required
                    />
                  </label>
                  <button>Add rack</button>
                </form>
              </details>
            )}
            <div role="status">{message}</div>
            {current && (
              <p>
                {current.targets.join(" · ") ||
                  "No monitoring targets linked. Select a device, VM or service to link one."}
              </p>
            )}
            {di >= 0 && r && (
              <div>
                <h3>
                  {service || d.Name} · {d.Model}
                </h3>
                {(d.Bindings || [])
                  .filter((b) => b.Service === service)
                  .map((b) => (
                    <form key={b.Instance} onSubmit={form}>
                      <input type="hidden" name="action" value="unlink" />
                      <input type="hidden" name="target" value={b.Instance} />
                      <button>Unlink {b.Instance}</button>
                    </form>
                  ))}
                {free.length > 0 && (
                  <form onSubmit={form}>
                    <input type="hidden" name="action" value="bind" />
                    <select
                      required
                      name="target"
                      aria-label="Monitoring target"
                      defaultValue=""
                    >
                      <option value="">Select an unassigned target</option>
                      {free.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                    <button>Link target</button>
                  </form>
                )}
                <small>
                  Link only verified instance labels. This filters evidence
                  within the shared workspace.
                </small>
              </div>
            )}
            {r && (
              <div className="kpgrid">
                <div>
                  <h4>
                    {site?.Name} / {r.Name} ·{" "}
                    {r.Height - r.Devices.reduce((a, b) => a + b.Size, 0)}U free
                  </h4>
                  <div>
                    <button aria-pressed={!rear} onClick={() => flip(false)}>
                      Front
                    </button>{" "}
                    <button aria-pressed={rear} onClick={() => flip(true)}>
                      Rear
                    </button>{" "}
                    ·{" "}
                    {r.Devices.filter((x) => matchPanel(items, x, rear)).length}{" "}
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
                    style={{
                      gridTemplateRows: "repeat(" + r.Height + ",32px)",
                    }}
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
                                r.Height -
                                v.U -
                                v.Size +
                                2 +
                                " / span " +
                                v.Size,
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
          <CatalogEditor catalog={catalog} />
        </section>
      </div>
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
      <input
        placeholder="Services, comma separated"
        name="services"
        defaultValue={d.Services}
      />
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
