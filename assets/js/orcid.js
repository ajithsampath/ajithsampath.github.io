const ORCID_ID = "0000-0002-0015-3870";
const API = `https://pub.orcid.org/v3.0/${ORCID_ID}`;
const OWNER = /sampath/i;

const TYPE_LABELS = {
	"journal-article": "Journal article",
	"conference-paper": "Conference paper",
	"conference-abstract": "Conference abstract",
	"conference-poster": "Conference poster",
	"book-chapter": "Book chapter",
	"working-paper": "Preprint",
	"preprint": "Preprint",
};
// Lower wins when ORCID lists the same work twice (e.g. arXiv preprint + journal version).
const TYPE_RANK = { "journal-article": 0, "conference-paper": 1, "book-chapter": 2, "conference-abstract": 3 };
const rank = r => TYPE_RANK[r.type] ?? 9;

async function getJSON(path) {
	const res = await fetch(API + path, { headers: { Accept: "application/json" } });
	if (!res.ok) throw new Error(`ORCID ${res.status}`);
	return res.json();
}

function flipName(name) {
	const [last, first] = name.split(/,\s*/, 2);
	return first ? `${first} ${last}` : name;
}

function externalIds(work) {
	const ids = {};
	for (const e of work["external-ids"]?.["external-id"] ?? []) {
		const type = e["external-id-type"];
		const value = e["external-id-value"];
		if (type === "doi" && /^10\.48550\/arxiv\./i.test(value)) ids.arxiv ??= value.replace(/^10\.48550\/arxiv\./i, "");
		else if (type === "arxiv") ids.arxiv ??= value.replace(/^arxiv:/i, "");
		else ids[type] ??= value;
	}
	return ids;
}

function toRecord(work) {
	const date = work["publication-date"] ?? {};
	return {
		title: work.title?.title?.value ?? "",
		type: work.type,
		venue: work["journal-title"]?.value ?? "",
		year: Number(date.year?.value ?? 0),
		month: Number(date.month?.value ?? 0),
		ids: externalIds(work),
		authors: (work.contributors?.contributor ?? [])
			.map(c => c["credit-name"]?.value)
			.filter(Boolean)
			.map(flipName),
	};
}

function mergeDuplicates(records) {
	const byTitle = new Map();
	for (const r of records) {
		const key = r.title.toLowerCase().replace(/[^a-z0-9]/g, "");
		const prev = byTitle.get(key);
		if (!prev) { byTitle.set(key, r); continue; }
		const [main, other] = rank(r) < rank(prev) ? [r, prev] : [prev, r];
		main.ids = { ...other.ids, ...main.ids };
		if (main.authors.length < other.authors.length) main.authors = other.authors;
		byTitle.set(key, main);
	}
	return [...byTitle.values()].sort((a, b) => b.year - a.year || b.month - a.month);
}

async function fetchWorks() {
	const summary = await getJSON("/works");
	const putCodes = summary.group.map(g => g["work-summary"][0]["put-code"]);
	const works = [];
	for (let i = 0; i < putCodes.length; i += 100) {
		const bulk = await getJSON(`/works/${putCodes.slice(i, i + 100).join(",")}`);
		for (const item of bulk.bulk) if (item.work) works.push(item.work);
	}
	return mergeDuplicates(works.map(toRecord));
}

function el(tag, attrs = {}, ...children) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
	node.append(...children);
	return node;
}

function link(href, text) {
	return el("a", { href, target: "_blank", rel: "noopener" }, text);
}

function renderWork(r) {
	const meta = el("div", { class: "pub-meta" }, el("span", { class: "badge" }, String(r.year || "")));
	if (OWNER.test(r.authors[0] ?? "")) meta.append(el("span", { class: "badge first" }, "First author"));
	meta.append(el("span", { class: "muted" }, TYPE_LABELS[r.type] ?? "Publication"));

	const li = el("li", { class: "pub" }, meta, el("h3", {}, r.title));
	if (r.venue) li.append(el("p", { class: "venue" }, r.venue));

	if (r.authors.length) {
		const p = el("p");
		r.authors.forEach((name, i) => {
			p.append(OWNER.test(name) ? el("mark", {}, name) : name, i < r.authors.length - 1 ? ", " : ".");
		});
		li.append(el("details", {}, el("summary", {}, "Authors"), p));
	}

	const links = el("div", { class: "pub-links" });
	if (r.ids.doi) links.append(link(`https://doi.org/${r.ids.doi}`, "DOI"));
	if (r.ids.arxiv) links.append(link(`https://arxiv.org/abs/${r.ids.arxiv}`, `arXiv:${r.ids.arxiv}`));
	if (r.ids.bibcode) links.append(link(`https://ui.adsabs.harvard.edu/abs/${encodeURIComponent(r.ids.bibcode)}`, "ADS"));
	if (links.children.length) li.append(links);
	return li;
}

async function syncPublications() {
	const list = document.querySelector("#pub-list");
	const status = document.querySelector("#pub-status");
	if (!list) return;

	// Build curated map keyed by DOI (lowercase).
	// Also build a secondary map keyed by bare arXiv ID, because
	// externalIds() strips 10.48550/arxiv.* DOIs into ids.arxiv (not ids.doi),
	// so a plain DOI lookup would miss arXiv-only entries like the 2026 preprint.
	const curated = new Map(
		[...list.querySelectorAll(".pub[data-doi]")].map(li => [li.dataset.doi.toLowerCase(), li])
	);
	const curatedByArxiv = new Map();
	for (const [doi, li] of curated) {
		const m = doi.match(/^10\.48550\/arxiv\.(.+)$/i);
		if (m) curatedByArxiv.set(m[1].toLowerCase(), li);
	}

	function lookupCurated(r) {
		return (r.ids.doi && curated.get(r.ids.doi.toLowerCase()))
			|| (r.ids.arxiv && curatedByArxiv.get(r.ids.arxiv.toLowerCase()))
			|| null;
	}

	try {
		const records = await fetchWorks();

		// Map each ORCID record to its curated element (or a freshly rendered one).
		// Track which curated keys were matched so we can append unmatched ones.
		const matched = new Set();
		const orcidItems = records.map(r => {
			const el = lookupCurated(r);
			if (el) {
				matched.add(el.dataset.doi.toLowerCase());
				return { year: r.year, el };
			}
			return { year: r.year, el: renderWork(r) };
		});

		// Any curated item not found in ORCID (e.g. a preprint not yet registered)
		// must still appear — extract its year from the first .badge text.
		for (const [doi, li] of curated) {
			if (matched.has(doi)) continue;
			const yearText = li.querySelector(".badge")?.textContent ?? "0";
			orcidItems.push({ year: parseInt(yearText) || 0, el: li });
		}

		// Sort newest first (ORCID already did this for its own records, but we
		// may have inserted extra curated items above).
		orcidItems.sort((a, b) => b.year - a.year);

		list.replaceChildren(...orcidItems.map(i => i.el));
		status.textContent = `${orcidItems.length} works, synced from `;
		status.append(link(`https://orcid.org/${ORCID_ID}`, "ORCID"), ".");
	} catch (err) {
		console.warn("ORCID sync failed; showing the static list.", err);
	}
}

syncPublications();
