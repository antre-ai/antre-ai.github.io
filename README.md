<p align="center">
  <a href="https://antre-ai.github.io/"><img src="public/favicon.svg" alt="Antre" width="96"></a>
</p>

# antre-ai.github.io

Source of <https://antre-ai.github.io/>, the public site of
[Antre](https://github.com/antre-ai/antre): the landing page here, the
documentation from the `docs/` folder of the main repository.

| Served at | Source |
|-----------|--------|
| `/` (EN), `/fr/` (FR) | `src/index.html` + `src/i18n/<locale>.json`, `src/assets/` |
| `/docs/` | `docs/` in antre-ai/antre (Astro, Pagefind search) |
| `/install.sh` | `install.sh` in antre-ai/antre |
| `/releases.json` | built from the antre-ai/antre GitHub releases (update checker manifest) |
| `/llms.txt`, `/.well-known/*` | `public/` |
| `/screenshots/*.png` | branch `site-screenshots` of antre-ai/antre, captured weekly by its Site screenshots workflow: desktop chat and settings, phone chat and sessions drawer, each as `<name>-dark.png` and `<name>-light.png` (the page shows the one matching its theme; placeholders until it has run) |
| brand images | `public/` (rendered, see below) |

Colors, type and spacing come from the app's design tokens
(`crates/web/ui/src/theme/tokens.css` in antre, copied at build time). Fonts
are self-hosted from `@fontsource-variable` packages: the site makes no
third-party requests and ships a strict Content-Security-Policy.

## How it deploys

```mermaid
flowchart LR
  push["push to main (this repo)"] --> changes
  dispatch["workflow_dispatch<br/>(optional antre ref)"] --> changes
  cron["hourly schedule"] --> changes{"antre main, latest<br/>release or this repo<br/>changed?"}
  changes -- no --> skip["skip"]
  changes -- yes --> build["build<br/>checkout antre (public, read-only)<br/>build docs + site"]
  build --> deploy["deploy-pages<br/>(OIDC, no stored secret)"]
  deploy --> web["https://antre-ai.github.io/"]
```

`.github/workflows/pages.yml` needs no secret: antre is public, so the build
checks it out anonymously (sparse: `docs/`, the theme tokens, `install.sh`),
and `actions/deploy-pages` uses a short-lived OIDC token. The scheduled run
compares `build.json` of the live site (antre commit, screenshots commit, this
repo's commit, latest release tag) with the current state and exits early when nothing
changed, so docs and release changes in antre go live within about an hour.
To publish right away, run the workflow by hand.

GitHub disables scheduled workflows of a public repository after 60 days
without activity in it. When that happens GitHub emails the admins; re-enable
the workflow in the Actions tab, or push anything here.

Docs changes are validated in antre itself (its Docs workflow builds them
with the same `/docs` base path and checks links on every pull request).

## Build locally

With antre checked out next to this repo (or anywhere, via `ANTRE_DIR`):

```bash
npm ci
npm ci --prefix ../antre/docs && npm run build --prefix ../antre/docs
ANTRE_DIR=../antre node scripts/build-site.mjs --require-docs
python3 -m http.server 4317 --bind 127.0.0.1 --directory dist
npm test
```

Put screenshots in `screenshots/` (or point `SCREENSHOTS_DIR` elsewhere) to see
them locally. `--offline` skips the GitHub API and writes an empty `releases.json`.

## Following another antre branch

The repository variable `ANTRE_REF` (default `main`) picks the antre branch the
docs, tokens and install script come from, for the scheduled and push runs
alike. Delete it once that branch is merged.

## Custom domain

One setting, the `SITE_DOMAIN` repository variable (a bare host such as
`antre.example`). Empty, everything targets `https://antre-ai.github.io`. Set,
the build uses `https://<domain>` for canonical links, the docs `site` URL and
the discovery files, and writes a `CNAME` file. With Pages deployed by
Actions the domain itself is configured in Settings → Pages (and verified for
the org); the file is only informative.

## Text and images

- Every landing-page string lives in `src/i18n/<locale>.json`; a key used in
  the template but missing from a locale fails the build. French uses the
  formal "vous". A new locale needs its JSON file (with `path`) and an entry
  in `LOCALES` in `scripts/build-site.mjs`.
- The theme follows the OS, live, until the visitor picks the other one with
  the toggle (`localStorage["antre-site-theme"]`; picking the OS theme again
  clears it). When the browser prefers the other locale, a banner offers it;
  following a language link or dismissing the banner is remembered in
  `localStorage["antre-site-lang"]`. There is no automatic redirect.
- The brand images in `public/` come from the Antre mark (cave arch and
  lantern dot): `favicon.svg` (app icon) and `antre-avatar.svg` (square
  avatar, also the GitHub org avatar). `npm run images` (Playwright, run
  `npx playwright install chromium` once) re-renders `og-social.png/.jpg`
  (EN), `og-social-fr.png`, `avatar.png`, `favicon-512.png`,
  `favicon-compact-512.png` and `apple-touch-icon.png` from them and
  `src/og-card.html`. `og-social.jpg` and `favicon-compact-512.png` are
  referenced by Antre's shared-session pages, keep the names.

## Install discovery manifests

`public/.well-known/antre-install.json` points agents at the install script
and at per-channel manifests. After a release, write them with the release
checksums:

```bash
node scripts/generate-install-release-manifest.mjs --version 20261201.01 \
  --checksums-file /path/to/release-checksums.txt
```

and commit the files it writes under `public/.well-known/antre-install/`.
