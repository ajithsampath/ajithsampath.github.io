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

	const curated = new Map(
		[...list.querySelectorAll(".pub[data-doi]")].map(li => [li.dataset.doi.toLowerCase(), li])
	);

	try {
		const records = await fetchWorks();
		list.replaceChildren(...records.map(r => curated.get(r.ids.doi?.toLowerCase()) ?? renderWork(r)));
		status.textContent = `${records.length} works, synced from `;
		status.append(link(`https://orcid.org/${ORCID_ID}`, "ORCID"), ".");
	} catch (err) {
		console.warn("ORCID sync failed; showing the static list.", err);
	}
}

syncPublications();
