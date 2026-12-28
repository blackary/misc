/* Shared ranking logic: exact names/aliases first, then partial names and context. */
const AtlasSearch = (() => {
  const norm = (x) =>
    String(x ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const words = (x) => norm(x).split(" ").filter(Boolean);
  const months = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  function monthNumber(name) {
    const normalized = name.toLowerCase();
    return months.findIndex((month) =>
      [month.toLowerCase(), month.slice(0, 3).toLowerCase()].includes(normalized),
    ) + 1;
  }

  // Keep uncertainty, alternatives and ranges intact.
  function formatDate(value) {
    function token(year, month, day, alternate) {
      const label = months[+month - 1]?.slice(0, 3);
      if (!label) return null;
      if (!day) return label + " " + year;
      const last = new Date(Date.UTC(+year, +month, 0)).getUTCDate();
      if (+day < 1 || +day > last || (alternate && (+alternate < 1 || +alternate > last)))
        return null;
      const days = String(+day) + (alternate ? "/" + Number(alternate) : "");
      return label + " " + days + ", " + year;
    }
    return String(value ?? "")
      .replace(
        /\b(\d{4})-(\d{2})(?:-(\d{2})(?:\/(\d{2}))?)?\b(?!-\d)/g,
        (raw, year, month, day, alternate) => token(year, month, day, alternate) ?? raw,
      )
      .replace(
        /\b(?:(\d{1,2})(?: ([A-Za-z]+))? (and|or) )?(?:(\d{1,2}) )?([A-Za-z]+) (\d{4})\b/gi,
        (raw, firstDay, firstMonth, join, day, name, year) => {
          const month = monthNumber(name);
          if (!join) return token(year, month, day) ?? raw;
          if (!day) return raw;
          const first = token(year, firstMonth ? monthNumber(firstMonth) : month, firstDay);
          const second = token(year, month, day);
          return first && second ? first + " " + join + " " + second : raw;
        },
      );
  }

  function near(a, b) {
    if (a.length < 4 || Math.abs(a.length - b.length) > 1) return false;
    let i = 0,
      j = 0,
      changes = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        i++;
        j++;
        continue;
      }
      if (++changes > 1) return false;
      if (a.length > b.length) i++;
      else if (a.length < b.length) j++;
      else {
        i++;
        j++;
      }
    }
    return changes + (a.length - i) + (b.length - j) <= 1;
  }
  function score(person, query, sourceText = "") {
    const q = norm(query),
      terms = words(query);
    if (!terms.length) return 1;
    const names = [person.name, ...(person.aliases || [])].map(norm);
    let best = 0;
    for (const name of names) {
      const tokens = words(name);
      if (name === q) best = Math.max(best, 2000);
      if (name.includes(q))
        best = Math.max(best, 1500 + (name.startsWith(q) ? 100 : 0));
      if (terms.every((t) => tokens.some((w) => w === t))) {
        let value = 1300;
        if (tokens[0] === terms[0]) value += 120;
        if (tokens.at(-1) === terms.at(-1)) value += 100;
        best = Math.max(best, value);
      }
      if (terms.every((t) => tokens.some((w) => w.startsWith(t))))
        best = Math.max(
          best,
          1100 + (tokens[0]?.startsWith(terms[0]) ? 100 : 0),
        );
      if (terms.every((t) => tokens.some((w) => w.includes(t))))
        best = Math.max(best, 950);
      if (terms.every((t) => tokens.some((w) => w.startsWith(t) || near(t, w))))
        best = Math.max(best, 760 + (tokens[0]?.startsWith(terms[0]) ? 50 : 0));
    }
    const context = norm(
      [
        person.branch,
        person.place,
        person.birth,
        person.death,
        formatDate(person.birth),
        formatDate(person.death),
        person.notes,
      ].join(" "),
    );
    const nameText = names.join(" ");
    if (terms.every((t) => (nameText + " " + context).includes(t))) {
      const nameMatches = terms.filter((t) => nameText.includes(t)).length;
      best = Math.max(best, 300 + nameMatches * 80);
    }
    const all = [nameText, context, norm(sourceText)].join(" ");
    if (terms.every((t) => all.includes(t)))
      best = Math.max(
        best,
        100 + terms.filter((t) => nameText.includes(t)).length * 50,
      );
    return best;
  }
  function filterRanked(ranked, query, scope = "smart") {
    if (!words(query).length) return ranked;
    const matches = ranked.filter((x) => x.score > 0);
    const names = matches.filter((x) => x.score >= 700);
    if (scope === "names") return names;
    return scope === "smart" && names.length ? names : matches;
  }
  return { norm, score, filterRanked, formatDate };
})();
if (typeof module !== "undefined" && module.exports)
  module.exports = AtlasSearch;
