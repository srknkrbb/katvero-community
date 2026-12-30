// SPDX-License-Identifier: AGPL-3.0-only
import * as React from "react";
import type { Plan } from "./infrastructure";
import { officeAPI } from "./assistant";

export function FleetLinks({
  plan,
  org,
  name,
  targets,
  refresh,
}: {
  plan: Plan;
  org: number;
  name: string;
  targets: string[];
  refresh: () => Promise<void>;
}) {
  const [error, warn] = React.useState(""),
    [busy, wait] = React.useState(false);
  const c = plan.Customers.find((v) => v.GrafanaOrg === org);
  if (!c) return null;
  const options = c.Datacenters.flatMap((dc) =>
    dc.Racks.flatMap((r) =>
      r.Devices.flatMap((d) =>
        [
          "",
          ...d.Services.split(",")
            .map((x) => x.trim())
            .filter(Boolean),
        ].map((service) => ({
          device: d,
          service,
          key: JSON.stringify([dc.Name, r.Name, d.Name, service]),
          label: [dc.Name, r.Name, d.Name, service].filter(Boolean).join(" / "),
        })),
      ),
    ),
  );
  const link = async (
    instance: string,
    destination: string,
    revision: number,
  ) => {
    wait(true);
    warn("");
    try {
      const copy: Plan = structuredClone(plan);
      if (copy.Revision !== revision) throw Error();
      const customer = copy.Customers.find((v) => v.GrafanaOrg === org)!;
      let matched = !destination;
      for (const dc of customer.Datacenters)
        for (const rack of dc.Racks)
          for (const d of rack.Devices) {
            d.Bindings = (d.Bindings || []).filter(
              (b) => b.Instance !== instance,
            );
            for (const service of [
              "",
              ...d.Services.split(",")
                .map((v) => v.trim())
                .filter(Boolean),
            ]) {
              if (
                destination ===
                JSON.stringify([dc.Name, rack.Name, d.Name, service])
              ) {
                d.Bindings.push({ Instance: instance, Service: service });
                matched = true;
              }
            }
          }
      if (!matched) throw Error();
      const response = await fetch(officeAPI + "planning", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(copy),
      });
      if (!response.ok) throw Error();
      await refresh();
    } catch {
      warn(
        "Assignment changed or unavailable. Review Infrastructure and retry.",
      );
    } finally {
      wait(false);
    }
  };
  return (
    <details>
      <summary>
        Customer inventory · {targets.length}{" "}
        {targets.length === 1 ? "endpoint" : "endpoints"}
      </summary>
      {!options.length && (
        <p>Create a device under this customer in Infrastructure first.</p>
      )}
      {targets.map((target) => {
        const instance = "kvc:" + org + ":" + name + ":" + target;
        const current = options.find((o) =>
          o.device.Bindings?.some(
            (b) => b.Instance === instance && b.Service === o.service,
          ),
        );
        return (
          <form
            key={instance + plan.Revision}
            className="kvrow"
            onSubmit={(e) => {
              e.preventDefault();
              void link(
                instance,
                String(new FormData(e.currentTarget).get("destination")),
                plan.Revision,
              );
            }}
          >
            <label>
              {target}
              <select
                style={{ maxWidth: 370 }}
                aria-label={"Inventory for " + target}
                name="destination"
                defaultValue={current?.key || ""}
              >
                <option value="">Unassigned</option>
                {options.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <button disabled={busy || !options.length}>Save assignment</button>
          </form>
        );
      })}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
