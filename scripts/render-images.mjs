// Renders the raster brand images in public/ from the Antre mark and src/og-card.html.
// Needs a prior build (dist/) and a Chromium for Playwright: npx playwright install chromium.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(siteDir, "public");
const roots = [path.join(siteDir, "dist"), path.join(siteDir, "src")];
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".woff2": "font/woff2" };

const server = createServer(async (request, response) => {
	const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	for (const root of roots) {
		const file = path.join(root, pathname);
		if (!file.startsWith(root)) break;
		try {
			const body = await readFile(file);
			response.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" });
			response.end(body);
			return;
		} catch {}
	}
	response.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();

async function shot(url, width, height, outputs, transparent = false) {
	const page = await browser.newPage({ viewport: { width, height } });
	await page.goto(url, { waitUntil: "networkidle" });
	await page.evaluate(() => document.fonts.ready);
	for (const output of outputs) {
		const type = output.endsWith(".jpg") ? "jpeg" : "png";
		await page.screenshot({ path: path.join(publicDir, output), type, quality: type === "jpeg" ? 88 : undefined, omitBackground: transparent });
	}
	await page.close();
}

async function icon(svg, size, outputs) {
	const page = await browser.newPage({ viewport: { width: size, height: size } });
	await page.setContent(`<style>html,body{margin:0;background:transparent}</style><img src="${base}/${svg}" width="${size}" height="${size}">`);
	await page.waitForLoadState("networkidle");
	for (const output of outputs) await page.screenshot({ path: path.join(publicDir, output), omitBackground: true });
	await page.close();
}

for (const [locale, outputs] of [["en", ["og-social.png", "og-social.jpg"]], ["fr", ["og-social-fr.png"]]]) {
	const strings = JSON.parse(await readFile(path.join(siteDir, "src", "i18n", `${locale}.json`), "utf8"));
	const query = new URLSearchParams({ lang: locale, title: strings["hero.title"], tagline: strings["og.tagline"] });
	await shot(`${base}/og-card.html?${query}`, 1200, 630, outputs);
}
await icon("favicon.svg", 512, ["favicon-512.png", "favicon-compact-512.png"]);
await icon("favicon.svg", 180, ["apple-touch-icon.png"]);
await icon("antre-avatar.svg", 512, ["avatar.png"]);

await browser.close();
server.close();
