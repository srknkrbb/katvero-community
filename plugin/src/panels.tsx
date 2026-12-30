import * as React from "react";
import { officeAPI } from "./assistant";
import { Panel, Hardware, matchPanel } from "./panelMatch";
type Catalog = { Version: number; Items: Panel[] };
const endpoint = officeAPI + "panels";
export function useCatalog() {
  const [list, set] = React.useState<Catalog>(),
    [message, show] = React.useState("Loading catalog…"),
    [busy, wait] = React.useState(false);
  React.useEffect(() => {
    let active = true;
    fetch(endpoint, { cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((l) => {
        if (active) {
          set(l);
          show("");
        }
      })
      .catch(() => show("Catalog offline · using schematics"));
    return () => {
      active = false;
    };
  }, []);
  async function update(Item: Panel, Remove = false) {
    if (!list || busy) return;
    wait(true);
    try {
      const r = await fetch(endpoint, {
        method: "POST",
        mode: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ Item, Version: list.Version, Remove }),
      });
      if (!r.ok) {
        show(
          r.status === 409
            ? "Duplicate panel or stale version. Reload to check the catalog."
            : r.status === 413
              ? "Catalog size limit reached."
              : "Check image dimensions, attribution and source. Try a smaller image.",
        );
        return;
      }
      set(await r.json());
      show(
        Remove
          ? "Panel removed. Rack positions retained."
          : "Panel saved. Exact matches updated.",
      );
    } catch {
      show("Could not confirm the change. Reload to check.");
    } finally {
      wait(false);
    }
  }
  return { list, message, show, busy, update };
}
const photo = (p: Panel) => "data:image/jpeg;base64," + p.Photo;
export function CatalogEditor({
  catalog,
}: {
  catalog: ReturnType<typeof useCatalog>;
}) {
  const { list, message, show, busy, update } = catalog;
  const [vendor, brand] = React.useState(""),
    [model, set] = React.useState(""),
    [side, choose] = React.useState("Front"),
    [term, search] = React.useState("");
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget),
      field = (n: string) => String(data.get(n) || "").trim();
    const file = data.get("photo") as File;
    if (
      file.size > 480000 ||
      !["image/png", "image/jpeg"].includes(file.type)
    ) {
      show("Select a PNG or JPEG up to 480 KB.");
      return;
    }
    try {
      const reader = new FileReader();
      reader.onload = () =>
        void update({
          Vendor: vendor.trim(),
          Model: model.trim(),
          Revision: field("revision"),
          Units: Number(field("units")),
          Kind: field("kind"),
          Side: side,
          Source: field("source"),
          Credit: field("credit"),
          License: field("license"),
          Approved: field("approved") === "on",
          Photo: String(reader.result).split(",")[1],
        });
      reader.onerror = () => show("Cannot read this file.");
      reader.readAsDataURL(file);
    } catch {
      show("Cannot read this file.");
    }
  }
  return (
    <details className="kpLibrary">
      <summary>Hardware catalog · {list?.Items.length ?? "—"} panels</summary>
      <p>
        Shared across planning customers. Use cropped product images without
        serial numbers, asset tags or site details.
      </p>
      <form onSubmit={submit}>
        <input
          required
          placeholder="Manufacturer"
          value={vendor}
          onChange={(e) => brand(e.target.value)}
        />
        <input
          required
          placeholder="Model"
          value={model}
          onChange={(e) => set(e.target.value)}
        />
        <input required name="revision" placeholder="Hardware revision" />
        <select aria-label="Panel type" name="kind">
          {["Server", "Storage", "Switch"].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <select
          aria-label="Panel side"
          value={side}
          onChange={(e) => choose(e.target.value)}
        >
          <option>Front</option>
          <option>Rear</option>
        </select>
        <label>
          Size U{" "}
          <input
            name="units"
            type="number"
            required
            defaultValue={1}
            min={1}
            max={52}
          />
        </label>
        {vendor.trim() && model.trim() && (
          <a
            href={
              "https://www.google.com/search?tbm=isch&q=" +
              encodeURIComponent(vendor + " " + model + " " + side + " panel")
            }
            target="_blank"
            rel="noopener noreferrer"
          >
            Search public images ↗
          </a>
        )}
        <small style={{ width: "100%" }}>
          Search sends only manufacturer, model and side. Check reuse rights
          before uploading. JPEG or PNG · 480 KB max · 200–4096 px wide.
        </small>
        <input
          key={list?.Version}
          required
          aria-label="Panel image"
          type="file"
          name="photo"
          accept="image/jpeg,image/png"
        />
        <input name="source" required placeholder="HTTPS source or Original" />
        <input name="credit" required placeholder="Creator or owner" />
        <input name="license" required placeholder="License or permission" />
        <label>
          <input name="approved" required type="checkbox" /> I verified the
          model, side and rights to store and display this image.
        </label>
        <button disabled={!list || busy}>Save panel</button>
      </form>
      <div role="status">{message}</div>
      <input
        placeholder="Filter catalog"
        value={term}
        onChange={(e) => search(e.target.value)}
      />
      {list?.Items.filter((p) =>
        [p.Vendor, p.Model, p.Revision, p.Kind, p.Side]
          .join(" ")
          .toLowerCase()
          .includes(term.toLowerCase()),
      ).map((p) => (
        <div
          className="kpPhoto"
          key={
            p.Photo.slice(-16) +
            p.Vendor +
            p.Model +
            p.Side +
            p.Revision +
            p.Kind
          }
        >
          <img alt={p.Model + " " + p.Side} src={photo(p)} />
          <b>
            {p.Vendor} {p.Model} · {p.Revision} · {p.Units}U · {p.Side}
          </b>
          <small>
            {p.Credit} · {p.License} · {p.Source}
          </small>
          <details>
            <summary>Remove from all plans</summary>
            <button disabled={busy} onClick={() => void update(p, true)}>
              Confirm removal
            </button>
          </details>
        </div>
      ))}
    </details>
  );
}
export function Face({
  items,
  d,
  rear,
}: {
  items: Panel[];
  d: Hardware & { Name: string };
  rear: boolean;
}) {
  const p = matchPanel(items, d, rear);
  const [failed, fail] = React.useState("");
  if (p && failed !== p.Photo)
    return (
      <>
        <img
          style={{ width: "100%", height: "100%", objectFit: "contain" }}
          alt={d.Name + " · " + d.Model + " " + p.Side}
          onError={() => fail(p.Photo)}
          src={photo(p)}
        />
        <b className="kpTag">{d.Name}</b>
      </>
    );
  const n = rear ? 4 : d.Kind === "Switch" ? 16 : d.Kind === "Storage" ? 12 : 8;
  return (
    <>
      <div className={"kpFace " + (rear ? "back" : d.Kind)} aria-hidden="true">
        {Array.from({ length: n }, (_, i) => (
          <i key={i} />
        ))}
        <em />
      </div>
      <b className="kpTag">
        {d.Name} · {d.Model}
      </b>
    </>
  );
}
