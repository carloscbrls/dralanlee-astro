# Staff portal template

The staff portal at `/portal/*` serves office files, training videos, and fill-in forms from Cloudflare. Staff sign in with the existing Cloudflare Access app **Dr. Lee Website Portal**. There is no second login.

Copy `functions/_lib/portal.config.js` for the next practice. That file holds the office name, colors, section list, sign-off modules, and quiz modules. Pages Functions and the Office Resources page read it.

Do not commit patient data, media, or policy PDFs. Those files live in R2. Do not commit API tokens or R2 keys.

## What ops sets

| Name | Where | Purpose |
| --- | --- | --- |
| `PORTAL_FILES` | Pages binding, R2 bucket `dralanlee-portal-files` | Videos, PDFs, images, captions, `manifest.json`, and quiz JSON |
| `PORTAL_DB` | Pages binding, D1 database `dralanlee-portal` | Sign-offs and quiz scores |
| `PORTAL_ADMINS` | Pages environment variable | Comma-separated staff emails allowed to open `/portal/admin/log` |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Upload machine only, never the repo | Optional. The upload script uses these for the S3 API. Otherwise it uses `wrangler`. |

`wrangler.toml` declares `PORTAL_FILES` and `PORTAL_DB`. `npm run build` does not read that file. Functions check for the bindings and show a coming-soon state when they are absent.

Before the first Pages deploy that applies `wrangler.toml`:

1. Create the R2 bucket `dralanlee-portal-files`.
2. Create the D1 database `dralanlee-portal`.
3. Replace `database_id` in `wrangler.toml` with the id from `npx wrangler d1 info dralanlee-portal`.

The placeholder id will fail that deploy if the database does not exist yet. Runtime code still starts without the bindings.

Set `PORTAL_ADMINS` in the Pages project (Production). Example: `office.manager@example.com,owner@example.com`. If it is empty, nobody can open the log.

Netlify keeps the existing 301 from `/portal` and `/portal/*` to `https://dralanlee.com/portal/:splat`. Do not copy those rules into `public/_redirects`.

## Access

The Access app is already in front of `dralanlee.com`, `www`, and `*.pages.dev`. `functions/_middleware.js` verifies `Cf-Access-Jwt-Assertion` and refuses `/portal` without it. Logged-out requests get 401 and no file bytes. Do not add another auth system.

The sign-off and quiz store the email from that token. A name typed into the form is not the identity.

## Manifest

Object key `manifest.json`:

```json
{
  "sections": [
    {
      "id": "training",
      "title": "Staff Security Training",
      "items": [
        {
          "key": "training/security-en.mp4",
          "title": "Security training",
          "lang": "en",
          "type": "video",
          "status": "published",
          "captions": "training/security-en.vtt"
        }
      ]
    }
  ]
}
```

`type` is `video`, `pdf`, or `image`. `status` is `published` or `hidden`. `lang` is `en` or `es`. Hidden items are not rendered and are not served. Captions are a `.vtt` key on a published video.

Office Resources loads this through `GET /portal/api/files` after sign-in. If the manifest is missing, the page says coming soon. If the manifest exists and a section has no published item, the page can show that section's fallback link from `portal.config.js`.

## Quizzes

Object key `quizzes/<module>-<lang>.json`, for example `quizzes/security-training-en.json`:

```json
{
  "title": "Staff security training",
  "questions": [
    { "q": "Where do office files stay?", "options": ["In the staff portal", "In a personal inbox"], "answer_index": 0 }
  ]
}
```

The browser receives the questions and options only. `answer_index` stays on the server. A score of 75% or higher (see `passPercent` in the config) is a pass.

## D1 migration

Run this once, by hand, against `dralanlee-portal`. Do not run it from CI.

```bash
npx wrangler d1 execute dralanlee-portal --remote --file=migrations/0001_portal_staff.sql
```

The schema is two tables, `signoffs` and `quiz_results`. Both store the Access email, a module id, and a timestamp. Quiz rows also store the language, score, and pass/fail. There is no patient column.

## Upload

Put files in section folders. A `.vtt` file beside a video with the same base name becomes that video's captions.

```text
staff-files/
  hipaa-program/start-here-en.pdf
  training/security-en.mp4
  training/security-en.vtt
  training/seguridad-es.mp4
```

```bash
node scripts/portal-upload.mjs ./staff-files --dry-run
node scripts/portal-upload.mjs ./staff-files --init
node scripts/portal-upload.mjs ./staff-files --status published
```

The default status is `hidden`. Publishing is an explicit `--status published`. Re-uploading a file does not flip a published item back to hidden. The first upload needs `--init` so a failed login cannot replace an existing manifest with an empty one.

The script shells out to `npx wrangler r2 object put <bucket>/<key> --file <path> --remote`. With `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY` set, it uses the R2 S3 endpoint instead. Those variables stay on the upload machine.

## Routes

| Route | Role |
| --- | --- |
| `/portal/office-resources/` | Sections, English/Español toggle, videos, PDFs, sign-off, quiz |
| `/portal/files/<key>` | Streams a published object. Supports `Range` for video seeking |
| `/portal/api/files` | Published manifest for the page |
| `/portal/api/me` | Access email and whether this person is an admin |
| `/portal/api/signoff` | Records a sign-off |
| `/portal/api/quiz` | Questions without the answer key, then the score |
| `/portal/admin/log` | Admin list. `?format=csv` downloads the same rows |

File responses use `Content-Disposition: inline`, `Cache-Control: private, no-store`, and `X-Robots-Tag: noindex`. Path traversal is rejected. Keys that are not published return 404.

## Checks

```bash
npm run build
npm run verify:portal
```

`scripts/verify-portal-gate.mjs` checks that logged-out `/portal/files/*`, `/portal/api/*`, the sign-off POST, and `/portal/admin/log` return 401 without file contents, that Range requests return 206, that hidden keys and traversal do not return bytes, and that quiz responses omit `answer_index`.
