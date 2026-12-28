const assert = require("node:assert/strict");
const { score, filterRanked } = require("./search.js");
const d = require("./tree.json");
const sources = new Map(d.sources.map((s) => [s.id, s.title]));
function find(q) {
  return d.people
    .map((p) => [
      p,
      score(p, q, p.sources.map((k) => sources.get(k)).join(" ")),
    ])
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1] || a[0].name.localeCompare(b[0].name))
    .map(([p]) => p.id);
}
for (const [query, id] of [
  ["Henry Blackwood", "henry-blackwood"],
  ["Henry George Blackwood", "henry-blackwood"],
  ["Henry Blakwood", "henry-blackwood"],
  ["James Andrew Cole", "jim-cole"],
  ["Jim Cole", "jim-cole"],
  ["Eleseander", "alex-reynolds"],
  ["Luther Garriott Cole", "luther-cole"],
  ["Tunis Cole", "tunis-cole"],
  ["Rosetta Kerr", "rosetta-kerr"],
  ["George Washington Hodson", "gw-hodson"],
  ["David Fairie", "david-fairie"],
  ["Warrenpoint", "john-mcc"],
]) {
  const results = find(query);
  assert.equal(results[0], id, query + ": " + results.slice(0, 6).join(", "));
  console.log(query + " → " + results[0]);
}
assert.deepEqual(find("zzzznotaperson"), []);

const ranked = d.people.map((p) => ({
  p,
  score: score(
    p,
    "Henry Blackwood",
    p.sources.map((k) => sources.get(k)).join(" "),
  ),
}));
assert.deepEqual(
  filterRanked(ranked, "Henry Blackwood", "smart")
    .map((x) => x.p.id)
    .sort(),
  ["henry-blackwood", "junior"],
);
assert.ok(filterRanked(ranked, "Henry Blackwood", "all").length > 2);
console.log("Smart vs all fields: passed");

const { formatDate } = require("./search.js");
for (const [input, expected] of [
  ["1885-02-07?", "Feb 7, 1885?"],
  ["1966-09", "Sep 1966"],
  ["1927-08-03 / 1927-08-08", "Aug 3, 1927 / Aug 8, 1927"],
  ["1807-03-25 or 1807-05-25", "Mar 25, 1807 or May 25, 1807"],
  ["1880-08-05/06", "Aug 5/6, 1880"],
  ["3 Sep 1902", "Sep 3, 1902"],
  ["25 December 1955", "Dec 25, 1955"],
  ["before june 1901", "before Jun 1901"],
  ["8 or 10 February 1831", "Feb 8, 1831 or Feb 10, 1831"],
  ["12 February and 21 March 1846", "Feb 12, 1846 and Mar 21, 1846"],
  ["29 February and 1 March 1900", "29 February and 1 March 1900"],
  ["30 or 31 April 1900", "30 or 31 April 1900"],
  ["early February (year uncertain)", "early February (year uncertain)"],
  ["c. 1845", "c. 1845"],
  ["1900-02-29", "1900-02-29"],
  ["2000-02-29", "Feb 29, 2000"],
  ["1900-04-30/31", "1900-04-30/31"],
]) {
  assert.equal(formatDate(input), expected);
  assert.equal(formatDate(expected), expected);
}
const sample = { name: "Example", birth: "1885-02-07?" };
assert(score(sample, "Feb 7, 1885") > 0);
assert(score(sample, "1885-02-07") > 0);
const sharedYear = { name: "Example", birth: "12 February and 21 March 1846" };
assert(score(sharedYear, "Feb 12, 1846") > 0);
assert(score(sharedYear, "Mar 21, 1846") > 0);
