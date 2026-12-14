/**
 * R2 manifest, published-key checks, Range parsing, and file streaming.
 * Hidden items are dropped before anything is rendered or served.
 */
import { portalConfig } from "./portal.config.js";

export const MANIFEST_KEY = "manifest.json";

const EXT_TYPES = {
  mp4: "video/mp4",
  webm: "video/webm",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  vtt: "text/vtt",
};

const FILE_TYPES = {
  video: ["video/mp4", "video/webm"],
  pdf: ["application/pdf"],
  image: ["image/png", "image/jpeg", "image/webp", "image/gif"],
};

export function contentTypeForKey(key) {
  const ext = String(key || "").split(".").pop().toLowerCase();
  return EXT_TYPES[ext] || null;
}

function typeMatches(type, contentType) {
  return (FILE_TYPES[type] || []).includes(contentType);
}

function keyFromDecoded(decoded) {
  if (typeof decoded !== "string" || decoded.length === 0 || decoded.length > 512) return null;
  if (decoded.includes("\\") || decoded.includes("\0") || decoded.includes("..")) return null;
  if (decoded.startsWith("/") || decoded.startsWith("./")) return null;
  const parts = decoded.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(decoded)) return null;
  return decoded;
}

export function normalizeKey(raw) {
  return keyFromDecoded(raw);
}

export function keyFromPathname(pathname) {
  if (typeof pathname !== "string" || !pathname.startsWith("/portal/files/")) {
    return { ok: false, status: 404 };
  }
  const raw = pathname.slice("/portal/files/".length);
  if (!raw) return { ok: false, status: 404 };
  if (raw.includes("\\") || raw.includes("\0") || raw.includes("..")) return { ok: false, status: 400 };
  let decoded;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return { ok: false, status: 400 };
  }
  if (decoded.includes("..") || decoded.includes("\\") || decoded.includes("\0")) {
    return { ok: false, status: 400 };
  }
  const key = keyFromDecoded(decoded);
  if (!key) return { ok: false, status: 400 };
  return { ok: true, key };
}

export function servableKey(key) {
  if (!key || key === MANIFEST_KEY || key.startsWith("quizzes/")) return false;
  return Boolean(contentTypeForKey(key));
}

function captionKey(item) {
  if (!item?.captions) return null;
  const key = normalizeKey(item.captions);
  if (!key || !key.endsWith(".vtt") || !servableKey(key)) return null;
  return key;
}

function publishedItem(item) {
  if (item?.status !== "published") return null;
  if (!["video", "pdf", "image"].includes(item.type)) return null;
  const key = normalizeKey(item.key);
  if (!key || !servableKey(key)) return null;
  const contentType = contentTypeForKey(key);
  if (!typeMatches(item.type, contentType)) return null;
  return { key, contentType, captions: captionKey(item) };
}

export function publishedKeySet(manifest) {
  const keys = new Set();
  for (const section of manifest?.sections || []) {
    for (const item of section?.items || []) {
      const published = publishedItem(item);
      if (!published) continue;
      keys.add(published.key);
      if (published.captions) keys.add(published.captions);
    }
  }
  return keys;
}

export function fileHref(key) {
  return `/portal/files/${key.split("/").map(encodeURIComponent).join("/")}`;
}

function publicFallbacks(fallbacks) {
  if (!Array.isArray(fallbacks)) return [];
  const links = [];
  for (const item of fallbacks) {
    if (!item || typeof item.href !== "string" || typeof item.title !== "string") continue;
    let url;
    try {
      url = new URL(item.href);
    } catch {
      continue;
    }
    if (url.protocol !== "https:") continue;
    links.push({
      title: item.title.slice(0, 200),
      href: url.toString(),
      lang: item.lang === "es" || item.lang === "en" ? item.lang : "both",
    });
  }
  return links;
}

function publishedViewItems(section) {
  const items = [];
  for (const item of section?.items || []) {
    const published = publishedItem(item);
    if (!published) continue;
    const view = {
      title: String(item.title || "File").slice(0, 200),
      lang: item.lang === "es" ? "es" : "en",
      type: item.type,
      href: fileHref(published.key),
    };
    if (published.captions) view.captions = fileHref(published.captions);
    items.push(view);
  }
  return items;
}

export function safeSectionId(id) {
  return typeof id === "string" && /^[a-z0-9-]{1,64}$/.test(id) ? id : null;
}

/**
 * Manifest for the browser. Hidden items are omitted. Fallback links are
 * included only for a section that has no published item. A missing
 * manifest is the coming-soon state and includes no fallbacks.
 */
export function viewModel(manifest, config = portalConfig) {
  if (!manifest || !Array.isArray(manifest.sections)) {
    return { comingSoon: true, sections: [] };
  }
  const byId = new Map();
  for (const section of manifest.sections) {
    const id = safeSectionId(section?.id);
    if (!id) continue;
    byId.set(id, section);
  }
  const sections = [];
  const seen = new Set();
  for (const configured of config.sections || []) {
    if (!configured.media) continue;
    const id = safeSectionId(configured.id);
    if (!id) continue;
    seen.add(id);
    const items = publishedViewItems(byId.get(id));
    const entry = { id, title: String(configured.title || id).slice(0, 200), items };
    if (!items.length) {
      const fallbacks = publicFallbacks(configured.fallbacks);
      if (fallbacks.length) entry.fallbacks = fallbacks;
    }
    sections.push(entry);
  }
  for (const section of manifest.sections) {
    const id = safeSectionId(section?.id);
    if (!id || seen.has(id)) continue;
    const items = publishedViewItems(section);
    if (!items.length) continue;
    sections.push({ id, title: String(section.title || id).slice(0, 200), items });
  }
  return { comingSoon: false, sections };
}

export function parseRange(header, size) {
  if (header == null || header === "") return { mode: "full" };
  const value = String(header).trim();
  if (!value.toLowerCase().startsWith("bytes=")) return { mode: "full" };
  const spec = value.slice(value.indexOf("=") + 1).split(",")[0].trim();
  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match || (match[1] === "" && match[2] === "")) return { mode: "invalid" };
  if (!Number.isFinite(size) || size < 0) return { mode: "invalid" };
  if (match[1] === "") {
    const suffix = Number(match[2]);
    if (!Number.isInteger(suffix) || suffix <= 0) return { mode: "invalid" };
    if (size === 0) return { mode: "unsatisfiable" };
    const length = Math.min(suffix, size);
    const start = size - length;
    return { mode: "partial", start, end: size - 1, offset: start, length };
  }
  const start = Number(match[1]);
  if (!Number.isInteger(start) || start < 0) return { mode: "invalid" };
  if (start >= size) return { mode: "unsatisfiable" };
  let end = match[2] === "" ? size - 1 : Number(match[2]);
  if (!Number.isInteger(end) || end < start) return { mode: "unsatisfiable" };
  if (end >= size) end = size - 1;
  return { mode: "partial", start, end, offset: start, length: end - start + 1 };
}

function privateHeaders() {
  const headers = new Headers();
  headers.set("cache-control", "private, no-store");
  headers.set("cdn-cache-control", "no-store");
  headers.set("x-robots-tag", "noindex, nofollow");
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "no-referrer");
  return headers;
}

function textResponse(status, message, extra) {
  const headers = privateHeaders();
  headers.set("content-type", "text/plain; charset=utf-8");
  if (extra) {
    for (const [name, value] of extra) headers.set(name, value);
  }
  return new Response(message, { status, headers });
}

export async function readManifest(bucket) {
  if (!bucket || typeof bucket.get !== "function") return { missing: true };
  const object = await bucket.get(MANIFEST_KEY);
  if (!object) return { missing: true };
  try {
    const manifest = typeof object.json === "function"
      ? await object.json()
      : JSON.parse(await new Response(object.body).text());
    if (!manifest || !Array.isArray(manifest.sections)) return { invalid: true };
    return { manifest };
  } catch {
    return { invalid: true };
  }
}

function contentDisposition(key) {
  const base = key.split("/").pop() || "file";
  const ascii = base.replace(/[^A-Za-z0-9._-]/g, "_");
  return `inline; filename="${ascii}"`;
}

export async function servePortalFile(request, env) {
  const url = new URL(request.url);
  const parsed = keyFromPathname(url.pathname);
  if (!parsed.ok) return textResponse(parsed.status, parsed.status === 400 ? "Bad request" : "Not found");
  if (request.method !== "GET" && request.method !== "HEAD") {
    return textResponse(405, "Method not allowed", [["allow", "GET, HEAD"]]);
  }
  const key = parsed.key;
  if (!servableKey(key) || !contentTypeForKey(key)) return textResponse(404, "Not found");

  const bucket = env?.PORTAL_FILES;
  if (!bucket || typeof bucket.get !== "function" || typeof bucket.head !== "function") {
    return textResponse(404, "Not found");
  }

  const loaded = await readManifest(bucket);
  if (loaded.missing || loaded.invalid) return textResponse(404, "Not found");
  if (!publishedKeySet(loaded.manifest).has(key)) return textResponse(404, "Not found");

  const head = await bucket.head(key);
  if (!head || !Number.isFinite(head.size) || head.size < 0) return textResponse(404, "Not found");
  const size = head.size;
  const range = parseRange(request.headers.get("range"), size);
  if (range.mode === "unsatisfiable") {
    return textResponse(416, "Range not satisfiable", [["content-range", `bytes */${size}`]]);
  }

  const object = range.mode === "partial"
    ? await bucket.get(key, { range: { offset: range.offset, length: range.length } })
    : await bucket.get(key);
  if (!object) return textResponse(404, "Not found");

  const headers = privateHeaders();
  const contentType = contentTypeForKey(key);
  headers.set("content-type", contentType === "text/vtt" ? "text/vtt; charset=utf-8" : contentType);
  headers.set("content-disposition", contentDisposition(key));
  headers.set("accept-ranges", "bytes");
  headers.set("x-frame-options", "SAMEORIGIN");

  if (range.mode === "partial") {
    headers.set("content-range", `bytes ${range.start}-${range.end}/${size}`);
    headers.set("content-length", String(range.length));
    return new Response(request.method === "HEAD" ? null : object.body, { status: 206, headers });
  }
  headers.set("content-length", String(size));
  return new Response(request.method === "HEAD" ? null : object.body, { status: 200, headers });
}

export function quizObjectKey(moduleId, lang) {
  if (typeof moduleId !== "string" || !/^[a-z0-9-]{1,64}$/.test(moduleId)) return null;
  if (lang !== "en" && lang !== "es") return null;
  return `quizzes/${moduleId}-${lang}.json`;
}

export function publicQuiz(quiz) {
  const questions = Array.isArray(quiz?.questions) ? quiz.questions : [];
  return {
    title: String(quiz?.title || "Training quiz").slice(0, 200),
    questions: questions.map((question) => ({
      q: String(question?.q || "").slice(0, 500),
      options: (Array.isArray(question?.options) ? question.options : []).map((option) => String(option).slice(0, 300)),
    })),
  };
}

export function gradeQuiz(quiz, answers, passPercent = portalConfig.passPercent) {
  const questions = Array.isArray(quiz?.questions) ? quiz.questions : [];
  if (!questions.length || !Array.isArray(answers) || answers.length !== questions.length) {
    return { error: "invalid" };
  }
  let correct = 0;
  for (let i = 0; i < questions.length; i += 1) {
    const choice = answers[i];
    const options = Array.isArray(questions[i]?.options) ? questions[i].options : [];
    if (typeof choice !== "number" || !Number.isInteger(choice) || choice < 0 || choice >= options.length) {
      return { error: "invalid" };
    }
    if (choice === questions[i].answer_index) correct += 1;
  }
  const score = Math.round((correct / questions.length) * 100);
  const threshold = Number.isFinite(passPercent) ? passPercent : 75;
  return { score, passed: score >= threshold, total: questions.length };
}

function sanitizeSegment(segment) {
  const cleaned = String(segment)
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || "file";
}

const UPLOAD_TYPES = {
  mp4: "video",
  webm: "video",
  pdf: "pdf",
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  gif: "image",
};

export function inferPortalFile(relativePath) {
  const parts = String(relativePath || "").split(/[/\\]/).filter(Boolean);
  if (parts.length < 2) return null;
  if (parts.some((part) => part === "." || part === ".." || part.startsWith("."))) return null;
  const sectionId = parts[0];
  if (!/^[a-z0-9-]{1,64}$/.test(sectionId)) return null;
  const filename = parts[parts.length - 1];
  const ext = filename.includes(".") ? filename.split(".").pop().toLowerCase() : "";
  const safeParts = parts.map(sanitizeSegment);
  const key = safeParts.join("/");
  if (!normalizeKey(key)) return null;
  const source = parts.join("/");
  if (ext === "vtt") {
    return { kind: "captions", sectionId, key, filename: safeParts[safeParts.length - 1], source };
  }
  const type = UPLOAD_TYPES[ext];
  if (!type) return null;
  const base = safeParts[safeParts.length - 1].replace(/\.[^.]+$/, "");
  const lang = /(?:^|[-.])es$/i.test(base) ? "es" : "en";
  const title = base.replace(/[-_.]+/g, " ").replace(/\s+\b(en|es)$/i, "").trim();
  return {
    kind: "file",
    sectionId,
    key,
    type,
    lang,
    title: title || filename,
    filename: safeParts[safeParts.length - 1],
    source,
  };
}

export function buildUploadPlan(relativePaths) {
  const inferred = relativePaths.map(inferPortalFile).filter(Boolean);
  const files = inferred.filter((entry) => entry.kind === "file");
  for (const captions of inferred.filter((entry) => entry.kind === "captions")) {
    const stem = captions.filename.replace(/\.vtt$/i, "");
    const match = files.find((file) => {
      return file.sectionId === captions.sectionId && file.filename.replace(/\.[^.]+$/, "") === stem;
    });
    if (match) match.captions = captions.key;
  }
  return { files, captions: inferred.filter((entry) => entry.kind === "captions") };
}

export function mergeManifest(manifest, additions, options = {}) {
  const doc = manifest && Array.isArray(manifest.sections)
    ? structuredClone(manifest)
    : { sections: [] };
  for (const addition of additions) {
    const id = safeSectionId(addition.sectionId);
    const key = normalizeKey(addition.key);
    if (!id || !key || !["video", "pdf", "image"].includes(addition.type)) continue;
    let section = doc.sections.find((item) => item.id === id);
    if (!section) {
      section = { id, title: String(addition.sectionTitle || id).slice(0, 200), items: [] };
      doc.sections.push(section);
    }
    if (!Array.isArray(section.items)) section.items = [];
    const existing = section.items.find((item) => item.key === key);
    const lang = addition.lang === "es" ? "es" : "en";
    if (existing) {
      existing.title = String(addition.title || existing.title || key).slice(0, 200);
      existing.lang = lang;
      existing.type = addition.type;
      if (addition.captions && normalizeKey(addition.captions)) existing.captions = addition.captions;
      if (options.replaceStatus && (addition.status === "published" || addition.status === "hidden")) {
        existing.status = addition.status;
      }
      if (existing.status !== "published" && existing.status !== "hidden") existing.status = "hidden";
    } else {
      const item = {
        key,
        title: String(addition.title || key).slice(0, 200),
        lang,
        type: addition.type,
        status: addition.status === "published" ? "published" : "hidden",
      };
      if (addition.captions && normalizeKey(addition.captions)) item.captions = addition.captions;
      section.items.push(item);
    }
  }
  return doc;
}
