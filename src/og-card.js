// Fills og-card.html from the locale strings passed in the query string by render-images.mjs.
const params = new URLSearchParams(location.search);
document.documentElement.lang = params.get("lang") || "en";
document.getElementById("title").innerHTML = params.get("title") || "";
document.getElementById("tagline").textContent = params.get("tagline") || "";
