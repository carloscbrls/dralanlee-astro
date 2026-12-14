import { onRequest as apiRequest } from "../functions/portal/api/[[path]].js";
import { onRequest as filesRequest } from "../functions/portal/files/[[path]].js";
import { onRequest as adminRequest } from "../functions/portal/admin/[[path]].js";
import {
  buildUploadPlan,
  gradeQuiz,
  mergeManifest,
  publicQuiz,
  viewModel,
} from "../functions/_lib/portal-content.js";
import { renderItem, renderSectionMedia } from "../functions/_lib/portal-view.js";

const VIDEO = new TextEncoder().encode("abcdefghijklmnopqrst");
const HIDDEN = new TextEncoder().encode("HIDDEN-BYTES-SENTINEL");
const QUIZ_SENTINEL = "ANSWERKEY-SENTINEL";

const manifest = {
  sections: [
    {
      id: "training",
      title: "Staff Security Training",
      items: [
        {
          key: "training/security-en.mp4",
          title: "Security training",
          lang: "en",
          type: "video",
          status: "published",
          captions: "training/security-en.vtt",
        },
        {
          key: "training/secret-en.mp4",
          title: "HIDDEN-TITLE-SENTINEL",
          lang: "en",
          type: "video",
          status: "hidden",
        },
      ],
    },
    {
      id: "hipaa-program",
      title: "HIPAA Program",
      items: [
        {
          key: "hipaa/start-en.pdf",
          title: "00 Start Here",
          lang: "en",
          type: "pdf",
          status: "published",
        },
      ],
    },
  ],
};

const quiz = {
  title: "Safety",
  secret_note: QUIZ_SENTINEL,
  questions: [
    {
      q: "Which habit is safer?",
      options: ["Share a password", "Lock the screen", "Email a chart home"],
      answer_index: 1,
      note: QUIZ_SENTINEL,
    },
  ],
};

function jsonBytes(value) {
  return new TextEncoder().encode(JSON.stringify(value));
}

function mockBucket(entries) {
  const map = new Map(entries);
  const calls = [];
  return {
    calls,
    async head(key) {
      calls.push(["head", key]);
      const obj = map.get(key);
      if (!obj) return null;
      return { size: obj.bytes.byteLength };
    },
    async get(key, options) {
      calls.push(["get", key]);
      const obj = map.get(key);
      if (!obj) return null;
      let slice = obj.bytes;
      if (options?.range) {
        const { offset, length } = options.range;
        slice = obj.bytes.subarray(offset, offset + length);
      }
      return {
        size: obj.bytes.byteLength,
        body: slice,
        async json() {
          return JSON.parse(new TextDecoder().decode(obj.bytes));
        },
        async text() {
          return new TextDecoder().decode(obj.bytes);
        },
      };
    },
  };
}

function explodingBucket() {
  const boom = () => {
    throw new Error("bucket must not be read");
  };
  return { head: boom, get: boom };
}

function mockDb() {
  const signoffs = [];
  const quizzes = [];
  return {
    signoffs,
    quizzes,
    prepare(sql) {
      const stmt = {
        _args: [],
        bind(...args) {
          this._args = args;
          return this;
        },
        async run() {
          if (sql.includes("INSERT INTO signoffs")) {
            signoffs.push({
              email: this._args[0],
              module_id: this._args[1],
              acknowledged: 1,
              created_at: this._args[2],
            });
          } else if (sql.includes("INSERT INTO quiz_results")) {
            quizzes.push({
              email: this._args[0],
              module_id: this._args[1],
              lang: this._args[2],
              score: this._args[3],
              passed: this._args[4],
              created_at: this._args[5],
            });
          } else {
            throw new Error(`unexpected sql ${sql}`);
          }
          return { success: true };
        },
        async all() {
          const sort = (rows) => [...rows].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
          if (sql.includes("FROM signoffs")) return { results: sort(signoffs) };
          if (sql.includes("FROM quiz_results")) return { results: sort(quizzes) };
          throw new Error(`unexpected sql ${sql}`);
        },
      };
      return stmt;
    },
  };
}

function staffBucket() {
  return mockBucket([
    ["manifest.json", { bytes: jsonBytes(manifest) }],
    ["training/security-en.mp4", { bytes: VIDEO }],
    ["training/security-en.vtt", { bytes: new TextEncoder().encode("WEBVTT\n\n00:00.000 --> 00:01.000\nHello") }],
    ["training/secret-en.mp4", { bytes: HIDDEN }],
    ["hipaa/start-en.pdf", { bytes: new TextEncoder().encode("%PDF-1.4 staff policy") }],
    [`quizzes/security-training-en.json`, { bytes: jsonBytes(quiz) }],
  ]);
}

async function assertLoggedOut(handlePortalRequest, deps, url, init) {
  let called = false;
  const response = await handlePortalRequest({
    request: new Request(url, init),
    env: {},
    async next() {
      called = true;
      return new Response("HIDDEN-BYTES-SENTINEL VIDEO-BYTES ANSWERKEY-SENTINEL", { status: 200 });
    },
  }, deps);
  const body = await response.text();
  if (response.status !== 401) throw new Error(`${url} logged out status ${response.status}`);
  if (called) throw new Error(`${url} logged out rendered the handler`);
  for (const leak of ["HIDDEN-BYTES-SENTINEL", "VIDEO-BYTES", "ANSWERKEY-SENTINEL", "abcdefghijklmnopqrst"]) {
    if (body.includes(leak)) throw new Error(`${url} logged out leaked ${leak}`);
  }
}

export async function runStaffPortalChecks({ assert, sign, claims, deps, loggedInToken, handlePortalRequest }) {
  await assertLoggedOut(handlePortalRequest, deps, "https://dralanlee.com/portal/files/training/security-en.mp4");
  await assertLoggedOut(handlePortalRequest, deps, "https://dralanlee.com/portal/api/files");
  await assertLoggedOut(handlePortalRequest, deps, "https://dralanlee.com/portal/api/signoff", { method: "POST" });
  await assertLoggedOut(handlePortalRequest, deps, "https://dralanlee.com/portal/api/quiz?module=security-training&lang=en");
  await assertLoggedOut(handlePortalRequest, deps, "https://dralanlee.com/portal/admin/log");

  const loggedOutFiles = await filesRequest({
    request: new Request("https://dralanlee.com/portal/files/training/security-en.mp4"),
    env: { PORTAL_FILES: explodingBucket() },
    data: deps,
  });
  const loggedOutBody = await loggedOutFiles.text();
  assert(loggedOutFiles.status === 401, "logged-out /portal/files must be 401 from the file handler");
  assert(!loggedOutBody.includes("abcdefghijklmnopqrst"), "logged-out file handler leaked bytes");

  const loggedOutApi = await apiRequest({
    request: new Request("https://dralanlee.com/portal/api/files"),
    env: { PORTAL_FILES: explodingBucket() },
    data: deps,
  });
  assert(loggedOutApi.status === 401, "logged-out /portal/api/files must be 401");
  assert(!(await loggedOutApi.text()).includes("HIDDEN-TITLE-SENTINEL"), "logged-out manifest leaked a hidden title");

  const loggedOutPost = await apiRequest({
    request: new Request("https://dralanlee.com/portal/api/signoff", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ module_id: "hipaa-policies", acknowledged: true, email: "attacker@evil.com" }),
    }),
    env: { PORTAL_DB: mockDb() },
    data: deps,
  });
  assert(loggedOutPost.status === 401, "logged-out sign-off POST must be 401");

  const loggedOutAdmin = await adminRequest({
    request: new Request("https://dralanlee.com/portal/admin/log"),
    env: { PORTAL_ADMINS: "admin@example.com", PORTAL_DB: mockDb() },
    data: deps,
  });
  assert(loggedOutAdmin.status === 401, "logged-out /portal/admin/log must be 401");
  assert(!(await loggedOutAdmin.text()).includes("admin@example.com"), "logged-out admin page leaked an email");

  const bucket = staffBucket();
  const headers = { "Cf-Access-Jwt-Assertion": loggedInToken };
  const partial = await filesRequest({
    request: new Request("https://dralanlee.com/portal/files/training/security-en.mp4", {
      headers: { ...headers, range: "bytes=0-4" },
    }),
    env: { PORTAL_FILES: bucket },
    data: deps,
  });
  const partialBody = await partial.text();
  assert(partial.status === 206, "Range request must return 206");
  assert(partialBody === "abcde", "Range body must be the requested bytes");
  assert(partial.headers.get("content-range") === "bytes 0-4/20", "Content-Range must describe the slice");
  assert(partial.headers.get("content-type") === "video/mp4", "video content type");
  assert(partial.headers.get("content-disposition") === 'inline; filename="security-en.mp4"', "inline disposition");
  assert(partial.headers.get("cache-control") === "private, no-store", "file responses are private");
  assert(partial.headers.get("x-robots-tag").includes("noindex"), "file responses are noindex");
  assert(partial.headers.get("accept-ranges") === "bytes", "Accept-Ranges is advertised");

  const suffix = await filesRequest({
    request: new Request("https://dralanlee.com/portal/files/training/security-en.mp4", {
      headers: { ...headers, range: "bytes=-4" },
    }),
    env: { PORTAL_FILES: bucket },
    data: deps,
  });
  assert(suffix.status === 206, "suffix Range must return 206");
  assert(await suffix.text() === "qrst", "suffix Range returns the last bytes");
  assert(suffix.headers.get("content-range") === "bytes 16-19/20", "suffix Content-Range");

  const tooFar = await filesRequest({
    request: new Request("https://dralanlee.com/portal/files/training/security-en.mp4", {
      headers: { ...headers, range: "bytes=100-110" },
    }),
    env: { PORTAL_FILES: bucket },
    data: deps,
  });
  const tooFarBody = await tooFar.text();
  assert(tooFar.status === 416, "unsatisfiable Range returns 416");
  assert(tooFar.headers.get("content-range") === "bytes */20", "416 advertises the object size");
  assert(!tooFarBody.includes("abcdefghijklmnopqrst"), "416 must not include the file");

  const hidden = await filesRequest({
    request: new Request("https://dralanlee.com/portal/files/training/secret-en.mp4", { headers }),
    env: { PORTAL_FILES: bucket },
    data: deps,
  });
  const hiddenBody = await hidden.text();
  assert(hidden.status === 404, "hidden keys return 404");
  assert(!hiddenBody.includes("HIDDEN-BYTES-SENTINEL"), "hidden 404 leaked bytes");
  assert(!bucket.calls.some((call) => call[0] === "head" && call[1] === "training/secret-en.mp4"), "hidden key was not opened");

  const traversalBucket = staffBucket();
  const traversal = await filesRequest({
    request: new Request("https://dralanlee.com/portal/files/videos/..%2Fsecret-en.mp4", { headers }),
    env: { PORTAL_FILES: traversalBucket },
    data: deps,
  });
  assert(traversal.status === 400, "path traversal is rejected");
  assert(traversalBucket.calls.length === 0, "traversal must not touch the bucket");
  assert(!(await traversal.text()).includes("HIDDEN-BYTES-SENTINEL"), "traversal leaked bytes");

  const encodedDots = await filesRequest({
    request: new Request("https://dralanlee.com/portal/files/%2e%2e%2fsecret-en.mp4", { headers }),
    env: { PORTAL_FILES: explodingBucket() },
    data: deps,
  });
  assert(encodedDots.status === 400 || encodedDots.status === 404, "encoded traversal is rejected");

  const pdf = await filesRequest({
    request: new Request("https://dralanlee.com/portal/files/hipaa%2Fstart-en.pdf", { headers }),
    env: { PORTAL_FILES: bucket },
    data: deps,
  });
  assert(pdf.status === 200, "encoded slash still serves a published pdf");
  assert(pdf.headers.get("content-type") === "application/pdf", "pdf content type");
  assert(pdf.headers.get("content-disposition").startsWith("inline;"), "pdf is inline");

  const captions = await filesRequest({
    request: new Request("https://dralanlee.com/portal/files/training/security-en.vtt", { headers }),
    env: { PORTAL_FILES: bucket },
    data: deps,
  });
  assert(captions.status === 200, "captions for a published video are served");
  assert(captions.headers.get("content-type").startsWith("text/vtt"), "vtt content type");

  const quizFile = await filesRequest({
    request: new Request("https://dralanlee.com/portal/files/quizzes/security-training-en.json", { headers }),
    env: { PORTAL_FILES: bucket },
    data: deps,
  });
  assert(quizFile.status === 404, "quiz JSON is not served as a file");
  assert(!(await quizFile.text()).includes(QUIZ_SENTINEL), "quiz file route leaked the answer key");

  const catalog = await apiRequest({
    request: new Request("https://dralanlee.com/portal/api/files", { headers }),
    env: { PORTAL_FILES: bucket },
    data: deps,
  });
  const catalogBody = await catalog.text();
  assert(catalog.status === 200, "signed-in manifest endpoint returns 200");
  assert(!catalogBody.includes("HIDDEN-TITLE-SENTINEL"), "manifest endpoint hid the hidden title");
  assert(!catalogBody.includes("secret-en.mp4"), "manifest endpoint hid the hidden key");
  assert(catalogBody.includes("/portal/files/training/security-en.mp4"), "published video is listed");
  const catalogJson = JSON.parse(catalogBody);
  const training = catalogJson.sections.find((section) => section.id === "training");
  const hipaa = catalogJson.sections.find((section) => section.id === "hipaa-program");
  assert(!training.fallbacks, "a section with a published video does not include a Drive fallback");
  assert(!hipaa.fallbacks, "a section with a published pdf does not include a Drive fallback");
  assert(training.items.length === 1 && training.items[0].captions.endsWith("security-en.vtt"), "published video keeps its captions link");
  const forms = catalogJson.sections.find((section) => section.id === "new-patient-forms");
  assert(forms.items.length === 0 && forms.fallbacks.some((item) => item.href.includes("drive.google.com")), "a section with no published item can fall back");

  const missing = await apiRequest({
    request: new Request("https://dralanlee.com/portal/api/files", { headers }),
    env: {},
    data: deps,
  });
  const missingJson = await missing.json();
  assert(missing.status === 200 && missingJson.comingSoon === true, "missing binding is a coming-soon manifest");
  assert(!JSON.stringify(missingJson).includes("drive.google.com"), "coming soon does not include Drive fallbacks");

  const model = viewModel(manifest);
  assert(!JSON.stringify(model).includes("HIDDEN-TITLE-SENTINEL"), "view model drops hidden items");
  const hipaaModel = model.sections.find((section) => section.id === "hipaa-program");
  assert(!hipaaModel.fallbacks, "a section with a published file has no fallback");
  const empty = viewModel({
    sections: [{ id: "hipaa-program", title: "HIPAA Program", items: [{ key: "hipaa/start-en.pdf", title: "Hidden", lang: "en", type: "pdf", status: "hidden" }] }],
  });
  assert(empty.comingSoon === false, "an existing manifest is not the missing-manifest state");
  assert(empty.sections.find((section) => section.id === "hipaa-program").fallbacks.length > 0, "a section with no published item can fall back");
  assert(!JSON.stringify(empty).includes("Hidden"), "hidden item title is not a fallback");

  const media = renderSectionMedia({
    items: [{
      title: '<script>alert(1)</script>',
      lang: "en",
      type: "video",
      href: "/portal/files/training/security-en.mp4",
      captions: "/portal/files/training/security-en.vtt",
    }],
  });
  assert(media.includes('controls'), "video element has controls");
  assert(media.includes('preload="metadata"'), "video preloads metadata");
  assert(media.includes("<track"), "video can include a captions track");
  assert(!media.includes("<script>"), "item titles are escaped");
  const pdfHtml = renderItem({ title: "Policy", lang: "es", type: "pdf", href: "/portal/files/hipaa/start-en.pdf" });
  assert(pdfHtml.includes("<iframe"), "pdf opens in an iframe");
  assert(pdfHtml.includes('data-portal-lang="es"'), "items keep their language");

  const db = mockDb();
  const signoff = await apiRequest({
    request: new Request("https://dralanlee.com/portal/api/signoff", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        email: "attacker@evil.com",
        name: "Eve",
        module_id: "hipaa-policies",
        acknowledged: true,
      }),
    }),
    env: { PORTAL_DB: db },
    data: deps,
  });
  const signoffBody = await signoff.json();
  assert(signoff.status === 200, "sign-off from a signed-in staff member is stored");
  assert(signoffBody.email === "staff@example.com", "stored identity is the Access email");
  assert(db.signoffs.length === 1 && db.signoffs[0].email === "staff@example.com", "database row uses the Access email");
  assert(db.signoffs[0].module_id === "hipaa-policies", "module id is stored");
  assert(/^\d{4}-\d{2}-\d{2}T/.test(db.signoffs[0].created_at), "sign-off has a server timestamp");
  assert(!JSON.stringify(signoffBody).includes("attacker@evil.com"), "client-supplied email is not echoed");
  assert(!JSON.stringify(signoffBody).includes("Eve"), "client-supplied name is not stored in the response");

  const noBox = await apiRequest({
    request: new Request("https://dralanlee.com/portal/api/signoff", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ module_id: "hipaa-policies", acknowledged: false }),
    }),
    env: { PORTAL_DB: db },
    data: deps,
  });
  assert(noBox.status === 400, "sign-off without the checkbox is rejected");
  assert(db.signoffs.length === 1, "rejected sign-off is not stored");

  const unmigrated = await apiRequest({
    request: new Request("https://dralanlee.com/portal/api/signoff", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ module_id: "hipaa-policies", acknowledged: true }),
    }),
    env: {
      PORTAL_DB: {
        prepare() {
          return { bind() { return this; }, async run() { throw new Error("no such table: signoffs"); } };
        },
      },
    },
    data: deps,
  });
  const unmigratedBody = await unmigrated.text();
  assert(unmigrated.status === 503, "a missing sign-off table is not a 500");
  assert(!unmigratedBody.includes("no such table"), "database errors are not returned to the browser");

  const quizGet = await apiRequest({
    request: new Request("https://dralanlee.com/portal/api/quiz?module=security-training&lang=en", { headers }),
    env: { PORTAL_FILES: bucket },
    data: deps,
  });
  const quizGetText = await quizGet.text();
  assert(quizGet.status === 200, "quiz questions are available to signed-in staff");
  assert(!quizGetText.includes("answer_index"), "quiz GET does not contain answer_index");
  assert(!quizGetText.includes(QUIZ_SENTINEL), "quiz GET does not contain the answer-key sentinel");
  const quizJson = JSON.parse(quizGetText);
  assert(quizJson.questions[0].options.length === 3, "options are sent to the browser");
  assert(quizJson.questions[0].answer_index === undefined, "answer index is not a response field");

  const quizPost = await apiRequest({
    request: new Request("https://dralanlee.com/portal/api/quiz", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({
        module: "security-training",
        lang: "en",
        answers: [1],
        email: "attacker@evil.com",
        answer_index: 1,
      }),
    }),
    env: { PORTAL_FILES: bucket, PORTAL_DB: db },
    data: deps,
  });
  const quizPostText = await quizPost.text();
  assert(quizPost.status === 200, "quiz grade is stored");
  assert(!quizPostText.includes("answer_index"), "quiz grade does not contain answer_index");
  assert(!quizPostText.includes(QUIZ_SENTINEL), "quiz grade does not contain the answer key");
  const quizResult = JSON.parse(quizPostText);
  assert(quizResult.score === 100 && quizResult.passed === true, "a correct quiz passes at 75%");
  assert(quizResult.email === "staff@example.com", "quiz row uses the Access email");
  assert(db.quizzes[0].email === "staff@example.com", "quiz database row uses the Access email");

  const boundary = {
    questions: [0, 1, 2, 3].map(() => ({ q: "q", options: ["n", "y"], answer_index: 1 })),
  };
  assert(gradeQuiz(boundary, [1, 1, 1, 0]).score === 75 && gradeQuiz(boundary, [1, 1, 1, 0]).passed === true, "75% is a pass");
  assert(gradeQuiz(boundary, [1, 1, 0, 0]).passed === false, "below 75% is not a pass");
  assert(!JSON.stringify(publicQuiz(boundary)).includes("answer_index"), "public quiz strips the key");

  const staffAdmin = await adminRequest({
    request: new Request("https://dralanlee.com/portal/admin/log", { headers }),
    env: { PORTAL_ADMINS: "admin@example.com", PORTAL_DB: db },
    data: deps,
  });
  const staffAdminBody = await staffAdmin.text();
  assert(staffAdmin.status === 403, "staff who are not on PORTAL_ADMINS get 403");
  assert(!staffAdminBody.includes("staff@example.com"), "forbidden log does not list rows");
  assert(!staffAdminBody.includes("100"), "forbidden log does not list scores");

  const adminToken = sign(claims({ email: "Admin@Example.com" }));
  const adminPage = await adminRequest({
    request: new Request("https://dralanlee.com/portal/admin/log", {
      headers: { "Cf-Access-Jwt-Assertion": adminToken },
    }),
    env: { PORTAL_ADMINS: "admin@example.com", PORTAL_DB: db },
    data: deps,
  });
  const adminHtml = await adminPage.text();
  assert(adminPage.status === 200, "allowlisted admin can open the log");
  assert(adminHtml.includes("staff@example.com"), "admin log lists the sign-off email");
  assert(adminHtml.includes("hipaa-policies"), "admin log lists the module");
  assert(adminHtml.includes("100%"), "admin log lists the quiz score");
  assert(adminPage.headers.get("x-robots-tag").includes("noindex"), "admin log is noindex");

  const csv = await adminRequest({
    request: new Request("https://dralanlee.com/portal/admin/log?format=csv", {
      headers: { "Cf-Access-Jwt-Assertion": adminToken },
    }),
    env: { PORTAL_ADMINS: "admin@example.com", PORTAL_DB: db },
    data: deps,
  });
  const csvBody = await csv.text();
  assert(csv.status === 200, "admin csv export returns 200");
  assert(csv.headers.get("content-type").includes("text/csv"), "csv content type");
  assert(csv.headers.get("content-disposition").includes("staff-log.csv"), "csv download name");
  assert(csvBody.includes("staff@example.com"), "csv includes the staff email");
  assert(!csvBody.includes("answer_index"), "csv has no answer key");

  const plan = buildUploadPlan([
    "training/security-en.mp4",
    "training/security-en.vtt",
    "training/../secret.mp4",
    "hipaa-program/start-here-es.pdf",
  ]);
  assert(plan.files.length === 2, "upload plan keeps real media and drops traversal");
  assert(plan.files.find((file) => file.key === "training/security-en.mp4").captions === "training/security-en.vtt", "matching vtt is attached");
  const merged = mergeManifest({ sections: [] }, plan.files.map((file) => ({
    sectionId: file.sectionId,
    key: file.key,
    title: file.title,
    lang: file.lang,
    type: file.type,
    captions: file.captions,
  })));
  assert(merged.sections.every((section) => section.items.every((item) => item.status === "hidden")), "new uploads default to hidden");
  const again = mergeManifest(merged, [{
    sectionId: "training",
    key: "training/security-en.mp4",
    title: "Security training",
    lang: "en",
    type: "video",
    status: "hidden",
  }]);
  merged.sections[0].items[0].status = "published";
  const kept = mergeManifest(merged, [{
    sectionId: "training",
    key: "training/security-en.mp4",
    title: "Security training",
    lang: "en",
    type: "video",
    status: "hidden",
  }]);
  assert(kept.sections[0].items[0].status === "published", "re-upload does not unpublish");
  assert(again.sections[0].items[0].status === "hidden", "a hidden item stays hidden");

  console.log("staff file, quiz, and admin checks passed");
}
