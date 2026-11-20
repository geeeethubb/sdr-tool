import type { NextConfig } from "next";

/**
 * libsql (the Turso driver, src/lib/db/libsqlCompat.ts) loads its native binary with a dynamic
 * `require(`@libsql/${target}`)` that the build's file tracer cannot follow, so the Linux x64 binary Vercel runs on
 * (`@libsql/linux-x64-gnu`, installed there as an optional dependency) and libsql's own loader files are added to every
 * server route's trace. On Windows/macOS the binary folder does not exist and the glob simply matches nothing.
 */
const LIBSQL_TRACE = ["./node_modules/libsql/**/*", "./node_modules/@neon-rs/load/**/*", "./node_modules/@libsql/linux-x64-gnu/**/*"];

/**
 * The sign-in proxy (src/proxy.ts) also runs on POST /api/import/preview. Whenever a proxy runs, Next buffers the
 * request body for it and hands the route a copy that holds at most `experimental.proxyClientMaxBodySize` bytes
 * (default 10 MB); the rest is dropped without an error (bundled docs: proxyClientMaxBodySize.md). The CRM import takes
 * files up to 20 MB locally, and its route reads requests up to 20 MB + 1 MB of multipart framing
 * (`importMaxRequestBytes("local")` in src/lib/hosting.ts; tests/vercel-config.test.ts checks this limit covers it), so
 * the copy must hold that much. On Vercel the platform's 4.5 MB request limit applies first.
 */
const PROXY_BODY_LIMIT_BYTES = 21 * 1024 * 1024;

const nextConfig: NextConfig = {
  // Native modules (better-sqlite3, libsql) and exceljs are loaded with Node's require, never bundled.
  serverExternalPackages: ["better-sqlite3", "libsql", "exceljs"],
  // Keys are route globs ("/**" = every route); values are file globs from the project root (bundled docs: output.md).
  outputFileTracingIncludes: { "/**": LIBSQL_TRACE },
  experimental: { proxyClientMaxBodySize: PROXY_BODY_LIMIT_BYTES },
  poweredByHeader: false,
  reactStrictMode: true,
};

export default nextConfig;
