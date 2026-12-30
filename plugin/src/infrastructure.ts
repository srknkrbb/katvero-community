export type Binding = { Service: string; Instance: string };
export type Device = {
  HardwareRevision?: string;
  Name: string;
  Kind: string;
  Model: string;
  Services: string;
  U: number;
  Size: number;
  Parent: string;
  Bindings?: Binding[];
};
export type Rack = { Name: string; Height: number; Devices: Device[] };
export type DC = { Name: string; Racks: Rack[] };
export type Plan = {
  Revision: number;
  Customers: {
    Networks?: { CIDR: string; Collector: string }[];
    Interval?: number;
    GrafanaOrg?: number;
    Name: string;
    Datacenters: DC[];
  }[];
};
export type Location = {
  ci: number;
  si: number;
  ri: number;
  di: number;
  service: string;
};
export type Focus = Location & {
  revision: number;
  path: string;
  targets: string[];
  level: string;
};
export type Branch = { focus: Focus; label: string; children: Branch[] };
export function tree(p: Plan): Branch[] {
  function branch(
    pos: number[],
    label: string,
    level: string,
    parent: string[],
    children: Branch[],
    own: string[] = [],
    service = "",
  ): Branch {
    const [ci, si = -1, ri = -1, di = -1] = pos;
    const targets = [...own, ...children.flatMap((b) => b.focus.targets)];
    return {
      label,
      children,
      focus: {
        ci,
        si,
        ri,
        di,
        service,
        path: [...parent, label].join(" / "),
        level,
        revision: p.Revision,
        targets,
      },
    };
  }
  return p.Customers.map((c, i) =>
    branch(
      [i],
      c.Name,
      "Customer",
      [],
      c.Datacenters.map((s, j) =>
        branch(
          [i, j],
          s.Name,
          "Datacenter",
          [c.Name],
          s.Racks.map((r, k) => {
            const path = [c.Name, s.Name, r.Name];
            function node(d: Device, l: number, parents: string[]): Branch {
              const pos = [i, j, k, l],
                links = (service: string) =>
                  (d.Bindings || [])
                    .filter((b) => b.Service === service)
                    .map((b) => b.Instance);
              const names = [
                ...new Set(
                  d.Services.split(",")
                    .map((v) => v.trim())
                    .filter(Boolean),
                ),
              ];
              const next = [...parents, d.Name];
              const vms =
                d.Kind === "Server"
                  ? r.Devices.flatMap((vm, m) =>
                      vm.Kind === "VM" && vm.Parent === d.Name
                        ? [node(vm, m, next)]
                        : [],
                    )
                  : [];
              const services = names.map((n) =>
                branch(pos, n, "Service", next, [], links(n), n),
              );
              return branch(
                pos,
                d.Name,
                d.Kind === "VM" ? "VM" : "Device",
                parents,
                [...vms, ...services],
                links(""),
              );
            }
            return branch(
              [i, j, k],
              r.Name,
              "Rack",
              path.slice(0, -1),
              r.Devices.flatMap((d, l) =>
                d.Kind === "VM" ? [] : [node(d, l, path)],
              ),
            );
          }),
        ),
      ),
    ),
  );
}
export function flatten(nodes: Branch[]): Focus[] {
  return nodes.flatMap((b) => [b.focus, ...flatten(b.children)]);
}
export function same(a: Location, b: Location) {
  return (
    a.ci === b.ci &&
    a.si === b.si &&
    a.ri === b.ri &&
    a.di === b.di &&
    a.service === b.service
  );
}
