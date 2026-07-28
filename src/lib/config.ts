declare global {
  interface Window {
    __RELAY__?: { apiBase?: string };
  }
}

const OVERRIDE_KEY = "relay.apiBase";

/**
 * The backend address is resolved at runtime, never baked into the bundle:
 * one built image has to work in dev, in staging and in the company network,
 * and rebuilding to change a URL is not something Docker should require.
 *
 * Order: a local override set in 设置 → `public/config.js` → same-origin /api.
 * The literal value "mock" runs the app against the in-browser simulator.
 */
export function apiBase(): string {
  const override = localStorage.getItem(OVERRIDE_KEY);
  const raw = (override ?? window.__RELAY__?.apiBase ?? "/api").trim();
  return raw === "mock" ? "mock" : raw.replace(/\/+$/, "");
}

export function isMock(): boolean {
  return apiBase() === "mock";
}

export function setApiBase(value: string | null): void {
  const clean = value?.trim();
  if (clean) localStorage.setItem(OVERRIDE_KEY, clean);
  else localStorage.removeItem(OVERRIDE_KEY);
}

export function configuredDefault(): string {
  return window.__RELAY__?.apiBase ?? "/api";
}

export function hasOverride(): boolean {
  return localStorage.getItem(OVERRIDE_KEY) !== null;
}
