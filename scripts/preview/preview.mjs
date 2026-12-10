import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import os from "node:os";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { SCENARIOS } from "./scenariosMeta.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const OUT = path.join(HERE, ".out");
const META_PATH = path.join(OUT, "meta.json");
const FALLBACK_CSS = path.join(HERE, "fallback-app.css");

const argv = process.argv.slice(2);
const flagValue = (name) => {
  const idx = argv.indexOf(name);
  return idx > -1 && idx + 1 < argv.length ? argv[idx + 1] : null;
};
const EXPLICIT_PORT = flagValue("--port") !== null;
const PORT = EXPLICIT_PORT ? Number(flagValue("--port")) : 8777;
const ASAR = flagValue("--asar");
const JSON_MODE = argv.includes("--json");
const ONCE = argv.includes("--once");

function log(...args) {
  if (!JSON_MODE) console.log(...args);
}

function asarCandidates() {
  const home = os.homedir();
  switch (process.platform) {
    case "win32":
      return [
        path.join(
          process.env.LOCALAPPDATA ?? path.join(home, "AppData/Local"),
          "Programs/Obsidian/resources/obsidian.asar"
        ),
      ];
    case "darwin":
      return ["/Applications/Obsidian.app/Contents/Resources/obsidian.asar"];
    default:
      return [
        "/opt/Obsidian/resources/obsidian.asar",
        "/usr/lib/obsidian/resources/obsidian.asar",
        "/usr/lib/obsidian/obsidian.asar",
        path.join(home, ".local/share/obsidian/resources/obsidian.asar"),
      ];
  }
}

function readFromAsar(asarPath, name) {
  const fd = fs.openSync(asarPath, "r");
  try {
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    const headerSize = head.readUInt32LE(12);
    const hb = Buffer.alloc(headerSize);
    fs.readSync(fd, hb, 0, headerSize, 16);
    const header = JSON.parse(hb.toString("utf8").replace(/\0+$/, ""));
    const entry = header.files?.[name];
    if (!entry) throw new Error(`${name} is not in asar`);
    const buf = Buffer.alloc(entry.size);
    fs.readSync(fd, buf, 0, entry.size, 16 + headerSize + Number(entry.offset));
    return buf;
  } finally {
    fs.closeSync(fd);
  }
}

let obsidianVersion = "0.0.0";
let asarLoaded = false;

function prepareObsidianAssets() {
  const appCssOut = path.join(OUT, "app.css");
  const enhanceOut = path.join(OUT, "enhance.js");
  const asar = ASAR ?? asarCandidates().find((p) => fs.existsSync(p)) ?? null;

  if (!asar || !fs.existsSync(asar)) {
    obsidianVersion = "0.0.0";
    asarLoaded = false;
    log("[preview] obsidian.asar not found; using fallback-app.css");
    return;
  }

  if (fs.existsSync(META_PATH) && fs.existsSync(appCssOut) && fs.existsSync(enhanceOut)) {
    try {
      const meta = JSON.parse(fs.readFileSync(META_PATH, "utf8"));
      if (meta.asar === asar && typeof meta.obsidianVersion === "string") {
        obsidianVersion = meta.obsidianVersion;
        asarLoaded = true;
        log(`[preview] Using cached Obsidian ${obsidianVersion} assets`);
        return;
      }
    } catch {
      void 0;
    }
  }

  fs.writeFileSync(appCssOut, readFromAsar(asar, "app.css"));
  fs.writeFileSync(enhanceOut, readFromAsar(asar, "enhance.js"));
  obsidianVersion = JSON.parse(readFromAsar(asar, "package.json").toString("utf8")).version;
  asarLoaded = true;
  fs.writeFileSync(META_PATH, JSON.stringify({ asar, obsidianVersion }));
  const kb = (fs.statSync(appCssOut).size / 1024).toFixed(0);
  log(`[preview] Extracted Obsidian ${obsidianVersion} app.css (${kb}KB) from ${asar}`);
}

const sseClients = new Set();

function broadcast(event, data = "") {
  const payload = `event: ${event}\ndata: ${data}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

let buildCount = 0;
let lastBuildMs = 0;
let buildError = null;
let buildStart = 0;

function createBuildContext() {
  const manifestVersion = JSON.parse(
    fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8")
  ).version;

  return esbuild.context({
    absWorkingDir: ROOT,
    entryPoints: [path.join(HERE, "entry.tsx")],
    bundle: true,
    outfile: path.join(OUT, "bundle.js"),
    format: "iife",
    jsx: "automatic",
    target: "es2021",
    sourcemap: "inline",
    alias: {
      react: "preact/compat",
      "react-dom": "preact/compat",
      "react-dom/client": path.resolve(ROOT, "src/shims/reactDomClient.ts"),
      "react/jsx-runtime": "preact/jsx-runtime",
      obsidian: path.join(HERE, "obsidian-stub.ts"),
    },
    define: {
      "process.env.NODE_ENV": '"development"',
      PREVIEW_OBSIDIAN_VERSION: JSON.stringify(obsidianVersion),
      PREVIEW_VERSION: JSON.stringify(manifestVersion),
    },
    logLevel: JSON_MODE ? "silent" : "warning",
    plugins: [
      {
        name: "corvus-preview-reload",
        setup(build) {
          build.onStart(() => {
            buildStart = Date.now();
          });
          build.onEnd((result) => {
            lastBuildMs = Date.now() - buildStart;
            buildCount += 1;
            buildError =
              result.errors.length > 0
                ? result.errors.map((e) => e.text).join("\n")
                : null;
            if (!buildError) {
              if (buildCount > 1) {
                log(`[preview] Rebuilt bundle in ${lastBuildMs}ms`);
                broadcast("reload", String(buildCount));
              }
            } else {
              log(`[preview] Build error: ${buildError}`);
            }
          });
        },
      },
    ],
  });
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function scenarioPayload(baseUrl) {
  return SCENARIOS.map((s) => ({
    id: s.id,
    label: s.label,
    url: `${baseUrl}/?s=${s.id}`,
    agentUrl: `${baseUrl}/?s=${s.id}&agent=1&chrome=0`,
  }));
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": TYPES[".json"],
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(data));
}

function serve(ctx) {
  let boundPort = PORT;
  const server = http.createServer((req, res) => {
    const rel = (req.url ?? "/").split("?")[0];

    if (rel === "/__preview/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      });
      res.write(": connected\n\n");
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }

    if (rel === "/__preview/health") {
      sendJson(res, 200, {
        ok: buildError === null,
        buildCount,
        lastBuildMs,
        buildError,
        asarLoaded,
        obsidianVersion,
      });
      return;
    }

    if (rel === "/__preview/scenarios") {
      const base = `http://127.0.0.1:${boundPort}`;
      sendJson(res, 200, scenarioPayload(base));
      return;
    }

    if (rel === "/app.css" && !asarLoaded) {
      res.writeHead(200, { "Content-Type": TYPES[".css"], "Cache-Control": "no-store" });
      fs.createReadStream(FALLBACK_CSS).pipe(res);
      return;
    }

    if (rel === "/enhance.js" && !asarLoaded) {
      res.writeHead(200, { "Content-Type": TYPES[".js"], "Cache-Control": "no-store" });
      res.end("");
      return;
    }

    const live =
      rel === "/main.css"
        ? path.join(ROOT, "styles/main.css")
        : rel === "/" || rel === "/index.html"
          ? path.join(HERE, "index.html")
          : null;

    const file = live ?? path.join(OUT, rel.replace(/^\/+/, ""));
    if ((!live && !file.startsWith(OUT)) || !fs.existsSync(file)) {
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream",
      "Cache-Control": "no-store",
    });
    fs.createReadStream(file).pipe(res);
  });

  const watchers = [];
  const watchFile = (target, event) => {
    let timer = null;
    try {
      const w = fs.watch(target, () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          broadcast(event, String(Date.now()));
        }, 40);
      });
      watchers.push(w);
    } catch {
      void 0;
    }
  };
  watchFile(path.join(ROOT, "styles/main.css"), "css");
  watchFile(path.join(HERE, "index.html"), "reload");

  const shutdown = () => {
    for (const w of watchers) w.close();
    for (const client of sseClients) client.end();
    sseClients.clear();
    server.close();
    void ctx.dispose().finally(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  let attemptPort = PORT;
  server.on("error", (err) => {
    if (err && err.code === "EADDRINUSE" && !EXPLICIT_PORT) {
      attemptPort = attemptPort > 0 && attemptPort < PORT + 20 ? attemptPort + 1 : 0;
      server.listen(attemptPort, "127.0.0.1");
      return;
    }
    const msg =
      err && err.code === "EADDRINUSE"
        ? `[preview] Port ${attemptPort} is already in use. Stop the other server or pass --port 0.`
        : `[preview] Server error: ${err?.message ?? String(err)}`;
    console.error(msg);
    for (const w of watchers) w.close();
    void ctx.dispose().finally(() => process.exit(1));
  });

  server.on("listening", () => {
    const addr = server.address();
    boundPort = typeof addr === "object" && addr ? addr.port : attemptPort;
    const base = `http://127.0.0.1:${boundPort}`;
    if (JSON_MODE) {
      console.log(
        JSON.stringify({
          url: base,
          port: boundPort,
          asarLoaded,
          obsidianVersion,
          scenarios: scenarioPayload(base),
        })
      );
    } else {
      if (!EXPLICIT_PORT && boundPort !== PORT) {
        log(`[preview] Port ${PORT} in use, switched to ${boundPort}`);
      }
      log(`[preview] ${base}/?s=dashboard`);
      log(`[preview] ${base}/?s=thread&theme=light&device=desktop`);
      log(`[preview] ${base}/__preview/health | /__preview/scenarios`);
      log("[preview] Watching for changes. Ctrl+C to stop.");
    }
  });

  server.listen(attemptPort, "127.0.0.1");
}

fs.mkdirSync(OUT, { recursive: true });
prepareObsidianAssets();
const ctx = await createBuildContext();

if (ONCE) {
  try {
    await ctx.rebuild();
    await ctx.dispose();
    if (JSON_MODE) {
      console.log(
        JSON.stringify({
          ok: buildError === null,
          lastBuildMs,
          asarLoaded,
          obsidianVersion,
        })
      );
    } else {
      log(`[preview] Built bundle in ${lastBuildMs}ms`);
    }
    process.exit(buildError ? 1 : 0);
  } catch {
    await ctx.dispose();
    process.exit(1);
  }
} else {
  await ctx.rebuild();
  await ctx.watch();
  serve(ctx);
}
