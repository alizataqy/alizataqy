// GitHub Wrapped: builds Spotify Wrapped style SVG cards for a profile README.
// Usage:
//   GITHUB_TOKEN=... node wrapped/generate.mjs        real data from the GitHub GraphQL API
//   node wrapped/generate.mjs --demo                  sample data, watermarked, for design tweaks
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import opentype from "opentype.js";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, "cards");
const DEMO = process.argv.includes("--demo");
const config = JSON.parse(await readFile(path.join(DIR, "config.json"), "utf8"));

// ---------- palette (solid blocks only, no gradients) ----------
const C = {
  ink: "#121212",
  ink2: "#1E1E1E",
  paper: "#F4F1EA",
  lime: "#CDF564",
  pink: "#F573A0",
  lilac: "#C4B5FD",
  orange: "#FF6B3D",
  blue: "#4100F5",
};
const SERIES = [C.lime, C.pink, C.lilac, C.orange, C.blue];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MON3 = MONTHS.map((m) => m.slice(0, 3));
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// ---------- fonts: measured with opentype.js, embedded as woff2 ----------
async function loadFont(name) {
  const woff = await readFile(path.join(DIR, "fonts", `${name}.woff`));
  const woff2 = await readFile(path.join(DIR, "fonts", `${name}.woff2`));
  const ab = woff.buffer.slice(woff.byteOffset, woff.byteOffset + woff.byteLength);
  return { name, font: opentype.parse(ab), b64: woff2.toString("base64") };
}
const F = {
  black: await loadFont("display-800"),
  semi: await loadFont("display-600"),
  mono: await loadFont("mono-500"),
};
const FAMILY = { black: "WDisplay", semi: "WDisplaySemi", mono: "WMono" };
const TRACK = { black: -0.035, semi: -0.015, mono: 0.08 }; // letter-spacing in em

function width(text, f, size) {
  const t = String(text);
  return F[f].font.getAdvanceWidth(t, size) + TRACK[f] * size * Math.max(0, t.length - 1);
}
function fit(text, f, maxSize, maxWidth, minSize = 10) {
  let s = maxSize;
  while (s > minSize && width(text, f, s) > maxWidth) s -= 1;
  return s;
}
function truncate(text, f, size, maxWidth) {
  let t = String(text);
  if (width(t, f, size) <= maxWidth) return t;
  while (t.length > 1 && width(t + "…", f, size) > maxWidth) t = t.slice(0, -1);
  return t + "…";
}
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = (n) => Number(n).toLocaleString("en-US");

function text(x, y, str, { f = "semi", size = 20, fill = C.paper, anchor = "start", opacity = 1, cls = "" } = {}) {
  const ls = (TRACK[f] * size).toFixed(2);
  return `<text x="${x}" y="${y}" font-family="${FAMILY[f]}" font-size="${size}" letter-spacing="${ls}" fill="${fill}"${anchor !== "start" ? ` text-anchor="${anchor}"` : ""}${opacity !== 1 ? ` fill-opacity="${opacity}"` : ""}${cls ? ` class="${cls}"` : ""}>${esc(str)}</text>`;
}
// Mono labels are uppercase and tracked, like the Wrapped share cards.
const label = (x, y, str, o = {}) => text(x, y, String(str).toUpperCase(), { f: "mono", size: 15, fill: C.ink, ...o });

// Wraps a group so CSS animation never fights the positioning transform.
let delayStep = 0;
function anim(content, kind = "rise", tx = 0, ty = 0) {
  const d = (delayStep++ * 0.09).toFixed(2);
  return `<g transform="translate(${tx} ${ty})"><g class="${kind}" style="animation-delay:${d}s">${content}</g></g>`;
}

function svg(w, h, body, title) {
  delayStep = 0;
  const faces = Object.entries(FAMILY)
    .map(([k, fam]) => `@font-face{font-family:${fam};src:url(data:font/woff2;base64,${F[k].b64}) format("woff2");}`)
    .join("");
  const watermark = DEMO
    ? `<g opacity="0.9"><rect x="${w - 236}" y="48" width="212" height="28" rx="14" fill="${C.orange}"/>${text(w - 130, 67, "SAMPLE DATA PREVIEW", { f: "mono", size: 12, fill: C.ink, anchor: "middle" })}</g>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">
<title>${esc(title)}</title>
<style>${faces}
.rise{animation:rise .7s cubic-bezier(.2,.8,.2,1) both}
.pop{transform-box:fill-box;transform-origin:center;animation:pop .6s cubic-bezier(.3,1.4,.5,1) both}
.grow{transform-box:fill-box;transform-origin:bottom;animation:grow .8s cubic-bezier(.2,.8,.2,1) both}
.sweep{transform-box:fill-box;transform-origin:left;animation:sweep 1s cubic-bezier(.2,.8,.2,1) both}
@keyframes rise{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:none}}
@keyframes pop{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}
@keyframes grow{from{transform:scaleY(0)}to{transform:none}}
@keyframes sweep{from{transform:scaleX(0)}to{transform:none}}
@media (prefers-reduced-motion:reduce){.rise,.pop,.grow,.sweep{animation:none}}${process.env.WRAPPED_STATIC ? ".rise,.pop,.grow,.sweep{animation:none}" : ""}
</style>
<rect width="${w}" height="${h}" rx="32" fill="${C.ink}"/>
${body}
${watermark}
</svg>`;
}

// ---------- data ----------
function yearInfo() {
  const now = new Date();
  let year = config.year || Number(process.env.WRAPPED_YEAR) || now.getUTCFullYear();
  // In January there is too little to show, so keep last year's Wrapped up.
  if (!config.year && !process.env.WRAPPED_YEAR && now.getUTCMonth() === 0) year -= 1;
  const from = new Date(Date.UTC(year, 0, 1));
  const endOfYear = new Date(Date.UTC(year, 11, 31, 23, 59, 59));
  const to = now < endOfYear ? now : endOfYear;
  return { year, from, to };
}

const QUERY = `query($login:String!,$from:DateTime!,$to:DateTime!){
  user(login:$login){
    followers{totalCount}
    contributionsCollection(from:$from,to:$to){
      totalCommitContributions totalPullRequestContributions totalPullRequestReviewContributions
      totalIssueContributions restrictedContributionsCount
      contributionCalendar{totalContributions weeks{contributionDays{date contributionCount weekday}}}
      commitContributionsByRepository(maxRepositories:100){
        contributions{totalCount}
        repository{name nameWithOwner isPrivate url stargazerCount
          primaryLanguage{name}
          languages(first:8,orderBy:{field:SIZE,direction:DESC}){edges{size node{name}}}}
      }
    }
    repositories(first:100,ownerAffiliations:OWNER,isFork:false,privacy:PUBLIC,orderBy:{field:STARGAZERS,direction:DESC}){
      totalCount
      nodes{stargazerCount languages(first:8,orderBy:{field:SIZE,direction:DESC}){edges{size node{name}}}}
    }
  }
}`;

async function fetchGitHub(login, from, to) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("Set GITHUB_TOKEN (or run with --demo).");
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "github-wrapped-readme" },
    body: JSON.stringify({ query: QUERY, variables: { login, from: from.toISOString(), to: to.toISOString() } }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`GitHub API error: ${JSON.stringify(json.errors || json)}`);
  return json.data.user;
}

function languageShares(weighted) {
  const totals = new Map();
  for (const { weight, edges } of weighted) {
    const sum = edges.reduce((a, e) => a + e.size, 0);
    if (!sum || !weight) continue;
    for (const e of edges) totals.set(e.node.name, (totals.get(e.node.name) || 0) + (weight * e.size) / sum);
  }
  const all = [...totals.entries()].sort((a, b) => b[1] - a[1]);
  const grand = all.reduce((a, [, v]) => a + v, 0) || 1;
  const top = all.slice(0, 5).map(([name, v]) => ({ name, pct: (v / grand) * 100 }));
  // Rescale so the visible five fill the bar, then round to whole numbers that sum to 100.
  const s = top.reduce((a, l) => a + l.pct, 0) || 1;
  top.forEach((l) => (l.pct = (l.pct / s) * 100));
  const rounded = top.map((l) => Math.floor(l.pct));
  let left = 100 - rounded.reduce((a, b) => a + b, 0);
  top.map((l, i) => [l.pct - rounded[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left-- > 0) rounded[i]++; });
  return top.map((l, i) => ({ ...l, pct: rounded[i] }));
}

function personality(d) {
  const weekend = d.weekday[0] + d.weekday[6];
  const weekendShare = d.total ? weekend / d.total : 0;
  const avgActive = d.activeDays ? d.total / d.activeDays : 0;
  if (d.longestStreak >= 30) return { name: "The Marathoner", blurb: `${d.longestStreak} days in a row. You just keep showing up.` };
  if (weekendShare >= 0.35) return { name: "The Weekend Warrior", blurb: `${Math.round(weekendShare * 100)}% of your work landed on Saturdays and Sundays.` };
  if (d.reviews > d.prs && d.reviews >= 20) return { name: "The Gatekeeper", blurb: `${fmt(d.reviews)} code reviews. Nothing ships without your eyes on it.` };
  if (d.prs >= 50) return { name: "The Shipper", blurb: `${fmt(d.prs)} pull requests opened. Merge, deploy, repeat.` };
  if (avgActive && d.biggestDay.count >= avgActive * 6) return { name: "The Sprinter", blurb: `${d.biggestDay.count} contributions in a single day. Deadlines fear you.` };
  if (d.languages.filter((l) => l.pct >= 8).length >= 4) return { name: "The Polyglot", blurb: `${d.languages.length} languages in heavy rotation this year.` };
  return { name: "The Steady Builder", blurb: `Active on ${d.activeDays} days. Slow and steady ships the product.` };
}

function compute(user, { year, from, to }) {
  const cc = user.contributionsCollection;
  const days = cc.contributionCalendar.weeks.flatMap((w) => w.contributionDays)
    .filter((x) => x.date >= from.toISOString().slice(0, 10) && x.date <= to.toISOString().slice(0, 10));
  const monthly = Array(12).fill(0);
  const weekday = Array(7).fill(0);
  let longest = 0, run = 0, activeDays = 0, biggestDay = { date: null, count: 0 };
  for (const x of days) {
    monthly[Number(x.date.slice(5, 7)) - 1] += x.contributionCount;
    weekday[x.weekday] += x.contributionCount;
    if (x.contributionCount > 0) { activeDays++; run++; longest = Math.max(longest, run); } else run = 0;
    if (x.contributionCount > biggestDay.count) biggestDay = { date: x.date, count: x.contributionCount };
  }
  // Current streak: today may still be empty, so start counting from yesterday in that case.
  let current = 0;
  const rev = [...days].reverse();
  if (rev.length && rev[0].contributionCount === 0) rev.shift();
  for (const x of rev) { if (x.contributionCount > 0) current++; else break; }

  const repos = cc.commitContributionsByRepository;
  const weighted = repos.map((r) => ({ weight: r.contributions.totalCount, edges: r.repository.languages.edges }));
  let languages = languageShares(weighted);
  if (!languages.length) languages = languageShares(user.repositories.nodes.map((n) => ({ weight: 1, edges: n.languages.edges })));

  const topRepos = repos
    .filter((r) => !r.repository.isPrivate) // private repo names never leave the API
    .sort((a, b) => b.contributions.totalCount - a.contributions.totalCount)
    .slice(0, 5)
    .map((r) => ({
      name: r.repository.nameWithOwner.startsWith(`${config.login}/`) ? r.repository.name : r.repository.nameWithOwner,
      commits: r.contributions.totalCount,
      lang: r.repository.primaryLanguage?.name || "",
      stars: r.repository.stargazerCount,
    }));

  const bestMonthIdx = monthly.indexOf(Math.max(...monthly));
  const bestDayIdx = weekday.indexOf(Math.max(...weekday));
  const d = {
    year, from, to,
    total: cc.contributionCalendar.totalContributions,
    commits: cc.totalCommitContributions + cc.restrictedContributionsCount,
    prs: cc.totalPullRequestContributions,
    reviews: cc.totalPullRequestReviewContributions,
    issues: cc.totalIssueContributions,
    privateCount: cc.restrictedContributionsCount,
    days, monthly, weekday, activeDays, longestStreak: longest, currentStreak: current, biggestDay,
    bestMonth: { idx: bestMonthIdx, count: monthly[bestMonthIdx] },
    bestDay: { idx: bestDayIdx, count: weekday[bestDayIdx] },
    stars: user.repositories.nodes.reduce((a, n) => a + n.stargazerCount, 0),
    publicRepos: user.repositories.totalCount,
    followers: user.followers.totalCount,
    languages, topRepos,
  };
  d.personality = personality(d);
  return d;
}

// Clearly fake numbers so the design can be previewed without a token.
function demoData({ year, from, to }) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const weeks = [];
  const start = new Date(Date.UTC(year, 0, 1));
  start.setUTCDate(start.getUTCDate() - start.getUTCDay());
  const end = to.toISOString().slice(0, 10);
  let week = [];
  for (let t = new Date(start); t.toISOString().slice(0, 10) <= end; t.setUTCDate(t.getUTCDate() + 1)) {
    const wd = t.getUTCDay();
    const m = t.getUTCMonth();
    const heat = [0.4, 0.5, 0.7, 0.8, 1, 0.7, 0.5, 0.6, 0.9, 0.8, 0.6, 0.7][m];
    const base = wd === 0 || wd === 6 ? 0.35 : 1;
    const c = rnd() < 0.78 * base ? Math.round(rnd() * 9 * heat * base) + (wd === 1 ? 2 : 0) : 0;
    week.push({ date: t.toISOString().slice(0, 10), contributionCount: c, weekday: wd });
    if (wd === 6) { weeks.push({ contributionDays: week }); week = []; }
  }
  if (week.length) weeks.push({ contributionDays: week });
  const total = weeks.flatMap((w) => w.contributionDays).filter((x) => x.date >= `${year}-01-01`).reduce((a, x) => a + x.contributionCount, 0);
  const L = (pairs) => ({ edges: pairs.map(([name, size]) => ({ size, node: { name } })) });
  const repo = (name, n, lang, langs, isPrivate = false) => ({
    contributions: { totalCount: n },
    repository: { name, nameWithOwner: `${config.login}/${name}`, isPrivate, stargazerCount: 12, primaryLanguage: { name: lang }, languages: L(langs) },
  });
  return {
    followers: { totalCount: 112 },
    contributionsCollection: {
      totalCommitContributions: Math.round(total * 0.8), totalPullRequestContributions: 64, totalPullRequestReviewContributions: 41,
      totalIssueContributions: 12, restrictedContributionsCount: 300,
      contributionCalendar: { totalContributions: total, weeks },
      commitContributionsByRepository: [
        repo("photobooth", 214, "TypeScript", [["TypeScript", 800], ["CSS", 120]]),
        repo("tehc-erp", 188, "Go", [["Go", 900], ["TypeScript", 300]]),
        repo("secret-thing", 160, "Python", [["Python", 1000]], true),
        repo("magic-8-ball", 97, "C++", [["C++", 700]]),
        repo("gedearyarp", 41, "JavaScript", [["JavaScript", 500]]),
        repo("habita-space", 33, "TypeScript", [["TypeScript", 600], ["Rust", 200]]),
      ],
    },
    repositories: { totalCount: 48, nodes: [{ stargazerCount: 140, languages: L([["Go", 1]]) }] },
  };
}

// ---------- cards ----------
const W = 880;

function storyBar(y, filled, count = 5) {
  const gap = 8, x0 = 32, w = (W - 64 - gap * (count - 1)) / count;
  let s = "";
  for (let i = 0; i < count; i++) s += `<rect x="${x0 + i * (w + gap)}" y="${y}" width="${w}" height="4" rx="2" fill="${C.paper}" fill-opacity="${i < filled ? 1 : 0.22}"/>`;
  return s;
}

function sparkle(cx, cy, r, fill) {
  const k = r * 0.22;
  return `<path d="M${cx} ${cy - r} C${cx + k} ${cy - k} ${cx + k} ${cy - k} ${cx + r} ${cy} C${cx + k} ${cy + k} ${cx + k} ${cy + k} ${cx} ${cy + r} C${cx - k} ${cy + k} ${cx - k} ${cy + k} ${cx - r} ${cy} C${cx - k} ${cy - k} ${cx - k} ${cy - k} ${cx} ${cy - r}Z" fill="${fill}"/>`;
}

function heroCard(d) {
  const H = 460;
  const name = `${config.displayName}’s`;
  const big = Math.min(fit(name, "black", 96, 500), fit("Wrapped", "black", 96, 500));
  const shapes =
    anim(`<circle cx="0" cy="0" r="132" fill="${C.lime}"/>`, "pop", 742, 168) +
    anim(`<rect x="-64" y="-64" width="128" height="128" rx="20" fill="${C.blue}" transform="rotate(-12)"/>`, "pop", 640, 318) +
    anim(`<path d="M0 0 L0 -176 A176 176 0 0 0 -176 0 Z" fill="${C.pink}"/>`, "pop", 880, 460) +
    anim(sparkle(0, 0, 34, C.paper), "pop", 820, 286);
  const body =
    `<g>${storyBar(28, 1)}</g>` +
    `<g clip-path="url(#hc)">${shapes}</g>` +
    anim(label(48, 92, `GitHub Wrapped · @${config.login}`, { fill: C.lime }), "rise") +
    anim(text(44, 92 + big * 0.98, name, { f: "black", size: big }), "rise") +
    anim(text(44, 92 + big * 1.92, String(d.year), { f: "black", size: big, fill: C.lime }), "rise") +
    anim(text(44, 92 + big * 2.86, "Wrapped", { f: "black", size: big }), "rise") +
    anim(text(48, H - 40, config.tagline, { f: "semi", size: fit(config.tagline, "semi", 22, 520), opacity: 0.75 }), "rise");
  return svg(W, H, `<defs><clipPath id="hc"><rect width="${W}" height="${H}" rx="32"/></clipPath></defs>${body}`, `${config.displayName}'s ${d.year} GitHub Wrapped`);
}

function statsCard(d) {
  const P = 24, G = 16;
  let y = 24;
  let b = `<g>${storyBar(y, 2)}</g>`;
  y += 24;

  // Row 1: contributions + streak
  const h1 = 270, w1 = 508, w2 = W - P * 2 - G - w1;
  {
    let c = `<rect width="${w1}" height="${h1}" rx="28" fill="${C.lime}"/>`;
    c += label(28, 44, "Contributions");
    const n = fmt(d.total);
    c += text(22, 148, n, { f: "black", size: fit(n, "black", 128, w1 - 56), fill: C.ink });
    const bx = 28, bw = w1 - 56, gap = 8, barW = (bw - gap * 11) / 12, base = h1 - 46, maxH = 70;
    const max = Math.max(...d.monthly, 1);
    for (let i = 0; i < 12; i++) {
      const hh = Math.max(6, (d.monthly[i] / max) * maxH);
      const best = i === d.bestMonth.idx;
      c += `<rect class="grow" style="animation-delay:${(0.3 + i * 0.04).toFixed(2)}s" x="${bx + i * (barW + gap)}" y="${base - hh}" width="${barW}" height="${hh}" rx="6" fill="${C.ink}" fill-opacity="${best ? 1 : 0.28}"/>`;
      c += text(bx + i * (barW + gap) + barW / 2, h1 - 20, MON3[i][0], { f: "mono", size: 12, fill: C.ink, anchor: "middle", opacity: best ? 1 : 0.55 });
    }
    b += anim(c, "rise", P, y);
  }
  {
    let c = `<rect width="${w2}" height="${h1}" rx="28" fill="${C.pink}"/>`;
    c += label(28, 44, "Longest streak");
    const n = String(d.longestStreak);
    c += text(22, 148, n, { f: "black", size: fit(n, "black", 128, w2 - 56), fill: C.ink });
    c += text(28, 190, d.longestStreak === 1 ? "day in a row" : "days in a row", { f: "semi", size: 26, fill: C.ink });
    c += label(28, h1 - 28, `Current streak: ${d.currentStreak} ${d.currentStreak === 1 ? "day" : "days"}`, { size: 13 });
    b += anim(c, "rise", P + w1 + G, y);
  }
  y += h1 + G;

  // Row 2: best month, best day, stars
  const h2 = 210, w3 = (W - P * 2 - G * 2) / 3;
  const tiles = [
    { fill: C.lilac, lab: "Best month", big: MON3[d.bestMonth.idx], sub: `${fmt(d.bestMonth.count)} contributions`, ink: C.ink },
    { fill: C.orange, lab: "Best day", big: DAYS[d.bestDay.idx].slice(0, 3), sub: `${fmt(d.bestDay.count)} on ${DAYS[d.bestDay.idx]}s`, ink: C.ink },
    { fill: C.blue, lab: "Stars", big: fmt(d.stars), sub: `across ${d.publicRepos} public repos`, ink: C.paper, star: true },
  ];
  tiles.forEach((t, i) => {
    let c = `<rect width="${w3}" height="${h2}" rx="28" fill="${t.fill}"/>`;
    c += label(24, 40, t.lab, { fill: t.ink });
    if (t.star) c += `<g class="pop" style="animation-delay:.6s">${sparkle(w3 - 44, 44, 26, C.lime)}</g>`;
    c += text(20, 148, t.big, { f: "black", size: fit(t.big, "black", 84, w3 - 40), fill: t.ink });
    c += label(24, h2 - 26, t.sub, { fill: t.ink, size: 12, opacity: 0.8 });
    b += anim(c, "rise", P + i * (w3 + G), y);
  });
  y += h2 + G + 12;

  // Row 3: languages
  {
    const top = d.languages[0]?.name || "None yet";
    let c = label(4, 24, "Top languages", { fill: C.paper });
    c += text(W - P * 2 - 4, 30, top, { f: "black", size: fit(top, "black", 40, 420), anchor: "end" });
    const bw = W - P * 2, by = 52;
    let x = 0, segs = "";
    d.languages.forEach((l, i) => {
      const w = (l.pct / 100) * bw;
      segs += `<rect x="${x}" y="${by}" width="${Math.max(w, 0)}" height="28" fill="${SERIES[i % SERIES.length]}"/>`;
      x += w;
    });
    c += `<defs><clipPath id="lb"><rect x="0" y="${by}" width="${bw}" height="28" rx="14"/></clipPath></defs>`;
    c += `<rect x="0" y="${by}" width="${bw}" height="28" rx="14" fill="${C.ink2}"/>`;
    c += `<g clip-path="url(#lb)"><g class="sweep" style="animation-delay:.5s">${segs}</g></g>`;
    let lx = 0, ly = by + 64;
    d.languages.forEach((l, i) => {
      const s = `${l.name} ${l.pct}%`;
      const w = width(s.toUpperCase(), "mono", 15) + 22 + 28;
      if (lx + w > bw) { lx = 0; ly += 30; }
      c += `<rect x="${lx}" y="${ly - 13}" width="14" height="14" rx="3" fill="${SERIES[i % SERIES.length]}"/>`;
      c += label(lx + 22, ly, s, { fill: C.paper });
      lx += w;
    });
    b += anim(c, "rise", P, y);
    y += ly + 28;
  }

  // Row 4: personality
  {
    const pw = W - P * 2, ph = 84;
    let c = `<rect x="1.5" y="1.5" width="${pw - 3}" height="${ph - 3}" rx="${(ph - 3) / 2}" fill="none" stroke="${C.paper}" stroke-width="3"/>`;
    c += label(36, ph / 2 + 6, "Coding personality", { fill: C.paper });
    const n = d.personality.name;
    c += text(pw - 36, ph / 2 + 14, n, { f: "black", size: fit(n, "black", 42, pw - 340), anchor: "end" });
    c += text(pw / 2, ph + 40, d.personality.blurb, { f: "semi", size: fit(d.personality.blurb, "semi", 22, pw - 40), anchor: "middle", opacity: 0.75 });
    b += anim(c, "rise", P, y);
    y += ph + 72;
  }

  // Row 5: contribution grid for the year
  {
    const first = new Date(`${d.year}-01-01T00:00:00Z`);
    const offset = first.getUTCDay();
    const cols = 53, gw = W - P * 2, cell = (gw - (cols - 1) * 3) / cols;
    const max = Math.max(...d.days.map((x) => x.contributionCount), 1);
    let c = "";
    for (const x of d.days) {
      const idx = Math.round((Date.parse(`${x.date}T00:00:00Z`) - first) / 86400000) + offset;
      const col = Math.floor(idx / 7), row = idx % 7;
      const v = x.contributionCount;
      const op = v === 0 ? 0.1 : 0.3 + 0.7 * Math.min(1, Math.sqrt(v / max));
      c += `<rect x="${(col * (cell + 3)).toFixed(1)}" y="${(row * (cell + 3)).toFixed(1)}" width="${cell.toFixed(1)}" height="${cell.toFixed(1)}" rx="3" fill="${v === 0 ? C.paper : C.lime}" fill-opacity="${op.toFixed(2)}"/>`;
    }
    b += anim(c, "rise", P, y);
    y += 7 * (cell + 3) + 24;
  }

  const range = `${d.from.getUTCDate()} ${MON3[d.from.getUTCMonth()]} to ${d.to.getUTCDate()} ${MON3[d.to.getUTCMonth()]} ${d.year}`;
  b += label(P + 4, y + 16, `github.com/${config.login}`, { fill: C.paper, size: 13, opacity: 0.6 });
  b += label(W - P - 4, y + 16, range, { fill: C.paper, size: 13, opacity: 0.6, anchor: "end" });
  const H = y + 48;
  return svg(W, H, b, `${config.displayName}'s ${d.year} GitHub stats: ${fmt(d.total)} contributions, ${d.longestStreak} day streak`);
}

function topCard(d) {
  const P = 24;
  let b = `<rect width="${W}" height="100%" rx="32" fill="${C.blue}"/>` + `<g>${storyBar(28, 3)}</g>`;
  const colW = (W - P * 2 - 48) / 2, lx = P + 24, rx = P + 24 + colW + 48;
  b += anim(label(lx, 84, "Top repos", { fill: C.lime }), "rise");
  b += anim(label(rx, 84, "By the numbers", { fill: C.lime }), "rise");

  const rowH = 76;
  let y = 120;
  if (!d.topRepos.length) {
    b += anim(text(lx, y + 40, "Mostly private work", { f: "black", size: 34 }), "rise");
    b += anim(text(lx, y + 76, "this year.", { f: "black", size: 34 }), "rise");
  }
  d.topRepos.forEach((r, i) => {
    let c = text(0, 40, String(i + 1), { f: "black", size: 44, fill: C.lime });
    const nx = 48;
    c += text(nx, 30, truncate(r.name, "semi", 28, colW - nx), { f: "semi", size: 28 });
    c += label(nx, 56, [`${fmt(r.commits)} commits`, r.lang].filter(Boolean).join(" · "), { fill: C.paper, size: 13, opacity: 0.75 });
    b += anim(c, "rise", lx, y + i * rowH);
  });

  const nums = [
    [fmt(d.activeDays), "days you shipped code"],
    [fmt(d.prs), "pull requests opened"],
    [fmt(d.reviews), "code reviews"],
    [fmt(d.biggestDay.count), d.biggestDay.date ? `on ${Number(d.biggestDay.date.slice(8))} ${MON3[Number(d.biggestDay.date.slice(5, 7)) - 1]}, your biggest day` : "your biggest day"],
  ];
  nums.forEach(([n, l], i) => {
    let c = text(0, 44, n, { f: "black", size: fit(n, "black", 52, colW) });
    c += label(2, 70, l, { fill: C.paper, size: 13, opacity: 0.75 });
    b += anim(c, "rise", rx, 112 + i * 92);
  });
  const H = Math.max(120 + Math.max(d.topRepos.length, 2) * rowH, 112 + 4 * 92) + 40;
  return svg(W, H, b.replace('height="100%"', `height="${H}"`), `${config.displayName}'s top repos and numbers for ${d.year}`);
}

function careerCard() {
  const P = 24;
  const items = config.career || [];
  const rowH = 64, top = 176;
  const H = top + items.length * rowH + 40;
  let b = `<rect width="${W}" height="${H}" rx="32" fill="${C.paper}"/>`;
  b += `<g>${storyBar(28, 4).replaceAll(C.paper, C.ink)}</g>`;
  b += anim(label(P + 24, 84, "All time", { fill: C.ink }), "rise");
  b += anim(text(P + 20, 140, "Top artists, career edition", { f: "black", size: fit("Top artists, career edition", "black", 52, W - 2 * P - 40), fill: C.ink }), "rise");
  items.forEach((it, i) => {
    let c = `<line x1="0" y1="-${rowH - 44}" x2="${W - 2 * P - 48}" y2="-${rowH - 44}" stroke="${C.ink}" stroke-opacity="0.12" stroke-width="1.5"/>`;
    const accent = i === 0;
    c += text(0, 28, String(i + 1).padStart(2, "0"), { f: "mono", size: 16, fill: C.ink, opacity: 0.5 });
    c += text(52, 32, it.name, { f: "black", size: 36, fill: C.ink });
    const right = `${it.role} · ${it.period}`;
    c += label(W - 2 * P - 48, 26, right, { fill: C.ink, size: 13, anchor: "end", opacity: 0.7 });
    if (accent) c += `<rect x="${52 + width(it.name, "black", 36) + 14}" y="6" width="58" height="26" rx="13" fill="${C.lime}"/>` + label(52 + width(it.name, "black", 36) + 43, 24, "Now", { size: 12, anchor: "middle" });
    b += anim(c, "rise", P + 24, top + i * rowH);
  });
  return svg(W, H, b, `${config.displayName}'s career so far`);
}

// ---------- main ----------
const info = yearInfo();
const user = DEMO ? demoData(info) : await fetchGitHub(config.login, info.from, info.to);
const data = compute(user, info);
await mkdir(OUT, { recursive: true });
const cards = { "hero.svg": heroCard(data), "stats.svg": statsCard(data), "top.svg": topCard(data), "career.svg": careerCard() };
for (const [file, content] of Object.entries(cards)) await writeFile(path.join(OUT, file), content);
console.log(`Wrapped ${data.year}: ${data.total} contributions, ${data.longestStreak}-day streak, personality "${data.personality.name}". Wrote ${Object.keys(cards).join(", ")} to ${path.relative(process.cwd(), OUT) || OUT}${DEMO ? " (demo data)" : ""}.`);
