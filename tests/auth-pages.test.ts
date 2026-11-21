/**
 * Sign-in UI (DESIGN.md §3): the header's "Sign out" item appears only when the layout says sign-in is on (a server
 * boolean), /login and /setup render no navigation header, the login form is one labelled password field with a
 * submit button, and /setup lists environment variable NAMES only (never a value). The root layout computes the
 * boolean from SDR_PASSWORD without importing anything a browser bundle cannot load. Throwaway test values only.
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { tsxRenderer } from "./workflow-render-tsx";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const header = (props: Record<string, unknown>) => tsxRenderer("src/components/shell/AppHeader.tsx")("AppHeader", props);

const KEYS = [
  "SDR_PASSWORD",
  "VERCEL",
  "VERCEL_ENV",
  "VERCEL_URL",
  "VERCEL_BRANCH_URL",
  "VERCEL_PROJECT_PRODUCTION_URL",
  "TURSO_AUTH_TOKEN",
  "TURSO_DATABASE_URL",
  "ANTHROPIC_API_KEY",
  "CRON_SECRET",
  "SDR_SESSION_SECRET",
  "APOLLO_API_KEY",
];
const clearEnv = () => {
  for (const k of KEYS) delete process.env[k];
};
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("header Sign out", () => {
  it("is absent by default (sign-in off: the header is unchanged)", () => {
    const html = header({ currentPath: "/calls" });
    expect(html).not.toContain("Sign out");
    expect(html).toContain('aria-label="More: Handoffs, Pilot metrics, Settings"');
  });

  it("appears in the wide utilities and at the end of the More menu when sign-in is on", () => {
    const html = header({ currentPath: "/calls", signOut: true });
    const utils = html.slice(html.indexOf('aria-label="Utilities"'), html.indexOf("</nav>", html.indexOf('aria-label="Utilities"')));
    expect(utils).toMatch(/<button type="button" class="util-link [^"]+">(<svg.*?<\/svg>)?Sign out<\/button>/s);
    const menu = html.slice(html.indexOf('class="header-more-menu"'));
    expect(menu).toMatch(/<a [^>]*href="\/settings"[^>]*>.*?<\/a><button type="button" class="[^"]+">(<svg.*?<\/svg>)?Sign out<\/button>/s);
    expect(html).toContain('aria-label="More: Handoffs, Pilot metrics, Settings, Sign out"');
    // It is a button (POST), never a link a prefetch could follow.
    expect(html).not.toMatch(/<a [^>]*>[^<]*Sign out/);
  });

  it("renders no navigation header on /login and /setup", () => {
    for (const p of ["/login", "/login/", "/setup"]) expect(header({ currentPath: p, signOut: true }), p).toBe("");
    expect(header({ currentPath: "/loginx" })).toContain("app-header");
  });

  it("the root layout passes a server boolean from SDR_PASSWORD (never the password) and imports nothing server-only", () => {
    const layout = read("src/app/layout.tsx");
    expect(layout).toMatch(/<AppHeader signOut=\{passwordConfigured\(\)\} \/>/);
    expect(layout).toContain('from "@/lib/auth/env"');
    const env = read("src/lib/auth/env.ts");
    expect(env).not.toMatch(/^import\b/m); // nothing at all: no server-only marker, no node:crypto
    expect(env).toMatch(/typeof process !== "undefined"/);
  });
});

describe("login form", () => {
  it("is one labelled password field and a submit button (Enter submits the form)", () => {
    const html = tsxRenderer("src/app/login/LoginForm.tsx")("LoginForm", { next: "/calls" });
    expect(html.match(/<input /g)?.length).toBe(1);
    expect(html).toMatch(/<label for="sdr-password">Password<\/label>/);
    expect(html).toMatch(/<input[^>]*id="sdr-password"[^>]*type="password"/);
    expect(html).toMatch(/autoComplete="current-password"|autocomplete="current-password"/);
    expect(html).toMatch(/<button type="submit" class="btn btn-primary btn-lg btn-block">.*Sign in<\/button>/s);
    expect(html).toMatch(/<form [^>]*>/);
  });
});

describe("setup page", () => {
  it("lists the variables by name and never prints a value", () => {
    const secrets = {
      TURSO_AUTH_TOKEN: "test-turso-token-value-zz9",
      TURSO_DATABASE_URL: "libsql://test-db-value-zz9.example",
      ANTHROPIC_API_KEY: "test-anthropic-key-value-zz9",
      CRON_SECRET: "test-cron-secret-value-zz9",
      SDR_SESSION_SECRET: "test-session-secret-value-zz9",
      APOLLO_API_KEY: "test-apollo-key-value-zz9",
    };
    clearEnv();
    process.env.VERCEL = "1";
    Object.assign(process.env, secrets);
    const html = tsxRenderer("src/app/setup/page.tsx")("default", {});
    for (const name of ["SDR_PASSWORD", "SDR_SESSION_SECRET", "TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN", "CRON_SECRET", "ANTHROPIC_API_KEY", "APOLLO_API_KEY"]) {
      expect(html, name).toContain(`<code>${name}</code>`);
    }
    for (const v of Object.values(secrets)) expect(html).not.toContain(v);
    expect(html).toContain("Setup needed");
    expect(html).toContain("Settings → Environment Variables");
    expect(html).toMatch(/redeploy/i);
  });

  const setupHtml = () => tsxRenderer("src/app/setup/page.tsx")("default", {});

  it("on Vercel with only VERCEL_ENV / VERCEL_URL exposed, or a whitespace-only SDR_PASSWORD: still the locked Vercel page", () => {
    for (const env of [{ VERCEL_ENV: "production" }, { VERCEL_URL: "your-project-abc123-your-team.vercel.app" }, { VERCEL: "1", SDR_PASSWORD: "   " }]) {
      clearEnv();
      Object.assign(process.env, env);
      const html = setupHtml();
      const why = JSON.stringify(env);
      expect(html, why).toContain("This deployment stays locked until a sign-in password is set.");
      expect(html, why).toContain("Settings → Environment Variables");
      expect(html, why).toMatch(/Redeploy, then open this address again/);
      expect(html, why).toContain("A blank or spaces-only value counts as not set.");
      expect(html, why).toContain("It is never trimmed, so leave no space at the start or end.");
      expect(html, why).not.toContain("exactly as typed"); // not a promise the .env loader keeps (tests/auth-env-file.test.ts)
      expect(html, why).not.toContain("your-project-abc123");
    }
  });

  it("with a Turso database, no password and no Vercel variable: both places (this computer or Vercel), names only", () => {
    // The server cannot tell this computer from a Vercel deployment that does not expose Vercel's system variables.
    clearEnv();
    process.env.TURSO_DATABASE_URL = "libsql://test-db-value-zz9.example";
    process.env.TURSO_AUTH_TOKEN = "test-turso-token-value-zz9";
    const html = setupHtml();
    expect(html).toContain("Setup needed");
    expect(html).toContain("uses a shared Turso database (<code>TURSO_DATABASE_URL</code> is set), so it stays locked");
    expect(html).toMatch(/Add <code>SDR_PASSWORD<\/code>, the password the team will type: on this computer to <code>\.env\.local<\/code>; on Vercel in the\s+project(?:&#x27;|')s Settings → Environment Variables/);
    expect(html).toContain("Restart the app on this computer, or redeploy on Vercel.");
    expect(html).toMatch(/On this computer, to work on its own database without a password instead, remove <code>TURSO_DATABASE_URL<\/code>/);
    expect(html).toContain("<code>SDR_SESSION_SECRET</code>");
    // The .env.local rule for the password (Next's .env loader changes unquoted edge spaces, # and $).
    expect(html).toMatch(/In <code>\.env\.local<\/code>, put it in double\s+quotes and leave out <code>\$<\/code>, <code>\\<\/code> and <code>&quot;<\/code>/);
    expect(html).not.toContain("exactly as typed");
    expect(html).not.toContain("test-db-value-zz9");
    expect(html).not.toContain("test-turso-token-value-zz9");
  });

  it("locally without a password or hosting variable: says sign-in is off and links to the workbench (unchanged default)", () => {
    for (const env of [{}, { SDR_PASSWORD: "  " }, { VERCEL: "", VERCEL_ENV: "", TURSO_DATABASE_URL: "" }]) {
      clearEnv();
      Object.assign(process.env, env);
      const html = setupHtml();
      const why = JSON.stringify(env);
      expect(html, why).toContain("Sign-in is off on this computer");
      expect(html, why).toContain('<a href="/">Open the workbench</a>');
      expect(html, why).not.toContain("stays locked until a sign-in password is set.");
    }
  });
});
