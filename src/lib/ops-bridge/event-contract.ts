/** Provider-neutral contract. No network calls or persistence. */
export type Provider = "github" | "vercel" | "supabase";
export type EventKind = "push" | "pull_request" | "workflow_run" | "deployment" | "health";
export type EventOutcome = "pending" | "ok" | "attention" | "error" | "unknown";
export type EventIdentity =
  | { provider: "github"; kind: "push" | "pull_request" | "workflow_run"; resourceId: string }
  | { provider: "vercel"; kind: "deployment"; resourceId: string }
  | { provider: "supabase"; kind: "health"; resourceId: string };
export type OpsEventV1 = EventIdentity & {
  version: 1;
  deliveryId: string;
  opsId: string;
  receivedAt: string;
  /** Null when provider time cannot be established. Never substitute receipt time. */
  occurredAt: string | null;
  outcome: EventOutcome;
  signal: string;
};
export type InboxState = "pending" | "processing" | "retry" | "processed" | "review";
export type InboxRecord = {
  event: OpsEventV1;
  state: InboxState;
  attempts: number;
  nextAttemptAt: string | null;
  leaseUntil: string | null;
};
export const MAX_PAYLOAD_BYTES = 1024 * 1024;
export function deliveryKey(provider: Provider, deliveryId: string): string {
  if (!["github", "vercel", "supabase"].includes(provider)) throw new Error("Invalid provider");
  if (typeof deliveryId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(deliveryId) || /\s/.test(deliveryId)) throw new Error("Invalid delivery ID");
  return provider + ":" + deliveryId;
}
/** Unknown/equal timestamps require reconciliation, not blind overwrite. */
export function compareEventTime(incoming: string | null, current: string | null): "newer" | "older" | "reconcile" {
  if (typeof incoming !== "string" || typeof current !== "string" || !incoming || !current) return "reconcile";
  const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
  if (!utc.test(incoming) || !utc.test(current)) return "reconcile";
  const a = Date.parse(incoming), b = Date.parse(current);
  const canonical = (s: string, ms: number) => Number.isFinite(ms) && new Date(ms).toISOString() === (s.includes(".") ? s : s.replace(/Z$/, ".000Z"));
  if (!canonical(incoming, a) || !canonical(current, b)) return "reconcile";
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return "reconcile";
  return a > b ? "newer" : "older";
}
