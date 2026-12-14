import { applyLanguage, renderSectionMedia } from "../../functions/_lib/portal-view.js";

async function readJson(url, options) {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => null);
  return { response, body };
}

function setStatus(root, id, message, isError) {
  const node = root.querySelector(`#${id}`);
  if (!node) return;
  node.textContent = message;
  node.hidden = !message;
  node.classList.toggle("is-error", Boolean(isError));
}

async function loadIdentity(root) {
  const input = root.querySelector("#staff-email");
  const admin = root.querySelector("#admin-link");
  try {
    const { response, body } = await readJson("/portal/api/me", { headers: { accept: "application/json" } });
    if (!response.ok || !body) return;
    if (input && typeof body.email === "string") input.value = body.email;
    if (admin && body.admin === true) admin.hidden = false;
  } catch {
    /* The server still records the Access email on submit. */
  }
}

async function loadFiles(root, paintLang) {
  const status = root.querySelector("#files-status");
  try {
    const { response, body } = await readJson("/portal/api/files", { headers: { accept: "application/json" } });
    if (!response.ok || !body || body.comingSoon) return;
    if (status) status.hidden = true;
    for (const section of body.sections || []) {
      if (!/^[a-z0-9-]{1,64}$/.test(section?.id || "")) continue;
      const slot = root.querySelector(`[data-media-for="${section.id}"]`);
      if (!slot) continue;
      slot.innerHTML = renderSectionMedia(section);
    }
    paintLang();
  } catch {
    if (status) status.hidden = false;
  }
}

function wireSignoff(root) {
  const form = root.querySelector("#signoff-form");
  if (!form) return;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const moduleId = new FormData(form).get("module_id");
    const acknowledged = form.querySelector('input[name="acknowledged"]')?.checked === true;
    setStatus(root, "signoff-status", "Saving…", false);
    try {
      const { response, body } = await readJson("/portal/api/signoff", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ module_id: moduleId, acknowledged }),
      });
      if (!response.ok) {
        const message = body?.error === "acknowledgement_required"
          ? "Check the box to confirm you have read and understand this module."
          : body?.error === "not_configured"
            ? "Sign-off is not available yet."
            : "Sign-off could not be saved.";
        setStatus(root, "signoff-status", message, true);
        return;
      }
      setStatus(root, "signoff-status", `Sign-off recorded for ${body.email}.`, false);
      form.querySelector('input[name="acknowledged"]').checked = false;
    } catch {
      setStatus(root, "signoff-status", "Sign-off could not be saved.", true);
    }
  });
}

function renderQuestions(questions) {
  return questions.map((question, index) => {
    const options = (question.options || []).map((option, optionIndex) => `
      <label class="choice">
        <input type="radio" name="q${index}" value="${optionIndex}" required>
        <span></span>
      </label>`).join("");
    return `<fieldset class="question"><legend></legend><div class="choices">${options}</div></fieldset>`;
  }).join("");
}

function fillQuestions(container, questions) {
  container.innerHTML = renderQuestions(questions);
  const legends = container.querySelectorAll("legend");
  const choiceLabels = container.querySelectorAll(".choice span");
  let cursor = 0;
  questions.forEach((question, index) => {
    legends[index].textContent = question.q || "";
    (question.options || []).forEach((option) => {
      if (choiceLabels[cursor]) choiceLabels[cursor].textContent = option;
      cursor += 1;
    });
  });
}

async function loadQuiz(root, lang) {
  const form = root.querySelector("#quiz-form");
  if (!form) return;
  const moduleId = new FormData(form).get("module");
  const container = form.querySelector("#quiz-questions");
  const submit = form.querySelector("#quiz-submit");
  setStatus(root, "quiz-status", "", false);
  if (submit) submit.hidden = true;
  if (container) container.innerHTML = "";
  form.dataset.loaded = "";
  try {
    const { response, body } = await readJson(
      `/portal/api/quiz?module=${encodeURIComponent(String(moduleId || ""))}&lang=${lang === "es" ? "es" : "en"}`,
      { headers: { accept: "application/json" } },
    );
    if (!response.ok || !body || body.comingSoon || !Array.isArray(body.questions) || !body.questions.length) {
      setStatus(root, "quiz-status", "This quiz is not available yet.", false);
      return;
    }
    if (JSON.stringify(body).includes("answer_index")) {
      setStatus(root, "quiz-status", "This quiz is not available yet.", true);
      return;
    }
    const title = form.querySelector("#quiz-title");
    if (title) title.textContent = body.title || "";
    fillQuestions(container, body.questions);
    form.dataset.loaded = "yes";
    if (submit) submit.hidden = false;
  } catch {
    setStatus(root, "quiz-status", "This quiz is not available yet.", true);
  }
}

function wireQuiz(root, getLang) {
  const form = root.querySelector("#quiz-form");
  if (!form) return;
  form.querySelector("#quiz-load")?.addEventListener("click", () => loadQuiz(root, getLang()));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (form.dataset.loaded !== "yes") {
      setStatus(root, "quiz-status", "Show the questions first.", true);
      return;
    }
    const questions = [...form.querySelectorAll("fieldset")];
    const answers = questions.map((_, index) => {
      const selected = form.querySelector(`input[name="q${index}"]:checked`);
      return selected ? Number(selected.value) : null;
    });
    if (answers.some((answer) => answer == null)) {
      setStatus(root, "quiz-status", "Answer every question.", true);
      return;
    }
    setStatus(root, "quiz-status", "Scoring…", false);
    try {
      const { response, body } = await readJson("/portal/api/quiz", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          module: new FormData(form).get("module"),
          lang: getLang(),
          answers,
        }),
      });
      if (!response.ok || !body || typeof body.score !== "number") {
        setStatus(root, "quiz-status", body?.error === "not_configured"
          ? "Quiz results are not available yet."
          : "The quiz could not be scored.", true);
        return;
      }
      const passMark = root.querySelector("#quiz-form")?.dataset.pass || "75";
      const result = body.passed
        ? `Score ${body.score}%. Passed.`
        : `Score ${body.score}%. Not passed yet. ${passMark}% is required.`;
      setStatus(root, "quiz-status", result, false);
    } catch {
      setStatus(root, "quiz-status", "The quiz could not be scored.", true);
    }
  });
}

export function startOfficePage() {
  const root = document.querySelector("[data-portal-office]");
  if (!root) return;
  let lang = "en";
  const paintLang = () => applyLanguage(root, lang);
  root.querySelectorAll("[data-set-lang]").forEach((button) => {
    button.addEventListener("click", () => {
      lang = button.getAttribute("data-set-lang") === "es" ? "es" : "en";
      root.querySelectorAll("[data-set-lang]").forEach((item) => {
        const on = item === button;
        item.setAttribute("aria-pressed", on ? "true" : "false");
      });
      document.documentElement.lang = lang;
      paintLang();
      if (root.querySelector("#quiz-form")?.dataset.loaded === "yes") loadQuiz(root, lang);
    });
  });
  loadIdentity(root);
  loadFiles(root, paintLang);
  wireSignoff(root);
  wireQuiz(root, () => lang);
}
