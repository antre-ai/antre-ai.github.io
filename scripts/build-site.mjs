// Builds https://antre-ai.github.io/: the landing page (EN at /, FR at /fr/), public files,
// and, from a checkout of antre-ai/antre, the docs under /docs/, install.sh and the
// design tokens. See README.md for the deployment flow.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const DEFAULT_ORIGIN = "https://antre-ai.github.io";
export const SOURCE_REPO = "antre-ai/antre";
const DEFAULT_HOST = new URL(DEFAULT_ORIGIN).host;
const LOCALES = ["en", "fr"];

const FONT_PACKAGES = [
	{ pkg: "@fontsource-variable/geologica", family: "Geologica" },
	{ pkg: "@fontsource-variable/atkinson-hyperlegible-next", family: "Atkinson Hyperlegible Next" },
	{ pkg: "@fontsource-variable/atkinson-hyperlegible-mono", family: "Atkinson Hyperlegible Mono" },
];
const FONT_SUBSETS = new Set(["latin", "latin-ext"]);
// App screenshots published by antre's Site screenshots workflow on its site-screenshots branch.
// Each slot is captured as `<name>-dark.png` and `<name>-light.png` (`<name>.png` alone also works),
// at `scale` device pixels per CSS pixel.
export const SCREENSHOTS = {
	chat: { name: "chat-desktop", scale: 2 },
	settings: { name: "settings-desktop", scale: 2 },
	phone: { name: "chat-phone", scale: 3 },
	drawer: { name: "drawer-phone", scale: 3 },
};
const THEMES = ["dark", "light"];
// The screenshots section; the chat capture (desktop and phone) is the hero.
const GALLERY_SLOTS = ["settings", "phone", "drawer"];
// Below this viewport width the hero shows the phone capture; matches the `.hero-shot` media query in site.css.
const HERO_PHONE_MAX_WIDTH = 559;
// Text files under public/ that name the site host; it is swapped for the custom domain when set.
const HOST_FILES = ["llms.txt", ".well-known"];

/** Validates SITE_DOMAIN: a bare host name, never a URL or anything that could break out of HTML or CNAME. */
export function resolveOrigin(domain) {
	const value = (domain ?? "").trim().toLowerCase();
	if (!value) return { origin: DEFAULT_ORIGIN, cname: null };
	if (!/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value)) {
		throw new Error(`SITE_DOMAIN must be a bare host name like antre.example, got ${JSON.stringify(domain)}`);
	}
	return { origin: `https://${value}`, cname: value };
}

/** Replaces {{key}} with the locale string or a global; an unknown key is a build error. */
export function renderTemplate(template, strings, globals) {
	return template.replace(/\{\{([\w.]+)\}\}/g, (_, key) => {
		const value = strings[key] ?? globals[key];
		if (value === undefined) throw new Error(`Unknown template key: ${key}`);
		return String(value);
	});
}

/** Keeps the latin and latin-ext faces of a fontsource stylesheet, renamed to the token family and pointed at /fonts/. */
export function fontFaces(css, family) {
	const faces = [];
	for (const match of css.matchAll(/\/\*\s*([\w-]+)\s*\*\/\s*(@font-face\s*\{[^}]*\})/g)) {
		const [, name, block] = match;
		const subset = name.match(/-(latin-ext|latin)-wght-/)?.[1];
		if (!FONT_SUBSETS.has(subset)) continue;
		const file = block.match(/url\(\.\/files\/([\w.-]+\.woff2)\)/)?.[1];
		if (!file) continue;
		faces.push({
			file,
			css: block
				.replace(/font-family:\s*'[^']+'/, `font-family: '${family}'`)
				.replace(/url\(\.\/files\//, "url(/fonts/"),
		});
	}
	return faces;
}

/**
 * The update checker's manifest (crates/gateway/src/update_check.rs): the newest published
 * release as `stable`, and the newest pre-release as `unstable` when it is more recent.
 */
export function releasesManifest(releases) {
	const published = releases
		.filter((release) => !release.draft && release.published_at)
		.sort((a, b) => b.published_at.localeCompare(a.published_at));
	const entry = (release) => ({ version: release.tag_name.replace(/^v/, ""), release_url: release.html_url });
	const stable = published.find((release) => !release.prerelease);
	const unstable = published.find((release) => release.prerelease);
	const manifest = {};
	if (stable) manifest.stable = entry(stable);
	if (unstable && (!stable || unstable.published_at > stable.published_at)) manifest.unstable = entry(unstable);
	return manifest;
}

async function fetchReleases(fetchImpl, token) {
	const headers = { accept: "application/vnd.github+json", "user-agent": "antre-site-build" };
	if (token) headers.authorization = `Bearer ${token}`;
	const response = await fetchImpl(`https://api.github.com/repos/${SOURCE_REPO}/releases?per_page=30`, { headers });
	if (!response.ok) throw new Error(`GitHub releases API answered ${response.status}`);
	return response.json();
}

function escapeAttr(value) {
	return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

/** Width and height from a PNG header, or null when the buffer is not a PNG. */
export function pngSize(buffer) {
	if (buffer.length < 24 || buffer.toString("ascii", 1, 4) !== "PNG") return null;
	return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

async function copyScreenshot(screenshotsDir, outDir, file, scale) {
	let buffer;
	try {
		buffer = await readFile(path.join(screenshotsDir, file));
	} catch {
		return null;
	}
	const size = pngSize(buffer);
	if (!size) return null;
	await mkdir(path.join(outDir, "screenshots"), { recursive: true });
	await writeFile(path.join(outDir, "screenshots", file), buffer);
	const hash = createHash("sha256").update(buffer).digest("hex").slice(0, 10);
	return {
		src: `/screenshots/${file}?v=${hash}`,
		width: Math.round(size.width / scale),
		height: Math.round(size.height / scale),
	};
}

/**
 * Copies the screenshots that exist and returns, per slot, `{ dark, light }` (both themes captured),
 * `{ any }` (one picture for both) or nothing (placeholder).
 */
async function prepareScreenshots(screenshotsDir, outDir) {
	const shots = {};
	for (const [slot, { name, scale }] of Object.entries(SCREENSHOTS)) {
		const [dark, light] = await Promise.all(
			THEMES.map((theme) => copyScreenshot(screenshotsDir, outDir, `${name}-${theme}.png`, scale)),
		);
		if (dark && light) {
			shots[slot] = { dark, light };
			continue;
		}
		const any = await copyScreenshot(screenshotsDir, outDir, `${name}.png`, scale);
		if (any) shots[slot] = { any };
	}
	return shots;
}

function imgTag(image, caption, className) {
	const cls = className ? ` class="${className}"` : "";
	return `<img${cls} src="${image.src}" alt="${escapeAttr(caption)}" width="${image.width}" height="${image.height}" loading="lazy" decoding="async">`;
}

/**
 * The hero: the desktop chat capture, swapped for the phone capture on small screens, in the page's
 * theme. Both themes are lazy so the hidden one is never downloaded; on wide screens the visible one
 * is in the first viewport and starts at layout.
 */
export function heroMarkup(desktop, phone, alt, placeholder) {
	if (!desktop) return `<div class="hero-shot hero-shot--empty"><span>${placeholder}</span></div>`;
	const variants = desktop.any ? [["", desktop.any, phone?.any]] : THEMES.map((theme) => [theme, desktop[theme], phone?.[theme]]);
	const pictures = variants.map(([theme, wide, narrow]) => {
		const cls = theme ? ` class="shot__img--${theme}"` : "";
		const source = narrow
			? `<source media="(max-width: ${HERO_PHONE_MAX_WIDTH}px)" srcset="${narrow.src}" width="${narrow.width}" height="${narrow.height}">`
			: "";
		return `<picture${cls}>${source}${imgTag(wide, alt)}</picture>`;
	});
	return `<div class="hero-shot${phone ? " hero-shot--responsive" : ""}">${pictures.join("")}</div>`;
}

export function shotMarkup(shot, caption, placeholder) {
	if (!shot) return `<div class="shot__frame"><span>${placeholder}</span></div>`;
	const images = shot.any
		? imgTag(shot.any, caption)
		: THEMES.map((theme) => imgTag(shot[theme], caption, `shot__img--${theme}`)).join("");
	return `<div class="shot__frame shot__frame--img">${images}</div>`;
}

async function exists(file) {
	try {
		await stat(file);
		return true;
	} catch {
		return false;
	}
}

async function rewriteHost(target, origin) {
	if (origin === DEFAULT_ORIGIN) return;
	const files = (await stat(target)).isFile()
		? [target]
		: (await readdir(target, { withFileTypes: true, recursive: true }))
				.filter((entry) => entry.isFile())
				.map((entry) => path.join(entry.parentPath, entry.name));
	for (const file of files) {
		const text = await readFile(file, "utf8");
		if (text.includes(DEFAULT_HOST)) await writeFile(file, text.replaceAll(DEFAULT_HOST, new URL(origin).host));
	}
}

async function buildFonts(outDir) {
	const fontsDir = path.join(outDir, "fonts");
	await mkdir(fontsDir, { recursive: true });
	const css = [];
	for (const { pkg, family } of FONT_PACKAGES) {
		const pkgDir = path.dirname(require.resolve(`${pkg}/package.json`));
		const styles = [await readFile(path.join(pkgDir, "wght.css"), "utf8")];
		if (await exists(path.join(pkgDir, "wght-italic.css"))) {
			styles.push(await readFile(path.join(pkgDir, "wght-italic.css"), "utf8"));
		}
		for (const face of styles.flatMap((style) => fontFaces(style, family))) {
			await cp(path.join(pkgDir, "files", face.file), path.join(fontsDir, face.file));
			css.push(face.css);
		}
	}
	return `/* Generated by build-site.mjs from @fontsource-variable packages (SIL OFL 1.1). */\n${css.join("\n\n")}\n`;
}

function gitHead(dir) {
	try {
		return execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
	} catch {
		return null;
	}
}

const NOT_FOUND_PAGE = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>Page not found · Antre</title>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/assets/site.css">
  <script src="/assets/theme.js"></script>
</head>
<body>
  <main class="section"><div class="wrap">
    <p class="overline">404</p>
    <h1 class="section__title">This tunnel leads nowhere.</h1>
    <p class="lede">The page you are looking for is not in the lair. Try the <a href="/">home page</a> or the <a href="/docs/">documentation</a>.</p>
    <p class="lede" lang="fr">Cette page n'existe pas. Retournez à l'<a href="/fr/">accueil</a> ou à la <a href="/docs/">documentation</a>.</p>
  </div></main>
</body>
</html>
`;

export async function buildSite({
	outDir = path.join(siteDir, "dist"),
	antreDir = process.env.ANTRE_DIR || path.join(siteDir, "antre"),
	screenshotsDir = process.env.SCREENSHOTS_DIR || path.join(siteDir, "screenshots"),
	domain = process.env.SITE_DOMAIN,
	requireDocs = false,
	releases,
	fetchImpl = globalThis.fetch,
	token = process.env.GITHUB_TOKEN,
} = {}) {
	const { origin, cname } = resolveOrigin(domain);
	await rm(outDir, { recursive: true, force: true });
	await mkdir(path.join(outDir, "assets"), { recursive: true });

	const template = await readFile(path.join(siteDir, "src", "index.html"), "utf8");
	const version = process.env.GITHUB_SHA?.slice(0, 12) || "dev";
	const shots = await prepareScreenshots(screenshotsDir, outDir);
	for (const locale of LOCALES) {
		const strings = JSON.parse(await readFile(path.join(siteDir, "src", "i18n", `${locale}.json`), "utf8"));
		const shotGlobals = Object.fromEntries(
			GALLERY_SLOTS.map((slot) => [
				`shot.${slot}`,
				shotMarkup(shots[slot], strings[`shots.${slot}`], strings["shots.soon"]),
			]),
		);
		shotGlobals["hero.shot"] = heroMarkup(shots.chat, shots.phone, strings["hero.shotAlt"], strings["shots.soon"]);
		const html = renderTemplate(template, strings, { site: origin, version, ...shotGlobals });
		const pageDir = path.join(outDir, strings.path);
		await mkdir(pageDir, { recursive: true });
		await writeFile(path.join(pageDir, "index.html"), html);
	}

	await cp(path.join(siteDir, "src", "assets"), path.join(outDir, "assets"), { recursive: true });
	await cp(
		path.join(antreDir, "crates", "web", "ui", "src", "theme", "tokens.css"),
		path.join(outDir, "assets", "tokens.css"),
	);
	await writeFile(path.join(outDir, "assets", "fonts.css"), await buildFonts(outDir));

	await cp(path.join(siteDir, "public"), outDir, { recursive: true });
	for (const entry of HOST_FILES) {
		await rewriteHost(path.join(outDir, entry), origin);
	}
	await cp(path.join(antreDir, "install.sh"), path.join(outDir, "install.sh"));

	const releaseList = releases ?? (await fetchReleases(fetchImpl, token));
	const manifest = releasesManifest(releaseList);
	await writeFile(path.join(outDir, "releases.json"), `${JSON.stringify(manifest, null, 2)}\n`);

	await writeFile(path.join(outDir, "404.html"), NOT_FOUND_PAGE);
	await writeFile(path.join(outDir, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
	await writeFile(
		path.join(outDir, "sitemap.xml"),
		`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${["/", "/fr/", "/docs/"]
			.map((loc) => `  <url><loc>${origin}${loc}</loc></url>`)
			.join("\n")}\n</urlset>\n`,
	);
	await writeFile(path.join(outDir, ".nojekyll"), "");
	if (cname) await writeFile(path.join(outDir, "CNAME"), `${cname}\n`);
	// Says what the live site was built from, for debugging a deploy.
	await writeFile(
		path.join(outDir, "build.json"),
		`${JSON.stringify(
			{
				antre: process.env.ANTRE_SHA || gitHead(antreDir),
				site: process.env.GITHUB_SHA || gitHead(siteDir),
				release: manifest.stable?.version ?? null,
				prerelease: manifest.unstable?.version ?? null,
				domain: cname,
				screenshots: process.env.SCREENSHOTS_SHA || gitHead(screenshotsDir),
			},
			null,
			2,
		)}\n`,
	);

	const docsDir = path.join(antreDir, "docs", "dist");
	if (await exists(path.join(docsDir, "index.html"))) {
		await cp(docsDir, path.join(outDir, "docs"), { recursive: true });
	} else if (requireDocs) {
		throw new Error(`Docs build not found at ${docsDir}; run "npm run build" in ${path.join(antreDir, "docs")} first`);
	} else {
		console.warn(`warning: no docs build at ${docsDir}, /docs/ will be missing`);
	}

	return { outDir, origin, cname, manifest, shots };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const offline = process.argv.includes("--offline");
	const { outDir, origin, cname } = await buildSite({
		requireDocs: process.argv.includes("--require-docs"),
		releases: offline ? [] : undefined,
	});
	console.log(`Built ${origin} into ${path.relative(process.cwd(), outDir) || "."}${cname ? ` (CNAME ${cname})` : ""}`);
}
