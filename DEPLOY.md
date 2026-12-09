# Deploying ATIL AI to Cloudflare (chat.atil.ltd)

ATIL AI runs on **Cloudflare Workers** using the [OpenNext Cloudflare adapter](https://opennext.js.org/cloudflare).
Cloudflare builds it straight from the private GitHub repository on every push.

## 0. Before you start

- The **atil.ltd** domain must be on the same Cloudflare account. Cloudflare then creates the
  `chat.atil.ltd` DNS record automatically on the first deploy (see `routes` in `wrangler.jsonc`).
- Use the **Workers Paid plan** ($5/month per account). The free plan allows only 10 ms of CPU per
  request: password checks (PBKDF2) and reading PDFs, Word and Excel files need more than that, and the
  bundle (~2.9 MiB gzipped) is right at the free plan's 3 MiB limit.
- No Docker or WSL is needed. Cloudflare builds the app itself from GitHub (step 3). A local build on
  Windows (`npm run cf:build`, `npm run preview`) also works and was tested on this project, though
  OpenNext does not officially guarantee Windows.

### Three compatibility fixes already in this repo (keep them)

| Fix | Why |
|---|---|
| `src/middleware.ts` instead of `src/proxy.ts` | Next.js 16's `proxy.ts` always runs on the Node.js runtime, which OpenNext supports only experimentally and which crashed on Workers. `middleware.ts` (deprecated but supported in Next.js 16) runs on the Edge runtime, which Workers support fully. |
| `"build": "next build --webpack"` | Turbopack's production chunk loader fails on Workers (`a.then is not a function`). `next dev` still uses Turbopack. Tailwind runs through `postcss.config.mjs` for both. |
| `scripts/cf-postbuild.mjs` | Inlines a manifest that Next.js 16.5 loads with a raw `require()` (unsupported on Workers), and removes local `.env` values from the bundle. |

## 1. Push to GitHub

The repository is safe to push: `.gitignore` excludes `.env*` (except `.env.example`), `team.local.json`
(the plaintext team passwords), `.dev.vars`, `.data/`, `.open-next/` and `.wrangler/`.

```bash
git init
git add .
git status          # check that .env.local, team.local.json and .dev.vars are NOT listed
git commit -m "ATIL AI"
git branch -M main
git remote add origin git@github.com:<org>/<private-repo>.git
git push -u origin main
```

## 2. Prepare the two secrets

```bash
# A NEW random session secret for production (do not reuse your local one)
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"

# The team accounts (hashes only), from team.local.json
npm run users:hash
```

Copy everything after `AUTH_USERS=` from the second command.

## 3. Create the Worker from the repository (Workers Builds)

Cloudflare dashboard → **Workers & Pages** → **Create** → **Import a repository** → choose the repo.

| Setting | Value |
|---|---|
| Project name | `atil-ai` (must match `name` in `wrangler.jsonc`) |
| Root directory | `atil-ai` if the repo contains the parent folder, otherwise `/` |
| Build command | `npm run cf:build` |
| Deploy command | `npx opennextjs-cloudflare deploy` |
| Build variable | `NODE_VERSION` = `24` |

`npm run cf:build` = `opennextjs-cloudflare build` + `scripts/cf-postbuild.mjs`. The second step works
around a Next.js 16.5 / OpenNext incompatibility (see the script) and removes
any values that OpenNext copied from local `.env*` files into the bundle, so production reads its settings
**only** from the Worker's variables and secrets.

## 4. Add the secrets

Worker → **Settings → Variables and Secrets** → **Add** → type **Secret**:

| Name | Value |
|---|---|
| `SESSION_SECRET` | the random string from step 2 |
| `AUTH_USERS` | the JSON from step 2 |
| `SCALESKUS_OAUTH_CLIENT_ID` | optional at first, see step 6 |

Or from a terminal: `npx wrangler secret put SESSION_SECRET` (it prompts for the value).

Non-secret settings (`APP_URL`, `AUTH_MODE`, `SCALESKUS_*`, `VISION_ALLOWED_HOSTS`, optional `AI_*`) are in the `vars`
block of `wrangler.jsonc`. Change them there and push.

Then **Deployments → Retry/Deploy** (or push any commit). Open **https://chat.atil.ltd**.

## 5. Recommended: put Cloudflare Access in front

The sign-in screen is public on the internet and the team passwords follow a guessable pattern.
Add a second lock that costs nothing for small teams:

Cloudflare **Zero Trust → Access → Applications → Add → Self-hosted** → domain `chat.atil.ltd` →
policy *Allow* → *Emails ending in* `@atil.ltd` (or a list of team emails). Team members then confirm a
one-time code sent to their work email before they even see the ATIL AI sign-in page.

## 6. ScaleSKUs connection

Each team member connects their own ScaleSKUs account in **Settings → MCP Connections**. The first
connection registers an "ATIL AI" OAuth client on ScaleSKUs with the redirect
`https://chat.atil.ltd/api/mcp/callback`. Workers have no disk to remember it, so:

1. Connect once.
2. Worker → **Logs**: find `mcp.client_registered` and copy its `client_id` (public, not a secret).
3. Save it as `SCALESKUS_OAUTH_CLIENT_ID` (step 4) so every Worker instance reuses it.

## Managing team accounts

1. Edit `team.local.json` (kept only on your computer; never commit it).
2. `npm run users:hash` → update the `AUTH_USERS` secret in Cloudflare. Saving a secret deploys it.

Removing someone = delete their entry and update the secret. Their current session ends within 12 hours;
to sign everyone out immediately, also change `SESSION_SECRET`.

## Testing the Worker locally (optional)

```bash
cp .dev.vars.example .dev.vars   # then fill in SESSION_SECRET and AUTH_USERS
npm run preview                  # http://localhost:8787
```

## Notes

- Chat history stays in each person's browser (IndexedDB). Nothing is stored on Cloudflare.
- Login rate limits are per Worker instance (in memory). Cloudflare Access (step 5) or a Cloudflare
  WAF rate-limiting rule on `/api/auth/password` gives a global limit.
- Optional ClamAV scanning (`CLAMAV_HOST`) needs a TCP-reachable clamd and is not used on Workers.
