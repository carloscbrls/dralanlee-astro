/** HTML for staff files. Callers must pass already-public manifest items. */

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

export function safeFileHref(href) {
  if (typeof href !== "string" || !href.startsWith("/portal/files/")) return "";
  if (href.includes("\\") || href.includes("..")) return "";
  try {
    const url = new URL(href, "https://dralanlee.com");
    if (url.origin !== "https://dralanlee.com" || url.search || url.hash) return "";
    if (!url.pathname.startsWith("/portal/files/")) return "";
    return url.pathname;
  } catch {
    return "";
  }
}

function safeHttpsHref(href) {
  try {
    const url = new URL(href);
    if (url.protocol !== "https:") return "";
    return url.toString();
  } catch {
    return "";
  }
}

function langOf(item) {
  return item?.lang === "es" ? "es" : item?.lang === "both" ? "both" : "en";
}

export function renderItem(item) {
  const href = safeFileHref(item?.href);
  if (!href) return "";
  const title = escapeHtml(item.title || "File");
  const lang = langOf(item);
  if (item.type === "video") {
    const captions = safeFileHref(item.captions || "");
    const track = captions
      ? `<track kind="captions" src="${escapeHtml(captions)}" srclang="${lang === "es" ? "es" : "en"}" label="${lang === "es" ? "Español" : "English"}" default>`
      : "";
    const mime = href.endsWith(".webm") ? "video/webm" : "video/mp4";
    return `<figure class="media-card" data-portal-lang="${lang}"><video controls preload="metadata"><source src="${escapeHtml(href)}" type="${mime}">${track}Your browser cannot play this video. <a href="${escapeHtml(href)}">${title}</a></video><figcaption>${title}</figcaption></figure>`;
  }
  if (item.type === "pdf") {
    return `<figure class="media-card" data-portal-lang="${lang}"><iframe class="media-frame" src="${escapeHtml(href)}" title="${title}"></iframe><figcaption><a href="${escapeHtml(href)}">${title}</a></figcaption></figure>`;
  }
  if (item.type === "image") {
    return `<figure class="media-card" data-portal-lang="${lang}"><img src="${escapeHtml(href)}" alt="${title}"><figcaption>${title}</figcaption></figure>`;
  }
  return "";
}

function renderFallback(item) {
  const href = safeHttpsHref(item?.href);
  if (!href) return "";
  const lang = langOf(item);
  return `<li class="fallback-link" data-portal-lang="${lang}"><a href="${escapeHtml(href)}" rel="noopener noreferrer">${escapeHtml(item.title || "Open file")}</a></li>`;
}

export function renderSectionMedia(section) {
  const items = Array.isArray(section?.items) ? section.items : [];
  const rendered = items.map(renderItem).filter(Boolean);
  if (rendered.length) {
    return `${rendered.join("")}<p class="empty-lang" hidden>Nothing in this language yet.</p>`;
  }
  const links = (Array.isArray(section?.fallbacks) ? section.fallbacks : []).map(renderFallback).filter(Boolean);
  if (links.length) {
    return `<ul class="link-list">${links.join("")}</ul><p class="empty-lang" hidden>Nothing in this language yet.</p>`;
  }
  return `<p class="empty-note">Nothing published in this section yet.</p>`;
}

export function applyLanguage(root, lang) {
  const chosen = lang === "es" ? "es" : "en";
  root.querySelectorAll("[data-media-for]").forEach((slot) => {
    const cards = [...slot.querySelectorAll("[data-portal-lang]")];
    if (!cards.length) return;
    let visible = 0;
    for (const card of cards) {
      const itemLang = card.getAttribute("data-portal-lang");
      const show = itemLang === chosen || itemLang === "both";
      card.hidden = !show;
      if (show) visible += 1;
    }
    const note = slot.querySelector(".empty-lang");
    if (note) note.hidden = visible !== 0;
  });
}

function csvCell(value) {
  const text = String(value ?? "");
  const guarded = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export function renderCsv(signoffs, quizzes) {
  const lines = ["type,email,module_id,lang,score,passed,created_at"];
  for (const row of signoffs) {
    lines.push([
      "signoff",
      row.email,
      row.module_id,
      "",
      "",
      "yes",
      row.created_at,
    ].map(csvCell).join(","));
  }
  for (const row of quizzes) {
    lines.push([
      "quiz",
      row.email,
      row.module_id,
      row.lang,
      row.score,
      row.passed ? "pass" : "fail",
      row.created_at,
    ].map(csvCell).join(","));
  }
  return `${lines.join("\n")}\n`;
}

function formatWhen(value) {
  const text = String(value || "");
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return `${text.slice(0, 16).replace("T", " ")} UTC`;
  return text;
}

function cssColor(value, fallback) {
  return /^#[0-9a-fA-F]{6}$/.test(value || "") ? value : fallback;
}

export function renderAdminPage({ config, signoffs, quizzes, unavailable }) {
  const colors = config.colors || {};
  const accent = cssColor(colors.accent, "#0369a1");
  const ink = cssColor(colors.ink, "#171717");
  const muted = cssColor(colors.muted, "#404040");
  const hero = cssColor(colors.heroStart, "#082f49");
  const line = cssColor(colors.line, "#e5e5e5");
  const soft = cssColor(colors.soft, "#f0f9ff");
  const signoffRows = (signoffs || []).map((row) => `<tr><td><time datetime="${escapeHtml(row.created_at)}">${escapeHtml(formatWhen(row.created_at))}</time></td><td>${escapeHtml(row.email)}</td><td>${escapeHtml(row.module_id)}</td></tr>`).join("");
  const quizRows = (quizzes || []).map((row) => `<tr><td><time datetime="${escapeHtml(row.created_at)}">${escapeHtml(formatWhen(row.created_at))}</time></td><td>${escapeHtml(row.email)}</td><td>${escapeHtml(row.module_id)}</td><td>${escapeHtml(row.lang)}</td><td>${escapeHtml(row.score)}%</td><td>${row.passed ? "Pass" : "Not yet"}</td></tr>`).join("");
  const body = unavailable
    ? `<p class="note">${escapeHtml(unavailable)}</p>`
    : `<p><a class="csv" href="/portal/admin/log?format=csv">Download CSV</a></p>
      <h2>Policy sign-offs</h2>
      <table>
        <caption>Staff sign-offs, newest first</caption>
        <thead><tr><th scope="col">When</th><th scope="col">Staff</th><th scope="col">Module</th></tr></thead>
        <tbody>${signoffRows || `<tr><td colspan="3">No sign-offs yet.</td></tr>`}</tbody>
      </table>
      <h2>Quiz results</h2>
      <table>
        <caption>Training quiz results, newest first</caption>
        <thead><tr><th scope="col">When</th><th scope="col">Staff</th><th scope="col">Module</th><th scope="col">Language</th><th scope="col">Score</th><th scope="col">Result</th></tr></thead>
        <tbody>${quizRows || `<tr><td colspan="6">No quiz results yet.</td></tr>`}</tbody>
      </table>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Staff log | ${escapeHtml(config.officeName || "Office")}</title>
  <style>
    body { margin: 0; font-family: Inter, -apple-system, BlinkMacSystemFont, sans-serif; color: ${ink}; background: #fff; line-height: 1.5; }
    header { background: ${hero}; color: #fff; padding: 2rem 1.25rem; }
    header a { color: #fff; }
    main { max-width: 52rem; margin: 0 auto; padding: 1.5rem 1.25rem 3rem; }
    h1 { font-size: 1.8rem; margin: 0 0 0.35rem; }
    h2 { font-size: 1.25rem; margin: 2rem 0 0.75rem; }
    a { color: ${accent}; font-weight: 700; }
    .csv { display: inline-flex; align-items: center; min-height: 44px; }
    table { width: 100%; border-collapse: collapse; font-size: 0.95rem; }
    th, td { text-align: left; padding: 0.55rem 0.45rem; border-bottom: 1px solid ${line}; vertical-align: top; }
    th { color: ${muted}; font-size: 0.8rem; letter-spacing: 0.02em; }
    .note { background: ${soft}; border-left: 4px solid ${accent}; padding: 0.85rem 1rem; }
    a:focus-visible { outline: 2px solid ${accent}; outline-offset: 3px; }
  </style>
</head>
<body>
  <header>
    <p><a href="/portal/office-resources/">Office Resources</a></p>
    <h1>Staff log</h1>
    <p>Sign-offs and training quiz results for ${escapeHtml(config.officeName || "the office")}.</p>
  </header>
  <main>${body}</main>
</body>
</html>`;
}
