#!/usr/bin/env node
/**
 * Upload a local folder to the staff R2 bucket and merge manifest.json.
 * New items stay hidden unless --status published is passed.
 *
 *   node scripts/portal-upload.mjs ./staff-files --dry-run
 *   node scripts/portal-upload.mjs ./staff-files --init
 *   node scripts/portal-upload.mjs ./staff-files --status published
 *
 * Folder layout (first directory is the section id):
 *   hipaa-program/start-here-en.pdf
 *   training/security-en.mp4
 *   training/security-en.vtt
 *
 * Auth: wrangler login (default), or set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID,
 * and R2_SECRET_ACCESS_KEY for the S3 API. Never commit those values.
 */
import { createHash, createHmac } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { portalConfig } from "../functions/_lib/portal.config.js";
import {
  MANIFEST_KEY,
  buildUploadPlan,
  contentTypeForKey,
  mergeManifest,
} from "../functions/_lib/portal-content.js";

function fail(message) {
  console.error(message);
  process.exit(1);
}

function parseArgs(argv) {
  const args = { status: "hidden", dryRun: false, init: false, bucket: portalConfig.bucketName, folder: "" };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--init") args.init = true;
    else if (arg === "--status") {
      args.status = argv[i + 1] || "";
      i += 1;
    } else if (arg === "--bucket") {
      args.bucket = argv[i + 1] || "";
      i += 1;
    } else if (arg === "--help" || arg === "-h") args.help = true;
    else if (arg.startsWith("--")) fail(`Unknown option ${arg}`);
    else rest.push(arg);
  }
  args.folder = rest[0] || "";
  if (rest.length > 1) fail("Pass one folder.");
  return args;
}

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

function sectionTitle(sectionId) {
  const found = (portalConfig.sections || []).find((section) => section.id === sectionId);
  return found?.title || sectionId;
}

function useS3() {
  const id = process.env.R2_ACCOUNT_ID || "";
  const key = process.env.R2_ACCESS_KEY_ID || "";
  const secret = process.env.R2_SECRET_ACCESS_KEY || "";
  const any = id || key || secret;
  if (!any) return false;
  if (!id || !key || !secret) fail("Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY together.");
  return true;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function hmac(key, value) {
  return createHmac("sha256", key).update(value).digest();
}

function signingKey(secret, dateStamp) {
  return hmac(hmac(hmac(hmac(`AWS4${secret}`, dateStamp), "auto"), "s3"), "aws4_request");
}

async function s3Request({ method, bucket, key, body, contentType }) {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKey = process.env.R2_ACCESS_KEY_ID;
  const secret = process.env.R2_SECRET_ACCESS_KEY;
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payload = body || Buffer.alloc(0);
  const payloadHash = sha256(payload);
  const canonicalUri = `/${[bucket, ...key.split("/")].map(encodeURIComponent).join("/")}`;
  const headerList = {
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (contentType) headerList["content-type"] = contentType;
  const names = Object.keys(headerList).sort();
  const canonicalHeaders = names.map((name) => `${name}:${headerList[name]}\n`).join("");
  const signedHeaders = names.join(";");
  const canonicalRequest = [method, canonicalUri, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonicalRequest)].join("\n");
  const signature = createHmac("sha256", signingKey(secret, dateStamp)).update(stringToSign).digest("hex");
  const response = await fetch(`https://${host}${canonicalUri}`, {
    method,
    headers: {
      ...headerList,
      authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
    body: method === "GET" || method === "HEAD" ? undefined : payload,
  });
  return response;
}

function wrangler(args) {
  return spawnSync("npx", ["--yes", "wrangler", ...args], { encoding: "utf8" });
}

async function readRemoteManifest(bucket, init) {
  if (useS3()) {
    const response = await s3Request({ method: "GET", bucket, key: MANIFEST_KEY });
    if (response.status === 404) {
      if (!init) fail("manifest.json is not in the bucket yet. Re-run with --init for the first upload.");
      return { sections: [] };
    }
    if (!response.ok) fail(`Could not read manifest.json (${response.status}). Nothing was changed.`);
    return response.json();
  }
  const result = wrangler(["r2", "object", "get", `${bucket}/${MANIFEST_KEY}`, "--remote", "--pipe"]);
  if (result.status !== 0) {
    if (!init) fail("Could not read manifest.json. Re-run with --init for the first upload. Nothing was changed.");
    return { sections: [] };
  }
  const text = (result.stdout || "").trim();
  if (!text) return { sections: [] };
  try {
    return JSON.parse(text);
  } catch {
    fail("Remote manifest.json is not valid JSON. Nothing was uploaded.");
  }
  return { sections: [] };
}

async function putObject(bucket, key, body, contentType) {
  if (useS3()) {
    const response = await s3Request({ method: "PUT", bucket, key, body, contentType });
    if (!response.ok) fail(`Upload failed for ${key} (${response.status}).`);
    return;
  }
  const fileArgs = ["r2", "object", "put", `${bucket}/${key}`, "--remote"];
  if (typeof body === "string" || Buffer.isBuffer(body)) {
    const dir = mkdtempSync(join(tmpdir(), "portal-upload-"));
    const file = join(dir, "object");
    writeFileSync(file, body);
    fileArgs.push("--file", file, "--content-type", contentType || "application/octet-stream");
    const result = wrangler(fileArgs);
    rmSync(dir, { recursive: true, force: true });
    if (result.status !== 0) fail(`Upload failed for ${key}.`);
    return;
  }
  fail(`Upload failed for ${key}.`);
}

async function putFile(bucket, key, file) {
  const contentType = contentTypeForKey(key) || "application/octet-stream";
  if (useS3()) {
    await putObject(bucket, key, readFileSync(file), contentType);
    return;
  }
  const result = wrangler([
    "r2", "object", "put", `${bucket}/${key}`,
    "--file", file,
    "--content-type", contentType,
    "--remote",
  ]);
  if (result.status !== 0) fail(`Upload failed for ${key}.`);
}

function help() {
  console.log(`Usage: node scripts/portal-upload.mjs <folder> [--bucket ${portalConfig.bucketName}] [--status hidden|published] [--init] [--dry-run]

Uploads a local folder to R2 and updates manifest.json. New files default to hidden.
A .vtt file next to a video with the same name is stored as that video's captions.
Wrangler is used unless R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY are set.`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    help();
    return;
  }
  if (!args.folder) fail("Pass a folder. Try --help.");
  if (args.status !== "hidden" && args.status !== "published") fail("--status must be hidden or published.");
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(args.bucket)) fail("Bucket name is not valid.");
  let folderStat;
  try {
    folderStat = statSync(args.folder);
  } catch {
    fail(`Folder not found: ${args.folder}`);
  }
  if (!folderStat.isDirectory()) fail("The path must be a folder.");

  const relativePaths = walk(args.folder).map((file) => relative(args.folder, file));
  const plan = buildUploadPlan(relativePaths);
  if (!plan.files.length && !plan.captions.length) fail("No pdf, video, image, or vtt files found.");

  const additions = plan.files.map((file) => ({
    sectionId: file.sectionId,
    sectionTitle: sectionTitle(file.sectionId),
    key: file.key,
    title: file.title,
    lang: file.lang,
    type: file.type,
    status: args.status,
    captions: file.captions,
  }));

  if (args.dryRun) {
    console.log(JSON.stringify({ bucket: args.bucket, status: args.status, files: additions, captions: plan.captions.map((item) => item.key) }, null, 2));
    return;
  }

  const current = await readRemoteManifest(args.bucket, args.init);
  const next = mergeManifest(current, additions, { replaceStatus: args.status === "published" });

  for (const captions of plan.captions) {
    await putFile(args.bucket, captions.key, join(args.folder, captions.source));
    console.log(`uploaded ${captions.key}`);
  }
  for (const file of plan.files) {
    await putFile(args.bucket, file.key, join(args.folder, file.source));
    console.log(`uploaded ${file.key} (${args.status})`);
  }
  await putObject(args.bucket, MANIFEST_KEY, `${JSON.stringify(next, null, 2)}\n`, "application/json");
  console.log(`updated ${MANIFEST_KEY}`);
}

main().catch((error) => fail(error?.message || "Upload failed."));
