/**
 * Test helper (not a test): render a .tsx component to static HTML.
 *
 * vitest.config.ts inherits tsconfig's `"jsx": "preserve"`, so Vite cannot import .tsx files in tests. This helper
 * compiles the component on the fly with esbuild (installed with tsx/vite) to CommonJS with the automatic JSX
 * runtime, resolves react / next / lucide-react from the project's node_modules, and renders it with
 * react-dom/server inside the same module graph. CSS modules compile to local class names; nothing touches ./data.
 */
import { buildSync } from "esbuild";
import { createRequire } from "node:module";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const EXTERNAL = ["react", "react/*", "react-dom", "react-dom/*", "next", "next/*", "lucide-react", "server-only"];

type Render = (exportName: string, props?: Record<string, unknown>) => string;

const cache = new Map<string, Render>();

export function tsxRenderer(relPath: string): Render {
  const hit = cache.get(relPath);
  if (hit) return hit;
  const abs = path.join(ROOT, relPath).replace(/\\/g, "/");
  const entry = `
    import { createElement } from "react";
    import { renderToStaticMarkup } from "react-dom/server";
    import * as M from ${JSON.stringify(abs)};
    export function render(name, props) {
      const C = M[name];
      if (typeof C !== "function") throw new Error("No component export " + name);
      return renderToStaticMarkup(createElement(C, props ?? {}));
    }
  `;
  const result = buildSync({
    stdin: { contents: entry, resolveDir: ROOT, loader: "tsx", sourcefile: "render-entry.tsx" },
    bundle: true,
    platform: "node",
    format: "cjs",
    jsx: "automatic",
    write: false,
    outdir: path.join(ROOT, ".tsx-render"), // virtual; write:false keeps everything in memory
    loader: { ".module.css": "local-css", ".css": "empty" },
    external: EXTERNAL,
    tsconfig: path.join(ROOT, "tsconfig.json"),
    logLevel: "silent",
  });
  const js = result.outputFiles.find((f) => f.path.endsWith(".js"));
  if (!js) throw new Error("esbuild produced no JavaScript for " + relPath);
  const mod: { exports: { render?: Render } } = { exports: {} };
  const req = createRequire(path.join(ROOT, "package.json"));
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  new Function("module", "exports", "require", "__filename", "__dirname", js.text)(mod, mod.exports, req, abs, path.dirname(abs));
  const render = mod.exports.render;
  if (!render) throw new Error("render() missing from compiled bundle");
  cache.set(relPath, render);
  return render;
}
