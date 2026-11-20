/**
 * Preload (node --require) that lets scratch scripts import the REAL repo modules without editing the repo:
 *  - "@/x"            -> <repo>/src/x   (the repo's tsconfig path alias)
 *  - "better-sqlite3" -> this spike's node_modules/libsql   when SPIKE_DRIVER=libsql (default)
 *                        ./libsql-compat.cjs (libsql + shims)  when SPIKE_DRIVER=libsql-compat
 *                        the repo's own better-sqlite3        when SPIKE_DRIVER=better-sqlite3
 * Works for require() (tsx compiles the repo's .ts to CJS because the repo package.json has no "type").
 */
const Module = require("node:module");
const path = require("node:path");
const REPO = "<repo>";
const driver = process.env.SPIKE_DRIVER || "libsql";
const libsqlPath = driver === "libsql-compat" ? require.resolve("./libsql-compat.cjs") : require.resolve("libsql", { paths: [__dirname] });
const orig = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request === "better-sqlite3" && driver.startsWith("libsql")) return libsqlPath;
  if (request.startsWith("@/")) {
    request = path.join(REPO, "src", request.slice(2));
  }
  return orig.call(this, request, parent, isMain, options);
};
// Same mapping for ESM resolution (in case anything is loaded as ESM).
if (typeof Module.registerHooks === "function") {
  const { pathToFileURL } = require("node:url");
  Module.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "better-sqlite3" && driver.startsWith("libsql")) return { url: pathToFileURL(libsqlPath).href, shortCircuit: true };
      return nextResolve(specifier, context);
    },
  });
}
process.env.SDR_DB_PATH = process.env.SDR_DB_PATH || path.join(__dirname, "out", "never-used.sqlite");
