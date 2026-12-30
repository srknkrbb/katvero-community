// SPDX-License-Identifier: AGPL-3.0-only
import { officeAPI, Insight } from "./assistant";
import type { Plan } from "./infrastructure";
export async function secondOpinion(
  plan: Plan,
  Purpose: "chat" | "alarm",
  Facts: object,
  alive: () => boolean,
) {
  const Customer = plan.Customers[0].Name;
  const send = async (Consent: string) => {
    const response = await fetch(officeAPI + "remote", {
      method: "POST",
      mode: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        Customer,
        Revision: plan.Revision,
        Purpose,
        Facts,
        Consent,
      }),
      signal: AbortSignal.timeout(29000),
    });
    if (!response.ok)
      throw Error(
        response.status === 403 || response.status === 503
          ? "Cloud requires a dedicated customer organization and configured provider. No automatic retry."
          : "Cloud analysis unavailable. Check scope, consent expiry and data policy.",
      );
    return response.json();
  };
  const p = await send("");
  if (!alive()) return;
  const approved = window.confirm(
    "External data transfer · " +
      Customer +
      "\n\nSend this " +
      Purpose +
      " payload to " +
      p.Host +
      " (" +
      p.Model +
      ") for one request? Data leaves your environment and may be retained by the provider. Cancel to keep it local.\n\n" +
      JSON.stringify(p.Facts, null, 2),
  );
  if (!approved || !alive()) return;
  const result: Insight = await send(p.Ticket);
  return { ...result, Provider: p.Host };
}
