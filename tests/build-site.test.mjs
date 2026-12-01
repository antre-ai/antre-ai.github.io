import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import { buildSite, DEFAULT_ORIGIN, fontFaces, pngSize, releasesManifest, renderTemplate, resolveOrigin } from "../scripts/build-site.mjs";

const exists = (file) =>
	stat(file).then(
		() => true,
		() => false,
	);

describe("resolveOrigin", () => {
	test("defaults to the org Pages host without a CNAME", () => {
		assert.deepEqual(resolveOrigin(undefined), { origin: DEFAULT_ORIGIN, cname: null });
		assert.deepEqual(resolveOrigin("  "), { origin: DEFAULT_ORIGIN, cname: null });
	});

	test("accepts a bare custom domain", () => {
		assert.deepEqual(resolveOrigin("Antre.Example"), { origin: "https://antre.example", cname: "antre.example" });
	});

	for (const bad of ["https://antre.example", "antre.example/docs", "a b.example", 'x".example', "localhost", "-a.example"]) {
		test(`rejects ${JSON.stringify(bad)}`, () => {
			assert.throws(() => resolveOrigin(bad), /SITE_DOMAIN/);
		});
	}
});

describe("renderTemplate", () => {
	test("prefers locale strings over globals", () => {
		assert.equal(renderTemplate("{{a}} {{site}}", { a: "x", site: "local" }, { site: "g" }), "x local");
	});

	test("fails on unknown keys", () => {
		assert.throws(() => renderTemplate("{{missing.key}}", {}, {}), /missing\.key/);
	});
});

describe("fontFaces", () => {
	const css = `/* geologica-cyrillic-wght-normal */
@font-face {
  font-family: 'Geologica Variable';
  src: url(./files/geologica-cyrillic-wght-normal.woff2) format('woff2-variations');
}

/* geologica-latin-ext-wght-normal */
@font-face {
  font-family: 'Geologica Variable';
  src: url(./files/geologica-latin-ext-wght-normal.woff2) format('woff2-variations');
}

/* atkinson-hyperlegible-next-latin-wght-italic */
@font-face {
  font-family: 'Atkinson Hyperlegible Next Variable';
  src: url(./files/atkinson-hyperlegible-next-latin-wght-italic.woff2) format('woff2-variations');
}`;

	test("keeps latin subsets, renames the family and rewrites URLs", () => {
		const faces = fontFaces(css, "Geologica");
		assert.deepEqual(
			faces.map((face) => face.file),
			["geologica-latin-ext-wght-normal.woff2", "atkinson-hyperlegible-next-latin-wght-italic.woff2"],
		);
		assert.match(faces[0].css, /font-family: 'Geologica'/);
		assert.match(faces[0].css, /url\(\/fonts\/geologica-latin-ext-wght-normal\.woff2\)/);
	});
});

const RELEASES = [
	{ tag_name: "20261120.01", html_url: "https://github.com/antre-ai/antre/releases/tag/20261120.01", published_at: "2026-11-20T00:00:00Z", prerelease: false, draft: false },
	{ tag_name: "20261201.01", html_url: "https://github.com/antre-ai/antre/releases/tag/20261201.01", published_at: "2026-12-01T00:00:00Z", prerelease: false, draft: false },
	{ tag_name: "20261125.01", html_url: "https://github.com/antre-ai/antre/releases/tag/20261125.01", published_at: "2026-11-25T00:00:00Z", prerelease: true, draft: false },
	{ tag_name: "20261202.01", html_url: "x", published_at: null, prerelease: false, draft: true },
];

async function emptyAntre(work) {
	const dir = path.join(work, "empty-antre");
	await mkdir(path.join(dir, "crates", "web", "ui", "src", "theme"), { recursive: true });
	await writeFile(path.join(dir, "crates", "web", "ui", "src", "theme", "tokens.css"), "");
	await writeFile(path.join(dir, "install.sh"), "");
	return dir;
}

/** Smallest PNG header pngSize() reads: signature, IHDR length and type, width, height. */
function fakePng(width, height) {
	const buffer = Buffer.alloc(33);
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
	buffer.write("IHDR", 12, "ascii");
	buffer.writeUInt32BE(width, 16);
	buffer.writeUInt32BE(height, 20);
	return buffer;
}

describe("pngSize", () => {
	test("reads the IHDR dimensions", () => {
		assert.deepEqual(pngSize(fakePng(2880, 1800)), { width: 2880, height: 1800 });
	});

	test("rejects other files", () => {
		assert.equal(pngSize(Buffer.from("<svg></svg>")), null);
	});
});

describe("releasesManifest", () => {
	test("is empty before the first release", () => {
		assert.deepEqual(releasesManifest([]), {});
	});

	test("takes the newest published release and ignores drafts and older pre-releases", () => {
		assert.deepEqual(Object.keys(releasesManifest(RELEASES)), ["stable"]);
	});

	test("adds a pre-release newer than the stable one", () => {
		const pre = { tag_name: "v20261205.01", html_url: "u", published_at: "2026-12-05T00:00:00Z", prerelease: true, draft: false };
		assert.deepEqual(releasesManifest([...RELEASES, pre]).unstable, { version: "20261205.01", release_url: "u" });
	});
});

describe("buildSite", () => {
	let work;
	let antre;
	before(async () => {
		work = await mkdtemp(path.join(tmpdir(), "antre-site-"));
		antre = path.join(work, "antre");
		await mkdir(path.join(antre, "docs", "dist"), { recursive: true });
		await mkdir(path.join(antre, "crates", "web", "ui", "src", "theme"), { recursive: true });
		await writeFile(path.join(antre, "docs", "dist", "index.html"), "<p>docs</p>");
		await writeFile(path.join(antre, "crates", "web", "ui", "src", "theme", "tokens.css"), ":root { --lake: #52c3ce; }\n");
		await writeFile(path.join(antre, "install.sh"), "#!/bin/sh\n");
	});
	after(() => rm(work, { recursive: true, force: true }));

	test("uses the app screenshots that exist and keeps placeholders for the others", async () => {
		const outDir = path.join(work, "shots");
		const screenshotsDir = path.join(work, "screens");
		await mkdir(screenshotsDir, { recursive: true });
		await writeFile(path.join(screenshotsDir, "chat-desktop.png"), fakePng(2880, 1800));
		await writeFile(path.join(screenshotsDir, "chat-phone.png"), Buffer.from("not a png"));
		await buildSite({ outDir, antreDir: antre, screenshotsDir, domain: "", releases: [] });

		const en = await readFile(path.join(outDir, "index.html"), "utf8");
		const fr = await readFile(path.join(outDir, "fr", "index.html"), "utf8");
		// The chat capture is the hero; without a usable phone capture it has no small-screen source.
		assert.match(en, /<div class="hero-shot"><picture><img src="\/screenshots\/chat-desktop\.png\?v=[0-9a-f]{10}" alt="The Antre web interface: [^"]+" width="1440" height="900" loading="lazy"/);
		assert.match(fr, /alt="L'interface web d'Antre : [^"]+"/);
		assert.doesNotMatch(en, /class="demo"/);
		assert.equal((en.match(/Screenshot coming soon/g) ?? []).length, 3);
		assert.ok(await exists(path.join(outDir, "screenshots", "chat-desktop.png")));
		assert.equal(await exists(path.join(outDir, "screenshots", "chat-phone.png")), false);
	});

	test("shows the capture matching the page theme when both themes exist", async () => {
		const outDir = path.join(work, "themed");
		const screenshotsDir = path.join(work, "themed-screens");
		await mkdir(screenshotsDir, { recursive: true });
		await writeFile(path.join(screenshotsDir, "drawer-phone-dark.png"), fakePng(1179, 2556));
		await writeFile(path.join(screenshotsDir, "drawer-phone-light.png"), fakePng(1179, 2556));
		await writeFile(path.join(screenshotsDir, "chat-phone-dark.png"), fakePng(1179, 2556));
		await buildSite({ outDir, antreDir: antre, screenshotsDir, domain: "", releases: [] });

		const en = await readFile(path.join(outDir, "index.html"), "utf8");
		assert.match(en, /<img class="shot__img--dark" src="\/screenshots\/drawer-phone-dark\.png\?v=[0-9a-f]{10}" alt="[^"]+" width="393" height="852"/);
		assert.match(en, /<img class="shot__img--light" src="\/screenshots\/drawer-phone-light\.png\?v=[0-9a-f]{10}"/);
		// One theme alone is not enough: the phone slot keeps its placeholder.
		assert.equal((en.match(/Screenshot coming soon/g) ?? []).length, 3);
	});

	test("the hero follows the page theme and switches to the phone capture on small screens", async () => {
		const outDir = path.join(work, "hero");
		const screenshotsDir = path.join(work, "hero-screens");
		await mkdir(screenshotsDir, { recursive: true });
		for (const theme of ["dark", "light"]) {
			await writeFile(path.join(screenshotsDir, `chat-desktop-${theme}.png`), fakePng(2880, 1800));
			await writeFile(path.join(screenshotsDir, `chat-phone-${theme}.png`), fakePng(1179, 2556));
		}
		await buildSite({ outDir, antreDir: antre, screenshotsDir, domain: "", releases: [] });

		const en = await readFile(path.join(outDir, "index.html"), "utf8");
		const hero = en.match(/<div class="hero-shot hero-shot--responsive">.*?<\/div>/s)?.[0];
		assert.ok(hero, "responsive hero missing");
		for (const theme of ["dark", "light"]) {
			assert.match(
				hero,
				new RegExp(
					`<picture class="shot__img--${theme}"><source media="\\(max-width: 559px\\)" srcset="/screenshots/chat-phone-${theme}\\.png\\?v=[0-9a-f]{10}" width="393" height="852"><img src="/screenshots/chat-desktop-${theme}\\.png\\?v=[0-9a-f]{10}" alt="The Antre web interface: [^"]+" width="1440" height="900"`,
				),
			);
		}
	});

	test("the hero keeps a placeholder until the chat is captured", async () => {
		const outDir = path.join(work, "hero-empty");
		await buildSite({ outDir, antreDir: antre, screenshotsDir: path.join(work, "none"), domain: "", releases: [] });
		const fr = await readFile(path.join(outDir, "fr", "index.html"), "utf8");
		assert.match(fr, /<div class="hero-shot hero-shot--empty"><span>[^<]+<\/span><\/div>/);
	});

	test("builds EN and FR pages, assets and Pages files without a CNAME by default", async () => {
		const outDir = path.join(work, "default");
		await buildSite({ outDir, antreDir: antre, screenshotsDir: path.join(work, "none"), domain: "", releases: RELEASES });

		const en = await readFile(path.join(outDir, "index.html"), "utf8");
		const fr = await readFile(path.join(outDir, "fr", "index.html"), "utf8");
		assert.match(en, /<html lang="en"/);
		assert.match(fr, /<html lang="fr"/);
		assert.doesNotMatch(en + fr, /\{\{/);
		assert.match(en, /curl -fsSL https:\/\/antre-ai\.github\.io\/install\.sh \| sh/);
		assert.match(en, /href="\/docs\/"/);
		assert.match(en, /Content-Security-Policy/);

		for (const file of [".nojekyll", "404.html", "install.sh", "favicon.svg", "avatar.png", "og-social.png", "assets/tokens.css", "assets/fonts.css", "llms.txt", ".well-known/antre-install.json", "docs/index.html"]) {
			assert.ok(await exists(path.join(outDir, file)), `${file} missing`);
		}
		assert.equal(await exists(path.join(outDir, "CNAME")), false);
		assert.match(await readFile(path.join(outDir, "assets", "fonts.css"), "utf8"), /font-family: 'Geologica'/);
		assert.match(fr, /og-social-fr\.png/);
		// Each page carries a hidden suggestion for the other locale, written in that locale.
		assert.match(en, /<div class="lang-suggest" lang="fr" data-lang-suggest hidden>/);
		assert.match(en, /Ce site existe aussi en français\.[\s\S]*href="\/fr\/" hreflang="fr">Lire en français</);
		assert.match(fr, /<div class="lang-suggest" lang="en" data-lang-suggest hidden>/);
		assert.match(fr, /This site is also available in English\.[\s\S]*href="\/" hreflang="en">Read in English</);
		assert.deepEqual(JSON.parse(await readFile(path.join(outDir, "releases.json"), "utf8")), {
			stable: { version: "20261201.01", release_url: "https://github.com/antre-ai/antre/releases/tag/20261201.01" },
		});
		const build = JSON.parse(await readFile(path.join(outDir, "build.json"), "utf8"));
		assert.equal(build.release, "20261201.01");
	});

	test("writes the CNAME and rewrites the origin when SITE_DOMAIN is set", async () => {
		const outDir = path.join(work, "custom");
		await buildSite({ outDir, antreDir: antre, screenshotsDir: path.join(work, "none"), domain: "antre.example", releases: [] });

		assert.equal(await readFile(path.join(outDir, "CNAME"), "utf8"), "antre.example\n");
		const en = await readFile(path.join(outDir, "index.html"), "utf8");
		assert.match(en, /<link rel="canonical" href="https:\/\/antre\.example\/">/);
		const manifest = await readFile(path.join(outDir, ".well-known", "antre-install.json"), "utf8");
		const llms = await readFile(path.join(outDir, "llms.txt"), "utf8");
		assert.doesNotMatch(manifest + llms, /antre-ai\.github\.io/);
		assert.match(manifest, /https:\/\/antre\.example\/install\.sh/);
	});

	test("fails when docs are required but missing", async () => {
		await assert.rejects(
			buildSite({ outDir: path.join(work, "nodocs"), antreDir: await emptyAntre(work), domain: "", requireDocs: true, releases: [] }),
			/Docs build not found/,
		);
	});
});

test("buildSite fails when the releases API errors", async () => {
	const work = await mkdtemp(path.join(tmpdir(), "antre-site-api-"));
	try {
		await assert.rejects(
			buildSite({
				outDir: path.join(work, "out"),
				antreDir: await emptyAntre(work),
				domain: "",
				fetchImpl: async () => ({ ok: false, status: 503 }),
			}),
			/503/,
		);
	} finally {
		await rm(work, { recursive: true, force: true });
	}
});
