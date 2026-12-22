// Build verification. Run: node tools/verify.mjs
// Checks that every URL the old site published still resolves, that no internal
// link or image 404s, and that the generated HTML contains what it should.
import fs from "node:fs";
import path from "node:path";

const SITE = path.join(process.cwd(), "_site");
let fails = 0;
const fail = (m) => { console.log("  FAIL  " + m); fails++; };
const pass = (m) => console.log("  ok    " + m);

const exists = (p) => fs.existsSync(path.join(SITE, p));

// ---- 1. URL preservation -------------------------------------------------
console.log("\n1. URLs published by the old site");
const mustExist = [
  "index.html",
  "research/index.html",
  "data_software/index.html",
  "cv/index.html",
  "404.html",
];
for (const p of mustExist) exists(p) ? pass("/" + p) : fail("/" + p + " MISSING");

// ---- 2. Internal links and images ---------------------------------------
console.log("\n2. Internal links and images resolve");
const pages = [];
(function walk(dir) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, f.name);
    if (f.isDirectory()) walk(full);
    else if (f.name.endsWith(".html")) pages.push(full);
  }
})(SITE);

const broken = new Set();
const checked = new Set();
for (const file of pages) {
  const html = fs.readFileSync(file, "utf8");
  const refs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  for (const ref of refs) {
    if (/^(https?:|mailto:|#|data:)/.test(ref)) continue;
    const clean = ref.split("#")[0].split("?")[0];
    if (!clean) continue;
    checked.add(clean);
    let target = path.join(SITE, clean);
    if (clean.endsWith("/")) target = path.join(target, "index.html");
    // PDFs live in the author's existing assets/pdf, absent from this checkout
    if (clean.startsWith("/assets/pdf/")) continue;
    if (!fs.existsSync(target)) broken.add(`${clean}  (in ${path.relative(SITE, file)})`);
  }
}
if (broken.size === 0) pass(`${checked.size} distinct internal refs, none broken`);
else [...broken].forEach(fail);

// ---- 3. No leftover pathPrefix ------------------------------------------
console.log("\n3. No /cts-website/ subpath leaked in");
let leaked = 0;
for (const file of pages) {
  const html = fs.readFileSync(file, "utf8");
  // links TO the CTS site are fine; a subpath on our OWN asset paths is not
  if (/(?:href|src)="\/cts-website\//.test(html)) leaked++;
}
leaked === 0 ? pass("no subpath on internal paths") : fail(`${leaked} page(s) carry a subpath`);

// ---- 4. Publications actually rendered ----------------------------------
console.log("\n4. Bibliography rendered into the research page");
const research = fs.readFileSync(path.join(SITE, "research/index.html"), "utf8");
// Count what is actually in the .bib files rather than hardcoding a number,
// so adding a publication does not require editing this script.
const bibDir = path.join(process.cwd(), "_bibliography");
let expected = 0, expectedAbs = 0, expectedBib = 0;
for (const f of fs.readdirSync(bibDir).filter((n) => n.endsWith(".bib"))) {
  const text = fs.readFileSync(path.join(bibDir, f), "utf8");
  expected += (text.match(/^@\w+\s*\{/gm) || []).length;
  expectedAbs += (text.match(/^\s*abstract\s*=/gm) || []).length;
  expectedBib += (text.match(/^\s*bibtex_show\s*=\s*\{true\}/gm) || []).length;
}
const entries = (research.match(/<li class="pub">/g) || []).length;
const abstracts = (research.match(/<details class="abs">/g) || []).length;
const bibtex = (research.match(/<details class="bib">/g) || []).length;
entries === expected
  ? pass(`${entries} publication entries (matches the .bib files)`)
  : fail(`.bib files hold ${expected} entries but the page rendered ${entries}`);
abstracts === expectedAbs
  ? pass(`${abstracts} abstracts`)
  : fail(`expected ${expectedAbs} abstracts, rendered ${abstracts}`);
bibtex === expectedBib
  ? pass(`${bibtex} BibTeX blocks`)
  : fail(`expected ${expectedBib} BibTeX blocks, rendered ${bibtex}`);
// no two entries share an abstract (one was once pasted into the wrong entry)
{
  const abs = [...research.matchAll(/<details class="abs">([\s\S]*?)<\/details>/g)]
    .map((m) => m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200));
  const dupes = abs.filter((a, i) => abs.indexOf(a) !== i);
  dupes.length === 0
    ? pass("every abstract is different")
    : fail(`${dupes.length} abstract(s) appear on more than one entry`);
}
// BibTeX blocks hold only real bibliographic fields, with no HTML left in them
{
  const blocks = [...research.matchAll(/<details class="bib">[\s\S]*?<\/details>/g)].map((m) => m[0]);
  const siteOnly = blocks.filter((b) =>
    /^\s*(abbr|bibtex_show|selected|html|pdf|theme|link\d|coverage\d|award\d|cv_note\d|cv_section)\w*\s*=/m.test(b));
  const html = blocks.filter((b) => /&lt;\/?[a-z]/i.test(b));
  siteOnly.length === 0
    ? pass("BibTeX blocks free of site-only fields")
    : fail(`${siteOnly.length} BibTeX blocks still show site-only fields`);
  html.length === 0
    ? pass("BibTeX blocks free of HTML")
    : fail(`${html.length} BibTeX blocks still contain HTML tags`);
}

for (const needle of [
  "Consequences of the Black Sea Slave Trade",
  "The MIDAS Touch",
  "Making International Institutions Work",
  "The Political Economy of Artificial Intelligence",
]) {
  research.includes(needle) ? pass(`contains "${needle.slice(0, 38)}"`) : fail(`missing "${needle}"`);
}
// the Morse author fix
research.includes("Julia Morse") ? pass("Julia Morse parsed as one author") : fail("Morse author field still wrong");

// ---- 4b. Bib entries are well formed -------------------------------------
// A field whose line lacks a trailing comma swallows everything after it, so a
// later field silently disappears from the site. Easy to do by hand, invisible
// in the output — hence a check.
console.log("\n4b. Bibliography syntax");
let malformed = 0;
for (const f of fs.readdirSync(bibDir).filter((n) => n.endsWith(".bib"))) {
  const text = fs.readFileSync(path.join(bibDir, f), "utf8");
  for (const entry of text.split(/\n@/).slice(1)) {
    const key = (entry.match(/^\w+\s*\{\s*([^,]+),/) || [])[1] || "?";
    const lines = entry.split("\n").filter((l) => /^\s*\w+\s*=/.test(l));
    lines.forEach((l, i) => {
      if (i < lines.length - 1 && /\}\s*$/.test(l) && !/,\s*$/.test(l)) {
        fail(`${f} - ${key}: "${l.trim().slice(0, 36)}" has no trailing comma`);
        malformed++;
      }
    });
  }
}
if (!malformed) pass("every field is comma-terminated");

// ---- 5. Home page content ------------------------------------------------
console.log("\n5. Home page");
const home = fs.readFileSync(path.join(SITE, "index.html"), "utf8");
for (const [label, needle] of [
  ["four research strands", "Strand III"],
  ["CTS band", "Understanding how technology is remaking society"],
  ["hero motif", "hero__motif"],
  ["affiliations band", 'class="affil"'],
  ["highlight: political power", ">political power<"],
  ["book cover", "book-cover.jpg"],
]) home.includes(needle) ? pass(label) : fail(`${label} missing`);
// each research strand lists recent work, from theme= tags in the .bib files
const strandLists = (home.match(/<ul class="theme__pubs">[\s\S]*?<\/ul>/g) || [])
  .map((ul) => (ul.match(/<li>/g) || []).length);
strandLists.length === 4 && strandLists.every((n) => n >= 1)
  ? pass(`recent work under each strand (${strandLists.join(", ")})`)
  : fail(`strand publication lists: ${JSON.stringify(strandLists)} — check theme= tags`);

// ---- 6. Book page --------------------------------------------------------
console.log("\n6. Book page");
const book = fs.readFileSync(path.join(SITE, "book/index.html"), "utf8");
const quotes = (book.match(/<figure class="quote">/g) || []).length;
const reviews = (book.match(/<li class="review">/g) || []).length;
quotes === 4 ? pass("4 endorsements") : fail(`expected 4 endorsements, got ${quotes}`);
reviews === 7 ? pass("7 reviews") : fail(`expected 7 reviews, got ${reviews}`);
book.includes("Jan Klabbers") ? pass("Klabbers attributed") : fail("Klabbers missing");
book.includes("aiddata.org/blog") ? pass("AidData link") : fail("AidData link missing");

// ---- 7. No unstyled leftovers -------------------------------------------
console.log("\n7. No leftover mobile-menu button");
const withToggle = pages.filter((f) => fs.readFileSync(f, "utf8").includes("nav-toggle"));
withToggle.length === 0
  ? pass("no nav-toggle button in any page")
  : fail(`nav-toggle present in ${withToggle.length} page(s)`);

// ---- 8. Every class used in a template has a stylesheet rule -------------
// This catches the whole family of "markup ported without its CSS" bugs that
// produced the visible skip link and the stray mobile-menu button.
console.log("\n8. No unstyled classes");
const css = fs.readFileSync(path.join(process.cwd(), "assets/css/style.css"), "utf8");
const styled = new Set([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]));
const usedClasses = new Set();
(function walkSrc(dir) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, f.name);
    if (f.isDirectory()) walkSrc(full);
    else if (f.name.endsWith(".njk")) {
      const t = fs.readFileSync(full, "utf8");
      for (const m of t.matchAll(/class="([^"{}]+)"/g)) {
        for (const c of m[1].split(/\s+/)) if (c) usedClasses.add(c);
      }
    }
  }
})(path.join(process.cwd(), "src"));
const unstyled = [...usedClasses].filter((c) => !styled.has(c)).sort();
unstyled.length === 0
  ? pass(`${usedClasses.size} classes, all styled`)
  : unstyled.forEach((c) => fail(`class "${c}" has no stylesheet rule`));

// ---- 9. CV page ---------------------------------------------------------
// The CV is a web page built from src/_data/cv.yaml and the .bib files. Every
// bibliography entry must appear on it exactly once, and the college address
// and phone number from the old PDF must never be published.
console.log("\n9. CV page");
const cv = fs.readFileSync(path.join(SITE, "cv/index.html"), "utf8");
for (const [label, needle] of [
  ["employment", "Professor of International Political Economy"],
  ["education", "Merze Tate Award"],
  ["awards", "Leamer-Rosenthal Prize"],
  ["teaching", "Postgraduate Certificate in Higher Education"],
  ["award wording as on the old CV", "Politics and History Section, American Political Science Association"],
  ["service", "Editorial Board Member"],
  ["software and datasets", "Project Performance Database"],
  ["print styles", "@media print"],
]) (label === "print styles" ? css : cv).includes(needle) ? pass(label) : fail(`CV: ${label} missing`);
const cvPubs = cv.match(/class="cv__entry cv__pub"/g) || [];
cvPubs.length === expected
  ? pass(`${cvPubs.length} publications, one per .bib entry`)
  : fail(`CV lists ${cvPubs.length} publications, the .bib files hold ${expected}`);
/277300|St Giles/.test(cv) ? fail("CV shows the college address or phone") : pass("no address or phone number");
cv.includes("http-equiv=\"refresh\"") ? fail("CV still redirects") : pass("a page, not a redirect");

// ---- 10. Stylesheet cache-busting ----------------------------------------
// Without a changing ?v= on the stylesheet URL, browsers keep showing an old
// cached style.css after a deploy, and new pages appear unstyled.
console.log("\n10. Stylesheet URL changes with each build");
const busted = pages.filter((f) => /style\.css\?v=\w+"/.test(fs.readFileSync(f, "utf8"))).length;
busted === pages.length
  ? pass(`all ${pages.length} pages load style.css?v=...`)
  : fail(`${pages.length - busted} page(s) load the stylesheet without ?v=`);

console.log(fails === 0 ? "\nALL CHECKS PASSED\n" : `\n${fails} CHECK(S) FAILED\n`);
process.exit(fails === 0 ? 0 : 1);
