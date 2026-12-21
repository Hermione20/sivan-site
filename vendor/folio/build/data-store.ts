/**
 * Build-time data-store externalizer for large chunked Astro content collections.
 *
 * When Astro's experimental chunked `collectionStorage` is enabled, bundling
 * hundreds of megabytes of `astro:data-layer-content` through Vite/Rolldown can
 * spike build RSS. This Vite plugin replaces the virtual module during `build`
 * with a lightweight runtime reader streaming `data-store/*.txt` chunks directly.
 *
 * Modes:
 * - `"off"`         — disabled
 * - `"auto"`        — activates only when a chunked `data-store/manifest.json` exists
 * - `"externalize"` — always externalizes during `astro build`
 */

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const RESOLVED_DATA_STORE_VIRTUAL_ID = "\0astro:data-layer-content";

export type DataStoreMode = "auto" | "externalize" | "off";

export interface DataStoreDirs {
  getCacheStoreDir: () => string;
  getDotAstroStoreDir: () => string;
}

export interface DataStoreVitePlugin {
  name: string;
  transform(code: string, id: string): { code: string; map: { mappings: string } } | null;
}

export function createDataStoreExternalizerPlugin(
  mode: DataStoreMode,
  dirs: DataStoreDirs
): DataStoreVitePlugin | null {
  if (mode === "off") return null;

  let devaluePath: string | null = null;
  try {
    const req = createRequire(import.meta.resolve("astro/package.json"));
    devaluePath = req.resolve("devalue");
  } catch {
    return null;
  }

  return {
    name: "starlight-theme-folio-externalize-data-store",
    transform(_code, id) {
      if (id !== RESOLVED_DATA_STORE_VIRTUAL_ID || !devaluePath) return null;

      const cacheStoreDir = dirs.getCacheStoreDir();
      const dotAstroStoreDir = dirs.getDotAstroStoreDir();

      const hasChunkedManifest =
        (cacheStoreDir && fs.existsSync(path.join(cacheStoreDir, "manifest.json"))) ||
        (dotAstroStoreDir && fs.existsSync(path.join(dotAstroStoreDir, "manifest.json")));

      if (mode === "auto" && !hasChunkedManifest) {
        return null;
      }

      return {
        code: [
          `import fs from "node:fs";`,
          `import path from "node:path";`,
          `import * as devalue from ${JSON.stringify(devaluePath)};`,
          `const storeDir = fs.existsSync(path.join(${JSON.stringify(cacheStoreDir)}, "manifest.json"))`,
          `  ? ${JSON.stringify(cacheStoreDir)}`,
          `  : ${JSON.stringify(dotAstroStoreDir)};`,
          `const manifestPath = path.join(storeDir, "manifest.json");`,
          `const collections = new Map();`,
          `if (fs.existsSync(manifestPath)) {`,
          `  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));`,
          `  for (const [collectionName, parts] of Object.entries(manifest)) {`,
          `    const entries = new Map();`,
          `    let remainder = "";`,
          `    for (const fileName of parts) {`,
          `      const part = fs.readFileSync(path.join(storeDir, fileName), "utf8");`,
          `      const content = remainder + part;`,
          `      const records = content.split("\\n");`,
          `      remainder = records.pop() ?? "";`,
          `      for (const record of records) {`,
          `        const parsed = devalue.parse(record);`,
          `        if (Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === "string") {`,
          `          entries.set(parsed[0], parsed[1]);`,
          `        }`,
          `      }`,
          `    }`,
          `    if (remainder) throw new Error("Invalid chunked data store entry in " + collectionName);`,
          `    collections.set(collectionName, entries);`,
          `  }`,
          `}`,
          `export default collections;`,
        ].join("\n"),
        map: { mappings: "" },
      };
    },
  };
}
