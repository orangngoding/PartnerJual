// Build feasibility check only. No runtime, data, provider, deployment or credentials.
import {
  cpSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  existsSync,
  readFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { strict as assert } from "node:assert";
const root = resolve(".pj-export-check");
assert.ok(!existsSync(root), "Folder pemeriksaan sudah ada. Periksa dahulu.");
const pages = [
  "",
  "beranda",
  "demo",
  "lab",
  "s/kopi-nusantara-demo",
  "pengadaan",
  "produk",
  "persetujuan",
  "pelanggan",
  "pesanan",
  "inbox",
  "jejak",
];
try {
  mkdirSync(root);
  for (const file of [
    "src",
    "package.json",
    "tsconfig.json",
    "postcss.config.mjs",
    "next-env.d.ts",
  ]) {
    cpSync(file, resolve(root, file), {
      recursive: true,
      filter: (p) => !p.replaceAll("\\", "/").includes("src/app/api"),
    });
  }
  const page = resolve(root, "src/app/[[...path]]/page.tsx");
  writeFileSync(
    page,
    readFileSync(page, "utf8") +
      "\nexport const dynamicParams=false;\nexport function generateStaticParams(){return " +
      JSON.stringify(pages.map((x) => ({ path: x ? x.split("/") : [] }))) +
      ";}\n",
  );
  writeFileSync(
    resolve(root, "next.config.mjs"),
    'export default {output:"export",trailingSlash:true,experimental:{cpus:2},devIndicators:false};',
  );
  const env = { NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production" };
  for (const k of [
    "HOME",
    "PATH",
    "Path",
    "TEMP",
    "TMP",
    "SystemRoot",
    "LOCALAPPDATA",
    "USERPROFILE",
  ])
    if (process.env[k]) env[k] = process.env[k];
  execFileSync(
    process.execPath,
    [resolve("node_modules/next/dist/bin/next"), "build", "--webpack"],
    { cwd: root, env, stdio: "inherit" },
  );
  for (const slug of pages)
    assert.ok(
      existsSync(resolve(root, "out", slug, "index.html")),
      "Missing " + slug,
    );
  assert.ok(!existsSync(resolve(root, "out/api")));
  console.log(
    "PASS · " +
      pages.length +
      " rute statis. Pemeriksaan build UI saja. API publik belum tersedia.",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
