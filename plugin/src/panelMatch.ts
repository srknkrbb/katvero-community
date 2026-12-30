export type Hardware = {
  Model: string;
  Kind: string;
  Size: number;
  HardwareRevision?: string;
};
export type Panel = {
  Vendor: string;
  Model: string;
  Revision: string;
  Kind: string;
  Units: number;
  Side: string;
  Source: string;
  Credit: string;
  License: string;
  Photo: string;
  Approved: boolean;
};
const key = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
export function matchPanel(items: Panel[], d: Hardware, rear: boolean) {
  if (!d.HardwareRevision?.trim() || d.Kind === "VM") return;
  const matches = items.filter(
    (p) =>
      p.Approved &&
      p.Kind === d.Kind &&
      p.Side === (rear ? "Rear" : "Front") &&
      p.Units === d.Size &&
      key(p.Vendor + " " + p.Model) === key(d.Model) &&
      key(p.Revision) === key(d.HardwareRevision || ""),
  );
  return matches.length === 1 ? matches[0] : undefined;
}
