// Loaded synchronously in <head> so the saved theme applies before first paint.
// No saved choice means "follow the OS", live: the page switches when the OS theme changes.
(() => {
	const media = window.matchMedia("(prefers-color-scheme: dark)");
	const savedChoice = () => {
		try {
			return localStorage.getItem("antre-site-theme");
		} catch {
			return null;
		}
	};
	const apply = () => {
		const choice = savedChoice();
		const dark = choice === "dark" || (choice !== "light" && media.matches);
		document.documentElement.dataset.theme = dark ? "dark" : "light";
	};
	apply();
	media.addEventListener("change", apply);
})();
