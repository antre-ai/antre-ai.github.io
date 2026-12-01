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
| `/screenshots/*.png` | branch `site-screenshots` of antre-ai/antre, captured weekly by its Site screenshots workflow: desktop chat and settings, phone chat and sessions drawer, each as `<name>-dark.png` and `<name>-light.png` (the page shows the one matching its theme; placeholders until it has run). The hero is the chat capture, desktop or phone by screen width; the screenshots section shows the others |
| brand images | `public/` (rendered, see below) |

Colors, type and spacing come from the app's design tokens
(`crates/web/ui/src/theme/tokens.css` in antre, copied at build time). Fonts
are self-hosted from `@fontsource-variable` packages: the site makes no
third-party requests and ships a strict Content-Security-Policy.

## How it deploys

```mermaid
flowchart LR
  push["push to main (this repo)"] --> build
  rebuild["antre's Site rebuild workflow<br/>(docs, changelog, tokens or install.sh<br/>on main, release, screenshots)"] -- "workflow_dispatch<br/>antre_ref = commit" --> build
  manual["manual run<br/>(optional antre_ref)"] --> build
  build["build<br/>checkout antre at antre_ref (public, read-only)<br/>build docs + site"] --> deploy["deploy-pages<br/>(OIDC, no stored secret)"]
  deploy --> web["https://antre-ai.github.io/"]
```

`.github/workflows/pages.yml` needs no secret: antre is public, so the build
checks it out anonymously (sparse: `docs/`, `CHANGELOG.md`, the theme tokens,
`install.sh`), and `actions/deploy-pages` uses a short-lived OIDC token.

Changes in antre reach the site through antre's `site-rebuild.yml`: it runs
on the relevant pushes to antre's `main`, after a release and after new
screenshots, and dispatches this workflow with the antre commit to build. It
authenticates with a GitHub App installed only on this repository, with only
Actions: write; the App and its two settings in antre are described under
"Automatic rebuilds" in antre's `docs/README.md`. Without the App, run this
workflow by hand to publish antre changes. `build.json` on the live site
records the antre, screenshots and site commits and the latest release tag the
deploy was built from.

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

## Previewing another antre branch

Run the Pages workflow by hand with `antre_ref` set to an antre branch, tag
or commit. The next push or dispatch goes back to antre's `main`.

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
