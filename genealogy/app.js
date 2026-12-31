"use strict";
const $ = (s) => document.querySelector(s),
  $$ = (s) => Array.from(document.querySelectorAll(s));
const esc = (x) =>
  String(x ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const slug = (x) =>
  String(x ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const yr = (x) => {
  const m = String(x || "").match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  return m ? +m[0] : null;
};
const branchColors = {
  "Sanderson / Ward / Long": "#4d7c0f",
  Blackwood: "#426852",
  "McClenahan / Urie": "#906547",
  "Wright / Beatty": "#766b97",
  "Mitchell / Allen": "#9b625f",
  "Cole / Scott": "#52778a",
  Reynolds: "#477984",
  "Hodson / Quaker": "#9d863f",
  "Wisehart / McCarty": "#7e7751",
  Faris: "#68754b",
  "Kerr / Copeland": "#345a8a",
  "Keesling / Olinger": "#884865",
  "Slack / Seneker": "#a05135",
  "Long / Rooney": "#246762",
};
const color = (b) => branchColors[b] || "#64796d";
const safeUrl = (x) => {
  try {
    const u = new URL(x);
    return u.protocol === "https:" ? u.href : "";
  } catch {
    return "";
  }
};
const dt = AtlasSearch.formatDate;
const lifesp = (p) =>
  p.birth || p.death
    ? [p.birth ? dt(p.birth) : "?", p.death ? dt(p.death) : "?"].join(" – ")
    : "Dates unknown";
const evidence = (s) =>
  ({
    supported: "Supported",
    tentative: "Tentative",
    conflict: "Conflicting",
    private: "Private",
    open: "Open",
    resolved: "Resolved",
  })[s] || s;
const chip = (s) => `<span class="chip ${esc(s)}">${esc(evidence(s))}</span>`;
let data,
  publicData,
  P,
  S,
  parents,
  children,
  spouses,
  localMode = false;
const initialState = {
  view: "tree",
  focus: "family",
  selected: null,
  direction: "ancestors",
  depth: 4,
  hypotheses: true,
  zoom: 1,
  fit: false,
  pan: "",
  query: "",
  branch: "",
  evidence: "",
  from: "",
  to: "",
  sort: "relevance",
  scope: "smart",
  kind: "Milestone",
  span: 25,
  timelineYear: null,
  issueStatus: "all",
  sourceKind: "",
};
let state = { ...initialState };
const main = $("#main"),
  inspector = $("#inspector");
const drawerMedia = matchMedia("(max-width: 920px)");
const drawerBackground = [$(".masthead"), $("#local-banner"), $(".sidebar"), main];
let panelTrigger = null;
function validate(d) {
  if (
    !d ||
    d.schemaVersion !== 1 ||
    !["people", "links", "sources", "events", "issues", "branches"].every((k) =>
      Array.isArray(d[k]),
    )
  )
    throw Error("This isn't an atlas data file (schema version 1).");
  if (d.people.length > 10000) throw Error("Data file is too large.");
  const ids = new Set(),
    src = new Set();
  for (const x of d.sources) {
    if (
      typeof x.id !== "string" ||
      !x.id ||
      src.has(x.id) ||
      typeof x.title !== "string"
    )
      throw Error("Invalid or duplicate source.");
    src.add(x.id);
  }
  const checkSources = (a) => Array.isArray(a) && a.every((k) => src.has(k));
  for (const x of d.people) {
    if (
      typeof x.id !== "string" ||
      !x.id ||
      ids.has(x.id) ||
      typeof x.name !== "string" ||
      !x.name ||
      typeof x.branch !== "string" ||
      !["supported", "tentative", "conflict"].includes(x.status) ||
      !checkSources(x.sources)
    )
      throw Error("Invalid or duplicate person: " + x.id);
    ids.add(x.id);
  }
  for (const x of d.links) {
    if (
      !ids.has(x.from) ||
      !ids.has(x.to) ||
      x.from === x.to ||
      !["parent", "spouse"].includes(x.type) ||
      !["supported", "tentative", "conflict"].includes(x.status) ||
      !checkSources(x.sources)
    )
      throw Error("Invalid relationship: " + x.from + " → " + x.to);
  }
  for (const x of d.events) {
    if (
      !Number.isInteger(x.year) ||
      x.year < 1 ||
      x.year > 2200 ||
      !Array.isArray(x.people) ||
      !x.people.every((k) => ids.has(k)) ||
      !checkSources(x.sources)
    )
      throw Error("Invalid event: " + x.title);
  }
  for (const x of d.issues) {
    if (
      !Array.isArray(x.people) ||
      !x.people.every((k) => ids.has(k)) ||
      !checkSources(x.sources) ||
      !["open", "conflict", "resolved"].includes(x.status)
    )
      throw Error("Invalid issue: " + x.title);
  }
  if (
    !d.branches.length ||
    !d.branches.every((b) => ids.has(b.root) && typeof b.label === "string")
  )
    throw Error("Invalid branch root.");
  const graph = new Map(d.people.map((x) => [x.id, []]));
  for (const x of d.links)
    if (x.type === "parent") graph.get(x.from).push(x.to);
  const visiting = new Set(),
    done = new Set();
  function dfs(k) {
    if (visiting.has(k)) throw Error("Cyclic parent relationship: " + k);
    if (done.has(k)) return;
    visiting.add(k);
    for (const n of graph.get(k)) dfs(n);
    visiting.delete(k);
    done.add(k);
  }
  for (const k of ids) dfs(k);
  return d;
}
function init(d, local = false) {
  validate(d);
  data = d;
  localMode = local;
  P = new Map(d.people.map((p) => [p.id, p]));
  S = new Map(d.sources.map((s) => [s.id, s]));
  parents = new Map(d.people.map((p) => [p.id, []]));
  children = new Map(d.people.map((p) => [p.id, []]));
  spouses = new Map(d.people.map((p) => [p.id, []]));
  for (const l of d.links) {
    if (l.type === "parent") {
      parents.get(l.to).push({ ...l, id: l.from });
      children.get(l.from).push({ ...l, id: l.to });
    } else {
      spouses.get(l.from).push({ ...l, id: l.to });
      spouses.get(l.to).push({ ...l, id: l.from });
    }
  }
  state = {
    ...initialState,
    focus: P.has("family") ? "family" : d.branches[0].root,
  };
  $("#global-search").value = "";
  $("#suggestions").hidden = true;
  $("#suggestions").replaceChildren();
  inspector.replaceChildren();
  $("#updated").textContent = local
    ? ""
    : `Updated ${data.updated || "—"}`;
  $("#updated").title = !local && data.sourceModified
    ? "Google Doc revision: " + new Date(data.sourceModified).toLocaleString()
    : "";
  $("#people-count").textContent = d.people.filter((p) => !p.private).length;
  $("#issue-count").textContent = d.issues.filter(
    (i) => i.status !== "resolved",
  ).length;
  closeInspector();
  sourceUsage = indexSourceUsage(d);
  $("#local-banner").hidden = !local;
  $("#reset-data").disabled = !publicData;
  $("#local-status").textContent = local
    ? "Using local file: " + local + " · stays on this device"
    : "";
  if (!local) return restoreRoute(true);
  render();
}
let sourceUsage,
  restoring = false;
function indexSourceUsage(dataset) {
  const index = new Map(
    dataset.sources.map(({ id }) => [
      id,
      { counts: { people: 0, links: 0, events: 0, issues: 0 }, people: new Set() },
    ]),
  );
  const citedPeople = {
    people: (person) => [person.id],
    links: (link) => [link.from, link.to],
    events: (event) => event.people,
    issues: (issue) => issue.people,
  };
  for (const [section, personIds] of Object.entries(citedPeople)) {
    for (const item of dataset[section]) {
      const visiblePeople = personIds(item).filter((id) => !P.get(id).private);
      for (const id of new Set(item.sources)) {
        const entry = index.get(id);
        entry.counts[section]++;
        for (const person of visiblePeople) entry.people.add(person);
      }
    }
  }
  return index;
}
function usage(counts) {
  const nonzero = Object.entries(counts).filter(([, n]) => n);
  const total = nonzero.reduce((sum, [, n]) => sum + n, 0);
  if (total === 0) return "0 references";
  const breakdown = nonzero.map(([key, n]) => {
    const label = n === 1 ? (key === "people" ? "person" : key.slice(0, -1)) : key;
    return n + " " + label;
  });
  const label = total === 1 ? "reference" : "references";
  return `${total} ${label} (${breakdown.join(", ")})`;
}
function route() {
  if (state.view !== "tree") return "#" + state.view;
  const path =
    "#tree/" +
    encodeURIComponent(state.focus) +
    (state.direction === "descendants" ? "/descendants" : "");
  const options = new URLSearchParams();
  if (state.depth !== initialState.depth) options.set("depth", state.depth === Infinity ? "all" : state.depth);
  if (!state.hypotheses) options.set("hypotheses", "0");
  if (state.vertical) options.set("layout", "vertical");
  if (state.fit) options.set("zoom", "fit");
  else if (state.zoom !== 1) options.set("zoom", Math.round(state.zoom * 100));
  if (state.pan && !state.fit) options.set("pan", state.pan);
  return path + (options.toString() ? "?" + options : "");
}
function readTreeOptions(query) {
  const options = new URLSearchParams(query);
  if (options.get("depth") === "all") state.depth = Infinity;
  const depth = Number(options.get("depth"));
  if (Number.isInteger(depth) && depth >= 1 && depth <= 10) state.depth = depth;
  state.hypotheses = options.get("hypotheses") !== "0";
  state.vertical = options.get("layout") === "vertical";
  const zoom = options.get("zoom");
  state.fit = zoom === "fit";
  if (Number.isInteger(+zoom) && +zoom >= 1 && +zoom <= 400)
    state.zoom = +zoom / 100;
  const pan = options.get("pan");
  if (
    !state.fit &&
    /^\d{1,4}-\d{1,4}$/.test(pan) &&
    pan.split("-").every((n) => Number(n) <= 1000)
  )
    state.pan = pan;
}
function setHash(hash = route(), replace = false) {
  if (localMode || restoring) return;
  const method =
    replace || !location.hash || location.hash === hash
      ? "replaceState"
      : "pushState";
  history[method]({ atlas: { ...state } }, "", hash);
}
function restoreRoute(initial = false) {
  if (!P) return;
  if (localMode) {
    closeInspector();
    return;
  }
  restoring = true;
  const previousTrigger = panelTrigger;
  const wasOpen = !inspector.hidden;
  closeInspector();
  const [path, query] = location.hash.slice(1).split("?");
  let [view, key, direction] = path.split("/");
  try {
    key = decodeURIComponent(key || "");
  } catch {
    key = "";
  }
  const saved = initial ? null : history.state?.atlas;
  if (saved && P.has(saved.focus))
    Object.assign(state, saved, { selected: null });
  else {
    // A pasted route should not inherit filters from the previous view.
    state = { ...initialState };
    if (view === "timeline" && key.startsWith("p")) state.kind = "Life events";
    state.view = ["tree", "people", "timeline", "research", "sources"].includes(
      view,
    )
      ? view
      : "tree";
    state.focus = P.has(key)
      ? key
      : P.has("family")
        ? "family"
        : data.branches[0].root;
    if (view === "tree") {
      const dir = direction || new URLSearchParams(query).get("dir");
      state.direction = dir === "descendants" ? "descendants" : "ancestors";
      readTreeOptions(query);
    }
  }
  $("#suggestions").hidden = true;
  $("#global-search").value = "";
  render(view === "timeline" ? key : undefined);
  if (view === "person" && P.has(key)) showPerson(key);
  else if (view === "timeline" && key && currentEvents.has(key)) showEvent(key);
  restoring = false;
  if (inspector.hidden) {
    setHash(route(), true);
    if (wasOpen) restorePanelFocus(previousTrigger);
  }
}
window.addEventListener("hashchange", () => restoreRoute());
function syncDrawer() {
  const modal = drawerMedia.matches && !inspector.hidden;
  for (const element of drawerBackground) element.inert = modal;
  if (modal) inspector.setAttribute("aria-modal", "true");
  else inspector.removeAttribute("aria-modal");
  $("#backdrop").hidden = !modal;
}
drawerMedia.addEventListener("change", () => {
  syncDrawer();
  if (
    drawerMedia.matches && !inspector.hidden &&
    !inspector.contains(document.activeElement)
  )
    inspector.querySelector("[data-close]").focus({ preventScroll: true });
});
function openPanel(hash, trigger) {
  if (inspector.hidden) {
    panelTrigger = trigger || null;
    if (!restoring) setHash(route(), true);
  }
  inspector.hidden = false;
  setHash(hash);
}
function focusPanel() {
  inspector.querySelector("h2").id = "inspector-title";
  inspector.scrollTop = 0;
  inspector.querySelector("[data-close]").focus({ preventScroll: true });
  syncDrawer();
}
function restorePanelFocus(trigger) {
  let button = trigger;
  if (trigger && (!trigger.isConnected || !trigger.getClientRects().length)) {
    const key = trigger.dataset.person ? "person" : "event";
    button = main.querySelector(
      `button[data-${key}="${CSS.escape(trigger.dataset[key])}"]`,
    );
  }
  (button || main).focus({ preventScroll: true });
}
function dismiss() {
  if (inspector.hidden) return;
  const trigger = panelTrigger;
  closeInspector();
  setHash(route(), true);
  restorePanelFocus(trigger);
}
$("#backdrop").onclick = dismiss;
function renderNav() {
  $$("#nav button").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === state.view);
    if (b.dataset.view === state.view) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  $("#branch-menu").innerHTML = data.branches
    .map(
      (b) =>
        `<button data-root="${esc(b.root)}" class="${state.view === "tree" && state.focus === b.root ? "active" : ""}"><span class="branch-dot" style="--branch:${color(P.get(b.root).branch)}"></span>${esc(b.label)}</button>`,
    )
    .join("");
}
function render(timelineEventKey) {
  if (state.view !== "tree") treeFitObserver.disconnect();
  main.scrollTop = 0;
  renderNav();
  setHash();
  ({
    tree: renderTree,
    people: renderPeople,
    timeline: renderTimeline,
    research: renderResearch,
    sources: renderSources,
  })[state.view](timelineEventKey);
}
function switchView(v) {
  $("#global-search").value = "";
  $("#suggestions").hidden = true;
  state.view = v;
  state.query = "";
  state.scope = "smart";
  state.branch = "";
  state.evidence = "";
  state.from = "";
  state.to = "";
  closeInspector();
  render();
}
function focus(id, direction = "ancestors") {
  if (!P.has(id)) return;
  $("#global-search").value = "";
  $("#suggestions").hidden = true;
  state.focus = id;
  state.pan = "";
  state.direction = direction;
  state.view = "tree";
  state.selected = null;
  closeInspector();
  render();
}
const header = (title, description, extra = "") =>
  `<div class="view-heading"><div><h1>${esc(title)}</h1><p>${esc(description)}</p></div>${extra}</div>`;
const options = (arr, sel, all = "") =>
  `<option value="">${esc(all)}</option>` +
  arr
    .map(
      (v) =>
        `<option ${v === sel ? "selected" : ""} value="${esc(v)}">${esc(v)}</option>`,
    )
    .join("");
const branches = () =>
  Array.from(
    new Set(data.people.filter((p) => !p.private).map((p) => p.branch)),
  ).sort();
const searchText = (p) =>
  slug(
    [
      p.name,
      p.branch,
      p.birth,
      p.death,
      dt(p.birth),
      dt(p.death),
      p.place,
      p.notes,
      ...(p.aliases || []),
      ...p.sources.map((id) => S.get(id)?.title),
    ].join(" "),
  );
const searchScore = (p, q) =>
  AtlasSearch.score(
    p,
    q,
    p.sources.map((id) => S.get(id)?.title || "").join(" "),
  );
const matches = (p, q) => !q || searchScore(p, q) > 0;
const limitSearch = (people, q, scope = "smart") =>
  AtlasSearch.filterRanked(
    people.map((p) => ({ p, score: searchScore(p, q) })),
    q,
    scope,
  ).map((x) => x.p);
function personFilter(p) {
  if (p.private && state.evidence !== "private") return false;
  if (state.branch && p.branch !== state.branch) return false;
  if (state.evidence && state.evidence !== (p.private ? "private" : p.status))
    return false;
  if (!matches(p, state.query)) return false;
  if (state.from || state.to) {
    let b = yr(p.birth),
      d = yr(p.death);
    if (b === null && d === null) return false;
    if (state.from && (d ?? b) < +state.from) return false;
    if (state.to && (b ?? d) > +state.to) return false;
  }
  return true;
}
function sourcesHtml(ids) {
  return (ids || [])
    .map((id) => {
      const s = S.get(id);
      if (!s) return "";
      const url = safeUrl(s.url);
      return `<div class="source-link">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)} ↗</a>` : `<strong>${esc(s.title)}</strong>`}<small>${esc(s.kind || "")}</small>${s.detail ? `<small>${esc(s.detail)}</small>` : ""}</div>`;
    })
    .join("");
}
function showPerson(id, trigger) {
  const p = P.get(id);
  if (!p) return;
  openPanel("#person/" + encodeURIComponent(id), trigger);
  state.selected = id;
  const groups = [
    ["Parents", parents.get(id)],
    ["Spouses", spouses.get(id)],
    ["Children", children.get(id)],
  ];
  inspector.innerHTML = `<div class="inspector-top"><span class="eyebrow">Individual record</span>${!localMode && !p.private ? "<button data-copy aria-expanded='false'>Share<span aria-hidden='true'> ▾</span></button>" : ""}<button data-close aria-label="Close details">×</button></div><span style="color:${color(p.branch)};font-size:12px;font-weight:650">${esc(p.branch)}</span><h2>${esc(p.name)}</h2><div class="detail-years">${esc(lifesp(p))}</div>${p.place ? `<div class="detail-place">${esc(p.place)}</div>` : ""}<div style="margin-top:10px">${chip(p.private ? "private" : p.status)}</div>${p.aliases?.length ? `<p class="detail-place">Also: ${esc(p.aliases.join(", "))}</p>` : ""}<p class="profile-note">${esc(p.notes || "No additional biography recorded yet.")}</p><div class="profile-actions"><button class="primary" data-focus="${esc(id)}" data-direction="ancestors">Explore ancestors</button><button data-focus="${esc(id)}" data-direction="descendants">Descendants</button></div>${groups.map(([label, list]) => `<div class="section-label">${label} · ${list.length}</div>${list.length ? list.map((r) => `<button class="relation" data-person="${esc(r.id)}" title="${esc(r.note || evidence(r.status))}"><span>${esc(P.get(r.id).name)}${r.note ? `<small style="display:block;color:var(--muted);font-size:10px">${esc(r.note)}</small>` : ""}</span>${r.status !== "supported" ? chip(r.status) : `<span class="arrow">›</span>`}</button>`).join("") : "<p class='detail-place'>No records added.</p>"}`).join("")}<div class="section-label">Source notes</div>${sourcesHtml(p.sources)}${groups.some(([, list]) => list.length) ? `<details class="connection-sources"><summary>Relationship evidence</summary>${groups.flatMap(([label, list]) => list.map((r) => `<div class="source-link"><strong>${esc(P.get(r.id).name)}</strong> · ${esc(label)}<small>${esc(evidence(r.status))}${r.note ? " — " + esc(r.note) : ""}</small>${sourcesHtml(r.sources)}</div>`)).join("")}</details>` : ""}${
    data.issues.some((i) => i.people.includes(id))
      ? `<div class="section-label">Research questions</div>${data.issues
          .filter((i) => i.people.includes(id))
          .map(
            (i) =>
              `<p class="source-link"><strong>${esc(i.title)}</strong><br>${esc(i.detail)}<br><small>Next: ${esc(i.next)}</small></p>`,
          )
          .join("")}`
      : ""
  }`;
  $$(".tree-card").forEach((b) =>
    b.classList.toggle("active", b.dataset.person === id),
  );
  focusPanel();
}
function closeInspector() {
  inspector.hidden = true;
  panelTrigger = null;
  syncDrawer();
  state.selected = null;
  $$(".tree-card.active").forEach((b) => b.classList.remove("active"));
}
// A breadth-first search counts every edge once, in either direction.
// Keep the incoming edge so the diagram can distinguish parents from children.
function connectionPath(start, end, hypotheses) {
  const previous = new Map([[start, null]]);
  const queue = [start];
  for (const id of queue) {
    if (id === end) {
      const path = [];
      for (let at = end; at !== start; at = previous.get(at).via)
        path.push(previous.get(at));
      return path.reverse();
    }
    for (const [index, relation] of [[parents, "Parent"], [children, "Child"], [spouses, "Spouse"]]) {
      for (const edge of index.get(id)) {
        if (previous.has(edge.id) || (!hypotheses && edge.status !== "supported")) continue;
        previous.set(edge.id, { ...edge, via: id, relation });
        queue.push(edge.id);
      }
    }
  }
  return null;
}

// Lay out the selected path by generation, with other recorded parents in
// context. A co-parent edge does not imply a marriage.
// Keep the same point of the diagram under the cursor during zoom.
function zoomNavigation(view, content, read, set, fit) {
  function zoom(value, point) {
    const area = view.getBoundingClientRect();
    const x = point?.clientX ?? area.left + area.width / 2;
    const y = point?.clientY ?? area.top + area.height / 2;
    const before = content.getBoundingClientRect();
    set(Math.max(.01, Math.min(4, value)));
    const after = content.getBoundingClientRect();
    view.scrollBy(after.left - x + (x - before.left) * after.width / before.width,
      after.top - y + (y - before.top) * after.height / before.height);
  }
  view.step = change => zoom(change ? read() * 1.1 ** change : 1);
  view.fitDiagram = fit;
  view.onwheel = e => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY * (e.deltaMode ? 16 : 1);
    zoom(read() * Math.exp(Math.max(-.4, Math.min(.4, -delta * .005))), e);
  };
  // Safari exposes trackpad pinches as GestureEvents.
  view.gestures?.abort();
  view.gestures = new AbortController();
  const options = { passive: false, signal: view.gestures.signal };
  // On phones the two fingers can land on different cards. Track their
  // distance in viewport coordinates, leaving single-finger scrolling native.
  let pinch, start;
  function measure(e) {
    const [a, b] = e.touches;
    return {
      distance: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY),
      clientX: (a.clientX + b.clientX) / 2,
      clientY: (a.clientY + b.clientY) / 2,
    };
  }
  function track(e) {
    pinch = null;
    if (e.touches.length !== 2 ||
        !Array.from(e.touches).every(t => view.contains(t.target))) return;
    e.preventDefault();
    const { distance } = measure(e);
    if (distance) pinch = read() / distance;
  }
  view.addEventListener("touchstart", track, options);
  view.addEventListener("touchend", track, options);
  view.addEventListener("touchcancel", () => { pinch = null; }, options);
  view.addEventListener("touchmove", e => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const point = measure(e);
    zoom(pinch * point.distance, point);
  }, options);
  view.addEventListener("gesturestart", e => {
    e.preventDefault();
    start = read();
  }, options);
  view.addEventListener("gesturechange", e => {
    e.preventDefault();
    if (!pinch && start) zoom(start * e.scale, e);
  }, options);
}
document.addEventListener("keydown", e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest("input,textarea,select,[contenteditable]")) return;
  const view = $("dialog[open]") ? $("dialog[open] .path-map") : $("#tree-viewport");
  if (!view?.offsetWidth || !view.matches(":hover,:focus-within")) return;
  if (e.key === "f") view.fitDiagram();
  else if (["+", "=", "-", "0"].includes(e.key))
    view.step(e.key === "0" ? 0 : e.key === "-" ? -1 : 1);
  else return;
  e.preventDefault();
});

function drawKinship(map, steps, hypotheses, list) {
  const rows = new Map(), nodes = new Map(), edges = [];
  function add(id, level, order, index) {
    const node = { id, level, order, index };
    nodes.set(id, node);
    if (!rows.has(level)) rows.set(level, []);
    rows.get(level).push(node);
    return node;
  }
  let level = 0;
  steps.forEach((step, i) => {
    if (step.relation === "Parent") level--;
    if (step.relation === "Child") level++;
    add(step.id, level, i, i);
    if (i) edges.push(step);
  });
  for (const step of steps.slice(1)) {
    if (step.type !== "parent") continue;
    const parent = nodes.get(step.from), child = nodes.get(step.to);
    for (const other of parents.get(child.id)) {
      if (other.id === parent.id || (!hypotheses && other.status !== "supported")) continue;
      if (!nodes.has(other.id))
        add(other.id, parent.level, parent.order + (parent.order < child.order ? -0.5 : 0.5));
      const relative = nodes.get(other.id);
      if (relative.level === parent.level && relative.index === undefined)
        edges.push({ ...other, context: true });
    }
  }
  const canvas = document.createElement("div");
  canvas.className = "kinship";
  map.append(canvas);
  const generations = [...rows.keys()].sort((a, b) => a - b);
  const columns = Math.max(...generations.map(g => rows.get(g).length));
  const [minus, reset, plus, fit, flip] = map.previousElementSibling.children;
  let horizontal = false, factor = 1;
  function size() {
    canvas.style.width = horizontal ? "max-content" : Math.max(map.clientWidth, columns * 132) + "px";
  }
  size();
  map.scrollTo(0, 0);
  for (const g of generations) {
    const row = document.createElement("div");
    row.className = "kin-row";
    canvas.append(row);
    for (const n of rows.get(g).sort((a, b) => a.order - b.order)) {
      const p = P.get(n.id);
      const el = document.createElement(n.index == null ? "div" : "button");
      const endpoint = n.index === 0 || n.index === steps.length - 1;
      el.className = "kin-person " + (n.index == null ? "kin-context" : "path-stop");
      if (endpoint) el.classList.add("kin-end");
      const dates = p.private ? "Recent generation" : [yr(p.birth) || "?", yr(p.death) || "?"].join("–");
      el.innerHTML = `<strong>${esc(p.name)}</strong><span>${esc(dates)}</span>`;
      if (n.index != null) {
        el.onclick = () => {
          const item = list.children[n.index];
          item.scrollIntoView({ block: "center" });
          item.querySelector("button").focus({ preventScroll: true });
        };
      }
      n.el = el;
      row.append(el);
    }
  }
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true");
  canvas.prepend(svg);
  function connect() {
    svg.replaceChildren();
    const origin = canvas.getBoundingClientRect();
    svg.setAttribute("viewBox", `0 0 ${origin.width} ${origin.height}`);
    for (const n of nodes.values()) {
      const box = n.el.getBoundingClientRect();
      n.x = box.left - origin.left + box.width / 2;
      n.y = box.top - origin.top + box.height / 2;
      n.top = box.top - origin.top;
      n.bottom = box.bottom - origin.top;
      n.half = box.width / 2;
      if (horizontal) {
        [n.x, n.y] = [n.y, n.x];
        n.top = box.left - origin.left;
        n.bottom = box.right - origin.left;
        n.half = box.height / 2;
      }
    }
    for (const edge of edges) {
      let a = nodes.get(edge.from), b = nodes.get(edge.to);
      const line = document.createElementNS(svg.namespaceURI, "path");
      const spouse = edge.type === "spouse";
      if (spouse && a.x > b.x) [a, b] = [b, a];
      const mid = (a.bottom + b.top) / 2;
      const d = spouse
        ? `M${a.x+a.half},${a.y-2} H${b.x-b.half} M${a.x+a.half},${a.y+2} H${b.x-b.half}`
        : `M${a.x},${a.bottom} V${mid} H${b.x} V${b.top}`;
      if (horizontal) line.setAttribute("transform", "matrix(0 1 1 0 0 0)");
      line.setAttribute("d", d);
      line.setAttribute("class", (edge.context ? "context " : "") + edge.status);
      svg.append(line);
    }
  }
  function setZoom(value) {
    factor = value;
    canvas.style.zoom = factor;
    reset.textContent = Math.round(factor * 100) + "%";
    connect();
  }
  fit.onclick = () => {
    setZoom(1);
    const rect = canvas.getBoundingClientRect();
    setZoom(Math.min(1, map.clientWidth / rect.width, parseFloat(getComputedStyle(map).maxHeight) / rect.height));
  };
  zoomNavigation(map, canvas, () => factor, setZoom, fit.onclick);
  minus.onclick = () => map.step(-1);
  reset.onclick = () => map.step(0);
  plus.onclick = () => map.step(1);
  flip.textContent = "Horizontal";
  reset.textContent = "100%";
  flip.onclick = () => {
    horizontal = !horizontal;
    flip.textContent = horizontal ? "Vertical" : "Horizontal";
    canvas.classList.toggle("sideways", horizontal);
    size();
    fit.click();
  };
  const observer = new ResizeObserver(connect);
  observer.observe(canvas);
  connect();
  return () => observer.disconnect();
}

function showConnection() {
  const dialog = document.createElement("dialog");
  dialog.className = "connection";
  dialog.setAttribute("aria-labelledby", "connection-title");
  dialog.innerHTML = `
    <header><h2 id="connection-title">Find a connection</h2><button aria-label="Close connection">Close</button></header>
    <div class="pair">
      <div><label>From<input type="search" placeholder="Filter names" id="path-filter-from"></label><select aria-label="From person" id="path-from"></select></div>
      <button id="swap-path" aria-label="Swap people">⇄</button>
      <div><label>To<input type="search" placeholder="Filter names" id="path-filter-to"></label><select aria-label="To person" id="path-to"></select></div>
    </div>
    <label><input type="checkbox" id="path-hypotheses"> Include hypotheses</label>
    <p role="status"></p>
    <section class="path-overview" hidden>
      <div class="toggle kin-controls"><button aria-label="Zoom out">−</button><button aria-label="Reset zoom">100%</button><button aria-label="Zoom in">+</button><button>Fit</button><button>Horizontal</button></div>
      <div tabindex="0" class="path-map" aria-label="Connection diagram"></div>
      <small class="kin-key">Double lines join spouses · Dashed lines are provisional · Gray names show other parents</small>
      <h3>Relationship details</h3>
    </section><ol></ol>`;
  document.body.append(dialog);
  const [from, to] = dialog.querySelectorAll("select");
  const include = dialog.querySelector("#path-hypotheses");
  include.checked = state.hypotheses;
  const people = [...P.values()].sort((a, b) => a.name.localeCompare(b.name));
  const labels = people.map(p => p.name + " · " + (p.private ? p.branch : lifesp(p)));
  const counts = new Map();
  for (const label of labels) counts.set(label, (counts.get(label) || 0) + 1);
  const filters = [...dialog.querySelectorAll('input[type="search"]')];
  const records = people.map((p, i) => ({
    id: p.id,
    label: labels[i] + (counts.get(labels[i]) > 1 ? " · " + p.id : ""),
    text: slug([p.name, ...(p.aliases || []), ...(p.private ? [] : [p.birth, p.death])].join(" ")),
  }));
  function populate(select, query = "") {
    const terms = slug(query).split(" ").filter(Boolean);
    const matches = records.filter(record => terms.every(term => record.text.includes(term)));
    const count = matches.length;
    const message = count + (count === 1 ? " match" : " matches");
    select.parentElement.querySelector("output").textContent = message;
    const previous = select.value;
    select.replaceChildren(new Option(count ? "Choose a person" : "No matches", ""),
      ...matches.map(record => new Option(record.label, record.id)));
    select.disabled = !count;
    if (count === 1) select.selectedIndex = 1;
    else if (previous && matches.some(record => record.id === previous)) select.value = previous;
    // Show filtered choices immediately without opening a native picker while typing.
    select.size = terms.length && count > 1 ? Math.min(5, count + 1) : 1;
  }
  [from, to].forEach((select, i) => {
    const output = document.createElement("output");
    output.setAttribute("for", filters[i].id);
    select.before(output);
    populate(select);
    filters[i].oninput = () => {
      populate(select, filters[i].value);
      draw();
    };
    select.onchange = () => { select.size = 1; };
  });
  from.value = state.focus;
  if (state.selected && state.selected !== state.focus) to.value = state.selected;
  const status = dialog.querySelector("[role=status]"), list = dialog.querySelector("ol");
  const overview = dialog.querySelector(".path-overview");
  const diagram = dialog.querySelector(".path-map");
  let disconnect;
  function draw() {
    disconnect?.();
    overview.hidden = true;
    diagram.replaceChildren();
    list.replaceChildren();
    if (!from.value || !to.value) {
      status.textContent = "Choose two people to trace their shortest recorded connection.";
      return;
    }
    const path = connectionPath(from.value, to.value, include.checked);
    if (!path) {
      status.textContent = !include.checked && connectionPath(from.value, to.value, true)
        ? "Only a provisional path exists. Turn on Include hypotheses to see it."
        : "No connection is recorded between these people.";
      return;
    }
    const uncertain = path.filter(step => step.status !== "supported").length;
    status.textContent = path.length
      ? `Shortest path · ${path.length} ${path.length === 1 ? "link" : "links"} · ${uncertain ? uncertain + " provisional" : "All links supported"}`
      : "These selections are the same person.";
    overview.hidden = false;
    const steps = [{ id: from.value }, ...path];
    for (const step of steps) {
      const person = P.get(step.id);
      const item = document.createElement("li");
      item.style.setProperty("--branch", color(person.branch));
      const connector = step.relation ? `<div class="path-edge ${step.status}">
        ↓ ${step.relation} of the person above ${chip(step.status)}
        ${step.note ? `<small>${esc(step.note)}</small>` : ""}</div>` : "";
      item.innerHTML = connector + `<button><strong>${esc(person.name)}</strong>
        <small>${esc(person.private ? "Recent generation" : lifesp(person))} · ${esc(person.branch)}</small></button>`;
      item.querySelector("button").onclick = () => {
        dialog.close();
        showPerson(person.id, $("#connect"));
      };
      list.append(item);
    }
    disconnect = drawKinship(diagram, steps, include.checked, list);
  }
  dialog.onchange = (event) => { if (event.target.type !== "search") draw(); };
  $("#swap-path").onclick = () => {
    const reversed = [to.value, from.value];
    filters.forEach(input => { input.value = ""; });
    populate(from);
    populate(to);
    [from.value, to.value] = reversed;
    draw();
  };
  dialog.querySelector("header button").onclick = () => dialog.close();
  dialog.onclose = () => { disconnect?.(); dialog.remove(); };
  draw();
  dialog.showModal();
  filters[1].focus();
}

function treeNode(id, level, path = []) {
  const p = P.get(id),
    rels = (state.direction === "ancestors" ? parents : children)
      .get(id)
      .filter((l) => state.hypotheses || l.status === "supported");
  const valid = rels.filter((l) => !path.includes(l.id));
  let descendants = level < state.depth ? valid : [];
  let st = p.private ? "private" : p.status;
  return `<div class="pedigree"><div class="family-node"><button class="tree-card ${st} ${state.selected === id ? "active" : ""}" data-person="${esc(id)}" style="--branch:${color(p.branch)}" title="${esc(p.name)}: view record">${st === "conflict" ? '<span class="node-status" title="Conflicting evidence">!</span>' : st === "tentative" ? '<span class="node-status" title="Tentative">?</span>' : ""}<span class="person-name">${esc(p.name)}</span><span class="person-years">${esc(p.private ? "Recent generation" : lifesp(p))}</span>${p.place ? `<span class="person-place">${esc(p.place)}</span>` : ""}</button>${level >= state.depth && valid.length ? `<button class="more-node" data-focus="${esc(id)}" data-direction="${state.direction}" title="Continue from this person">+${valid.length} ›</button>` : ""}</div>${descendants.length ? `<div class="offspring">${descendants.map((l) => `<div class="link-branch ${l.status === "supported" ? "" : "tentative"}" title="${esc(l.note || evidence(l.status))}">${treeNode(l.id, level + 1, [...path, id])}</div>`).join("")}</div>` : ""}</div>`;
}
let treeOptionsOpen = false;
const treeFitObserver = new ResizeObserver(([{ target }]) => {
  if (state.fit && target.isConnected) fitTree(target);
});
function renderTree() {
  treeFitObserver.disconnect();
  const p = P.get(state.focus);
  const historical = data.people.filter((x) => !x.private).length;
  const actions = `<div class="tree-actions">
    <button id="connect">Find connection</button>
    ${localMode ? '<button class="primary" id="export-tree">Download PNG</button>' : '<button class="primary" id="copy-tree" aria-expanded="false">Share<span aria-hidden="true"> ▾</span></button>'}
  </div>`;
  main.innerHTML =
    header(
      "Family tree",
      "Choose a branch or any individual to trace connections. Select a name to inspect its evidence.",
      `<div class="tree-tools">${actions}<div class="statline"><span><strong>${historical}</strong> historical people</span><span><strong>${data.sources.length}</strong> sources</span></div></div>`,
    ) +
    `<div class="toolbar tree-toolbar">
      <label class="tree-start">
        <span>Starting point</span>
        <select id="branch-select" aria-label="Select family line">
          <option value="${esc(p.id)}">${esc(p.name)}</option>
          ${data.branches
            .filter((b) => b.root !== p.id)
            .map((b) => `<option value="${esc(b.root)}">${esc(b.label)}</option>`)
            .join("")}
        </select>
      </label>
      <div class="toggle tree-direction" role="group" aria-label="Tree direction">
        <button data-dir="ancestors" aria-pressed="${state.direction === "ancestors"}" class="${state.direction === "ancestors" ? "selected" : ""}">Ancestors</button>
        <button data-dir="descendants" aria-pressed="${state.direction === "descendants"}" class="${state.direction === "descendants" ? "selected" : ""}">Descendants</button>
      </div>
      <button id="tree-options-toggle" type="button" aria-controls="tree-options" aria-expanded="${treeOptionsOpen}">
        Tree options
      </button>
      <div class="tree-options" id="tree-options">
        <label>
          Generations
          <select id="depth">
            <option value="all" ${state.depth === Infinity ? "selected" : ""}>Unlimited</option>
            ${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `<option ${n === state.depth ? "selected" : ""}>${n}</option>`).join("")}
          </select>
        </label>
        <label><input type="checkbox" id="hypotheses" ${state.hypotheses ? "checked" : ""}> Include hypotheses</label>
        <label>Layout<select id="layout"><option value="horizontal">Horizontal</option><option value="vertical" ${state.vertical ? "selected" : ""}>Vertical</option></select></label>
        <div class="toggle zoom-group" role="group" aria-label="Tree zoom">
          <button class="zoom-btn" data-zoom="-1" aria-label="Zoom out">−</button>
          <button class="zoom-btn" data-zoom="0" aria-label="Reset zoom">100%</button>
          <button class="zoom-btn" data-zoom="1" aria-label="Zoom in">+</button>
          <button class="zoom-btn" data-fit aria-label="Fit entire tree">Fit</button>
        </div>
      </div>
    </div><div class="tree-legend"><span><i class="line-sample"></i>Supported relationship</span><span><i class="line-sample dashed"></i>Tentative relationship</span><span><strong style="color:var(--rust)">!</strong> Conflicting record</span><span><strong style="color:var(--rust)">?</strong> Working lead</span></div><div class="tree-viewport" id="tree-viewport" tabindex="0" aria-label="Family tree, scroll to explore"><div class="tree-inner ${state.vertical ? "vertical" : ""}"><div class="tree-scale">${treeNode(p.id, 0)}</div></div></div><div class="tree-footer"><span id="tree-count"></span><span>Drag to pan · Pinch or Ctrl/⌘ + wheel · + / − zoom · 0 reset · F fit. <button id="center-tree">Find starting person</button></span></div>`;
  const v = $("#tree-viewport"),
    scale = $(".tree-scale");
  $("#connect").onclick = showConnection;
  const optionsToggle = $("#tree-options-toggle");
  optionsToggle.onclick = () => {
    treeOptionsOpen = !treeOptionsOpen;
    optionsToggle.setAttribute("aria-expanded", String(treeOptionsOpen));
  };
  $("#tree-count").textContent =
    `${$$(".tree-card").length} visible positions · ${state.direction === "ancestors" ? "earlier" : "later"} generations extend ${state.vertical ? "down" : "right"}`;
  function positionTree() {
    if (state.fit) fitTree(v);
    else {
      applyZoom();
      if (state.pan) {
        const [x, y] = state.pan.split("-").map(Number);
        v.scrollLeft = ((v.scrollWidth - v.clientWidth) * x) / 1000;
        v.scrollTop = ((v.scrollHeight - v.clientHeight) * y) / 1000;
      } else centerTree();
    }
    lastX = v.scrollLeft;
    lastY = v.scrollTop;
  }
  // Relative offsets work across different screen sizes. Ignore initial layout
  // and debounce continuous drags to avoid flooding the browser history API.
  let lastX, lastY, pending;
  positionTree();
  // The desktop inspector changes the available width without a window resize.
  treeFitObserver.observe(v, { box: "border-box" });
  function savePan() {
    clearTimeout(pending);
    if (
      !v.isConnected ||
      state.fit ||
      !inspector.hidden ||
      localMode ||
      (v.scrollLeft === lastX && v.scrollTop === lastY)
    )
      return;
    lastX = v.scrollLeft;
    lastY = v.scrollTop;
    const fraction = (value, range) =>
      Math.round(1000 * Math.max(0, Math.min(1, value / (range || 1))));
    state.pan =
      fraction(lastX, v.scrollWidth - v.clientWidth) +
      "-" +
      fraction(lastY, v.scrollHeight - v.clientHeight);
    rememberControls();
  }
  v.onscroll = () => {
    clearTimeout(pending);
    pending = setTimeout(savePan, 150);
  };
  $("[data-fit]").onclick = () => {
    state.fit = true;
    state.pan = "";
    positionTree();
    rememberControls();
  };
  $("#layout").onchange = e => {
    state.vertical = e.target.value === "vertical";
    state.pan = "";
    rememberControls();
    renderTree();
    $("#layout").focus({ preventScroll: true });
  };
  zoomNavigation(v, scale, () => state.zoom, value => {
    state.fit = false;
    state.zoom = value;
    applyZoom();
    lastX = NaN;
    v.onscroll();
  }, $("[data-fit]").onclick);
  for (const button of $$("[data-zoom]")) {
    button.onclick = () => {
      v.step(Number(button.dataset.zoom));
      savePan();
    };
  }
  if (localMode) $("#export-tree").onclick = () => downloadTree(p, scale);
  else $("#copy-tree").onclick = (event) => {
    savePan();
    toggleShare(event.currentTarget, route(), p, scale);
  };
  $("#branch-select").onchange = (e) => focus(e.target.value);
  $("#depth").onchange = (e) => {
    state.depth = e.target.value === "all" ? Infinity : +e.target.value;
    state.pan = "";
    rememberControls();
    renderTree();
    $("#depth").focus({ preventScroll: true });
  };
  $("#hypotheses").onchange = (e) => {
    state.hypotheses = e.target.checked;
    state.pan = "";
    rememberControls();
    renderTree();
    $("#hypotheses").focus({ preventScroll: true });
  };
  $("#center-tree").onclick = () => {
    state.pan = "";
    positionTree();
    rememberControls();
  };
  let drag = null,
    suppress = false;
  v.addEventListener("pointerdown", (e) => {
    suppress = false;
    if (e.button !== 0 || e.pointerType === "touch") return;
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      l: v.scrollLeft,
      t: v.scrollTop,
    };
  });
  v.addEventListener("pointermove", (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    if (!e.buttons) {
      drag = null;
      return;
    }
    const dx = drag.x - e.clientX,
      dy = drag.y - e.clientY;
    if (!suppress && Math.hypot(dx, dy) < 5) return;
    if (!suppress) v.setPointerCapture(e.pointerId);
    suppress = true;
    v.classList.add("dragging");
    v.scrollLeft = drag.l + dx;
    v.scrollTop = drag.t + dy;
  });
  for (const k of ["pointerup", "pointercancel", "lostpointercapture"])
    v.addEventListener(k, () => {
      drag = null;
      v.classList.remove("dragging");
    });
  v.addEventListener(
    "click",
    (e) => {
      if (suppress && e.detail) {
        e.preventDefault();
        e.stopPropagation();
      }
      suppress = false;
    },
    true,
  );
}
function centerTree() {
  const v = $("#tree-viewport"),
    r = $(".tree-card");
  if (!v || !r) return;
  const vr = v.getBoundingClientRect(),
    rr = r.getBoundingClientRect();
  if (state.vertical) {
    v.scrollTop = 0;
    v.scrollLeft += rr.left - vr.left - (v.clientWidth - rr.width) / 2;
    return;
  }
  v.scrollLeft = 0;
  v.scrollTop = Math.max(
    0,
    v.scrollTop + rr.top - vr.top - (v.clientHeight - rr.height) / 2,
  );
}
function fitTree(v) {
  const s = v.querySelector(".tree-scale"),
    pad = getComputedStyle(s.parentElement);
  const width =
    v.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight) - 2;
  const height =
    v.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom) - 2;
  if (width <= 0 || height <= 0) return;
  s.style.zoom = 1;
  const box = s.getBoundingClientRect();
  state.zoom = Math.min(1, width / box.width, height / box.height);
  applyZoom();
  // Remeasure after text wraps and borders round at the new zoom.
  for (
    let i = 0;
    i < 6 && (v.scrollWidth > v.clientWidth || v.scrollHeight > v.clientHeight);
    i++
  ) {
    state.zoom *=
      0.97 *
      Math.min(v.clientWidth / v.scrollWidth, v.clientHeight / v.scrollHeight);
    applyZoom();
  }
  v.scrollTo(0, 0);
}
function applyZoom() {
  const s = $(".tree-scale");
  if (!s) return;
  s.style.zoom = state.zoom;
  const b = $('[data-zoom="0"]');
  if (b) b.textContent = Math.round(state.zoom * 100) + "%";
}
function filterBar(extra = "") {
  return `<div class="filter-row"><input type="search" id="filter-query" value="${esc(state.query)}" placeholder="Search names, spellings, places, notes…" aria-label="Filter people"><select id="filter-branch" aria-label="Family line">${options(branches(), state.branch, "All family lines")}</select><select id="filter-evidence" aria-label="Evidence status"><option value="">All evidence</option>${["supported", "tentative", "conflict", "private"].map((s) => `<option value="${s}" ${s === state.evidence ? "selected" : ""}>${evidence(s)}</option>`).join("")}</select>${extra}<button data-clear id="clear-filters">Clear filters</button></div>`;
}
function bindFilters(update) {
  for (const [id, key] of [
    ["filter-query", "query"],
    ["filter-branch", "branch"],
    ["filter-evidence", "evidence"],
    ["filter-from", "from"],
    ["filter-to", "to"],
    ["sort-people", "sort"],
    ["filter-scope", "scope"],
  ]) {
    const el = $("#" + id);
    if (el)
      el.addEventListener(
        el.type === "search" || el.type === "number" ? "input" : "change",
        () => {
          state[key] = el.value;
          update();
        },
      );
  }
}
const evidenceNote =
  '<p class="summary evidence-note">Supported records have affirmative evidence. Tentative records are working hypotheses, and conflicts indicate competing evidence.</p>';

function renderPeople() {
  main.innerHTML =
    header(
      "People",
      "A searchable catalogue of everyone in the historical record.",
    ) +
    filterBar(
      `<label class="sr-only" for="filter-from">From year</label><input type="number" id="filter-from" placeholder="From" min="1000" max="2100" value="${esc(state.from)}"><label class="sr-only" for="filter-to">To year</label><input type="number" id="filter-to" placeholder="To" min="1000" max="2100" value="${esc(state.to)}"><select id="filter-scope" aria-label="Search scope"><option value="smart" ${state.scope === "smart" ? "selected" : ""}>Smart search</option><option value="names" ${state.scope === "names" ? "selected" : ""}>Names only</option><option value="all" ${state.scope === "all" ? "selected" : ""}>All fields</option></select><select id="sort-people" aria-label="Sort results"><option value="relevance" ${state.sort === "relevance" ? "selected" : ""}>Best match</option><option value="name" ${state.sort === "name" ? "selected" : ""}>Name A–Z</option><option value="oldest" ${state.sort === "oldest" ? "selected" : ""}>Oldest first</option><option value="newest" ${state.sort === "newest" ? "selected" : ""}>Newest first</option></select>`,
    ) +
    evidenceNote +
    `<div id="person-results"></div>`;
  bindFilters(updatePeople);
  updatePeople();
}
function updatePeople() {
  updateClear();
  const privateCount = data.people.filter((p) => p.private).length,
    historical = data.people.length - privateCount;

  const result = limitSearch(
    data.people.filter(personFilter),
    state.query,
    state.scope,
  ).sort((a, b) =>
    state.sort === "relevance"
      ? searchScore(b, state.query) - searchScore(a, state.query) ||
        a.name.localeCompare(b.name)
      : state.sort === "name"
        ? a.name.localeCompare(b.name)
        : state.sort === "oldest"
          ? (yr(a.birth) ?? 9999) - (yr(b.birth) ?? 9999) ||
            a.name.localeCompare(b.name)
          : (yr(b.birth) ?? 0) - (yr(a.birth) ?? 0) ||
            a.name.localeCompare(b.name),
  );
  const summary =
    state.evidence === "private"
      ? `${result.length} of ${privateCount} private connectors`
      : `${result.length} of ${historical} historical people · ${privateCount} private connectors omitted`;
  $("#person-results").innerHTML =
    `<p class="summary">${summary}</p>` +
    (result.length
      ? `<div class="table-scroll">
          <table class="people-table" role="table" aria-label="People results">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">Person</th>
                <th role="columnheader" scope="col">Birth / death</th>
                <th role="columnheader" scope="col">Place</th>
                <th role="columnheader" scope="col">Evidence</th>
              </tr>
            </thead>
            <tbody role="rowgroup">${result.map(renderPersonRow).join("")}</tbody>
          </table>
        </div>`
      : '<div class="empty">No matching people. Try a different spelling or clear the filters.</div>');
}

function renderPersonRow(p) {
  const id = esc(p.id);
  return `<tr role="row" data-person="${id}">
    <td role="cell" class="person-identity">
      <button data-person="${id}" class="table-name">${esc(p.name)}</button>
      <div class="table-branch">
        <span class="branch-dot" style="--branch:${color(p.branch)}"></span>${esc(p.branch)}
      </div>
    </td>
    <td role="cell" class="person-field">
      <span class="person-field-label" aria-hidden="true">Birth / death</span>
      <span>${esc(p.private ? "Private" : lifesp(p))}</span>
    </td>
    <td role="cell" class="person-field">
      <span class="person-field-label" aria-hidden="true">Place</span>
      <span>${esc(p.place || "—")}</span>
    </td>
    <td role="cell" class="person-field">
      <span class="person-field-label" aria-hidden="true">Evidence</span>
      <span>${chip(p.private ? "private" : p.status)}</span>
    </td>
  </tr>`;
}
function eventList() {
  let events = data.events.map((e, i) => ({ ...e, key: "e" + i }));
  if (state.kind === "All" || state.kind === "Life events") {
    const life = [];
    for (const p of data.people) {
      if (p.private) continue;
      for (const [field, label] of [
        ["birth", "Born"],
        ["death", "Died"],
      ]) {
        const y = yr(p[field]);
        if (y && p[field] && !/ or |before|after|\?|–/.test(p[field]))
          life.push({
            year: y,
            date: p[field],
            title: `${p.name} — ${label.toLowerCase()}`,
            people: [p.id],
            place: field === "birth" ? p.place : "",
            sources: p.sources,
            note:
              p.status === "conflict"
                ? "Dates contain competing claims; see individual record."
                : "",
            kind: label,
            key: "p" + p.id + field,
          });
      }
    }
    events = state.kind === "Life events" ? life : [...events, ...life];
  }
  return events
    .filter((e) => {
      if (
        !["Milestone", "All", "Life events"].includes(state.kind) &&
        e.kind !== state.kind
      )
        return false;
      if (
        state.branch &&
        !e.people.some((id) => P.get(id)?.branch === state.branch)
      )
        return false;
      if (
        state.evidence &&
        !e.people.some(
          (id) =>
            (P.get(id)?.private ? "private" : P.get(id)?.status) ===
            state.evidence,
        )
      )
        return false;
      return (
        !state.query ||
        slug(
          [
            e.title,
            e.place,
            e.note,
            e.date,
            dt(e.date),
            e.kind,
            ...e.people.map((id) => searchText(P.get(id))),
          ].join(" "),
        ).includes(slug(state.query))
      );
    })
    .sort((a, b) => a.year - b.year);
}
let currentEvents = new Map();
function renderTimeline(eventKey) {
  main.innerHTML =
    header(
      "Timeline",
      "Travel across centuries of family history, from early migrations and Quaker records to more recent generations.",
    ) +
    filterBar() +
    `<div class="toolbar timeline-controls"><label>Show <select id="timeline-kind">${["Milestone", "All", "Life events", "Migration", "Marriage", "Faith", "Record"].map((x) => `<option value="${x}" ${x === state.kind ? "selected" : ""}>${x === "Milestone" ? "Historical milestones" : x}</option>`).join("")}</select></label><label>Scale <select id="timeline-span">${[10, 25, 50, 100].map((x) => `<option value="${x}" ${x === state.span ? "selected" : ""}>${x} years</option>`).join("")}</select></label><span class="spacer"></span><button data-time-scroll="-1">← Earlier</button><button data-time-scroll="1">Later →</button></div><div id="timeline-results"></div>`;
  $("#timeline-kind").onchange = (e) => {
    state.kind = e.target.value;
    updateTimeline();
  };
  $("#timeline-span").onchange = (e) => {
    state.span = +e.target.value;
    updateTimeline();
  };
  bindFilters(updateTimeline);
  updateTimeline(eventKey);
}
// Keep controls on the current history entry without adding a Back step
// for each edit or replacing the URL of an open inspector.
function rememberControls() {
  if (localMode || restoring || !inspector.hidden) return;
  const saved = history.state?.atlas;
  if (!saved || Object.keys(state).some((key) => saved[key] !== state[key]))
    setHash(route(), true);
}
function updateClear() {
  rememberControls();
  const b = $("[data-clear]");
  if (b)
    b.hidden = !(
      state.query ||
      state.branch ||
      state.evidence ||
      state.from ||
      state.to ||
      (state.view === "people" &&
        (state.scope !== "smart" || state.sort !== "relevance")) ||
      (state.view === "timeline" &&
        (state.kind !== "Milestone" || state.span !== 25)) ||
      (state.view === "research" && state.issueStatus !== "all") ||
      (state.view === "sources" && state.sourceKind)
    );
}
function updateTimeline(eventKey) {
  updateClear();
  const events = eventList();
  currentEvents = new Map(events.map((e) => [e.key, e]));
  if (!events.length) {
    $("#timeline-results").innerHTML =
      "<div class='empty'>No events match the selected filters.</div>";
    return;
  }
  const first = Math.floor(events[0].year / state.span) * state.span,
    last = Math.floor(events.at(-1).year / state.span) * state.span;
  const eras = [];
  for (let y = first; y <= last; y += state.span) {
    const sub = events.filter((e) => e.year >= y && e.year < y + state.span);
    eras.push(
      `<section class="era" data-year="${y}"><div class="era-heading">${y}–${y + state.span - 1}<small>${sub.length} ${sub.length === 1 ? "event" : "events"}</small></div>${sub.length ? sub.map((e) => `<button class="timeline-event" data-event="${esc(e.key)}" style="--branch:${color(P.get(e.people[0])?.branch)}"><span class="event-kind">${esc(e.kind)}</span><span class="event-date">${esc(dt(e.date))}</span><h3>${esc(e.title)}</h3><p>${esc(e.place || P.get(e.people[0])?.branch || "")}</p></button>`).join("") : "<div class='era-empty'>No recorded events</div>"}</section>`,
    );
  }
  $("#timeline-results").innerHTML =
    `<div class="timeline-position"><output id="time-label">${first}</output><input id="time-slider" type="range" min="${first}" max="${last}" step="${state.span}" value="${first}" aria-label="Jump to year"><button id="time-oldest">Start</button><button id="time-latest">End</button></div><div class="timeline-scroll" id="timeline-scroll" tabindex="0" aria-label="Horizontal family timeline"><div class="timeline-track">${eras.join("")}<div id="timeline-tail" aria-hidden="true"></div></div></div><p class="summary">${events.length} events · scroll horizontally, use the year slider, or browse earlier and later. Select any event to read its sources.</p>`;
  const scroll = $("#timeline-scroll"),
    slider = $("#time-slider"),
    width = () => $(".era")?.offsetWidth || 292;
  const tail = $("#timeline-tail");
  const sizeTail = () => {
    if (tail)
      tail.style.flex =
        "0 0 " + Math.max(0, scroll.clientWidth - width()) + "px";
  };
  sizeTail();
  const observer = new ResizeObserver(() => {
    if (!scroll.isConnected) {
      observer.disconnect();
      return;
    }
    sizeTail();
  });
  observer.observe(scroll);
  const label = $("#time-label");
  const selectYear = (year) => {
    state.timelineYear = year;
    slider.value = year;
    label.textContent = year;
  };
  const jump = (year) => {
    const era = Math.floor(year / state.span) * state.span;
    selectYear(Math.max(first, Math.min(last, era)));
    scroll.scrollLeft = ((state.timelineYear - first) / state.span) * width();
  };
  slider.oninput = () => jump(slider.value);
  $("#time-oldest").onclick = () => jump(first);
  $("#time-latest").onclick = () => jump(last);
  scroll.addEventListener(
    "scroll",
    () => {
      if (!scroll.isConnected) return;
      const index = Math.max(
        0,
        Math.min(eras.length - 1, Math.round(scroll.scrollLeft / width())),
      );
      selectYear(first + index * state.span);
    },
    { passive: true },
  );
  scroll.addEventListener(
    "wheel",
    (e) => {
      if (Math.abs(e.deltaX) < Math.abs(e.deltaY) && e.shiftKey) {
        e.preventDefault();
        scroll.scrollLeft += e.deltaY;
      }
    },
    { passive: false },
  );
  jump(state.timelineYear ?? currentEvents.get(eventKey)?.year ?? first);
}
function showEvent(key, trigger) {
  const e = currentEvents.get(key);
  if (!e) return;
  state.selected = null;
  openPanel("#timeline/" + encodeURIComponent(key), trigger);
  inspector.innerHTML = `<div class="inspector-top"><span class="eyebrow">Timeline event</span><button data-close aria-label="Close details">×</button></div><div class="detail-years">${esc(dt(e.date))}</div><h2>${esc(e.title)}</h2><div class="event-details"><p class="detail-place">${esc(e.place)}</p><p>${esc(e.note || "")}</p></div><div class="section-label">People</div>${e.people.map((id) => `<button class="relation" data-person="${esc(id)}">${esc(P.get(id).name)} <span class="arrow">›</span></button>`).join("")}<div class="section-label">Sources</div>${sourcesHtml(e.sources)}`;
  focusPanel();
}
function renderResearch() {
  main.innerHTML =
    header(
      "Research ledger",
      "Keep unresolved questions, conflicting claims, and documented corrections separate from established relationships.",
    ) +
    `<div class="filter-row"><input id="research-query" type="search" placeholder="Search research questions…" value="${esc(state.query)}" aria-label="Search research"><select id="filter-branch" aria-label="Filter family line">${options(branches(), state.branch, "All family lines")}</select><select id="issue-status" aria-label="Research status">${["all", "open", "conflict", "resolved"].map((x) => `<option value="${x}" ${x === state.issueStatus ? "selected" : ""}>${x === "all" ? "All questions" : evidence(x)}</option>`).join("")}</select><button data-clear id="clear-filters">Clear filters</button></div><div id="research-results"></div>`;
  $("#research-query").oninput = (e) => {
    state.query = e.target.value;
    updateResearch();
  };
  $("#issue-status").onchange = (e) => {
    state.issueStatus = e.target.value;
    updateResearch();
  };
  $("#filter-branch").onchange = (e) => {
    state.branch = e.target.value;
    updateResearch();
  };
  updateResearch();
}
function updateResearch() {
  updateClear();
  const q = data.issues.filter(
    (i) =>
      (state.issueStatus === "all" || i.status === state.issueStatus) &&
      (!state.branch ||
        i.people.some((id) => P.get(id).branch === state.branch)) &&
      (!state.query ||
        slug(
          [
            i.title,
            i.detail,
            i.next,
            ...i.people.map((id) => P.get(id).name),
          ].join(" "),
        ).includes(slug(state.query))),
  );
  $("#research-results").innerHTML =
    `<div class="statline" style="margin-bottom:14px"><span><strong>${data.issues.filter((i) => i.status === "open").length}</strong> open</span><span><strong>${data.issues.filter((i) => i.status === "conflict").length}</strong> conflicts</span><span><strong>${data.issues.filter((i) => i.status === "resolved").length}</strong> resolved</span></div>${q.length ? `<div class="research-list">${q.map((i) => `<article class="research-item"><div class="research-heading"><h3>${esc(i.title)}</h3>${chip(i.status)}</div><p>${esc(i.detail)}</p><p class="next"><strong>Next step:</strong> ${esc(i.next)}</p><div class="tags">${i.people.map((id) => `<button data-person="${esc(id)}">${esc(P.get(id).name)}</button>`).join("")}</div><details style="margin-top:10px"><summary style="cursor:pointer;color:var(--muted);font-size:12px">Source notes (${i.sources.length})</summary>${sourcesHtml(i.sources)}</details></article>`).join("")}</div>` : "<div class='empty'>No research questions match.</div>"}`;
}
function renderSources() {
  const kinds = [...new Set(data.sources.map((s) => s.kind))].sort();
  main.innerHTML =
    header(
      "Sources",
      "Original records, historical publications, indexes and compiled trees.",
    ) +
    (data.sourceModified
      ? `<div class="summary">Source document revision included: ${esc(new Date(data.sourceModified).toLocaleString())}</div>`
      : "") +
    `<div class="filter-row"><input type="search" id="source-query" placeholder="Search source titles and descriptions…" value="${esc(state.query)}" aria-label="Search sources"><select id="source-kind" aria-label="Source type">${options(kinds, state.sourceKind, "All source types")}</select><button data-clear id="clear-filters">Clear filters</button></div>` +
    evidenceNote +
    `<div id="source-results"></div>`;
  $("#source-query").oninput = (e) => {
    state.query = e.target.value;
    updateSources();
  };
  $("#source-kind").onchange = (e) => {
    state.sourceKind = e.target.value;
    updateSources();
  };
  updateSources();
}
function updateSources() {
  updateClear();
  const list = data.sources.filter(
    (s) =>
      (!state.sourceKind || s.kind === state.sourceKind) &&
      (!state.query ||
        slug([s.title, s.kind, s.detail].join(" ")).includes(
          slug(state.query),
        )),
  );
  $("#source-results").innerHTML =
    `<p class="summary">${list.length} sources</p>${
      list.length
        ? `<div class="sources-list">${list
            .map((s) => {
              const references = sourceUsage.get(s.id);
              const people = [...references.people]
                .map((id) => P.get(id))
                .sort((a, b) => a.name.localeCompare(b.name));
              return `<article class="source-item"><div class="source-meta"><span class="source-type">${esc(s.kind)}</span><span class="source-type">${usage(references.counts)}</span></div><h3>${safeUrl(s.url) ? `<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.title)} ↗</a>` : esc(s.title)}</h3><p>${esc(s.detail || "")}</p>${people.length ? `<details style="margin-top:10px"><summary class="source-people">People connected to this source (${people.length})</summary><div class="tags">${people.map((p) => `<button data-person="${esc(p.id)}">${esc(p.name)}</button>`).join("")}</div></details>` : ""}</article>`;
            })
            .join("")}</div>`
        : "<div class='empty'>No sources match.</div>"
    }`;
}
async function downloadTree(person, scale) {
  if (document.body.hasAttribute("data-exporting")) return;
  document.body.setAttribute("data-exporting", "");
  try {
    if (!scale) {
      // Export an individual without navigating away from their record.
      scale = document.createElement("div");
      scale.innerHTML = treeNode(person.id, 0);
    }
    const name = localMode ? "local" : slug(person.name).replaceAll(" ", "-").slice(0, 72) || "family";
    const depth = state.depth === Infinity ? "all" : state.depth;
    await saveTreePng(scale, name + "-" + state.direction + "-" + depth + ".png");
  } catch {
    notice("Could not create this PNG. Try fewer generations.");
  } finally {
    document.body.removeAttribute("data-exporting");
  }
}

function closeShare(restore = false) {
  const menu = $(".share-options");
  if (!menu) return;
  const trigger = menu.previousElementSibling;
  menu.remove();
  trigger.setAttribute("aria-expanded", "false");
  if (restore) trigger.focus({ preventScroll: true });
}

function toggleShare(trigger, hash, person, scale) {
  const expanded = trigger.getAttribute("aria-expanded") === "true";
  closeShare();
  if (expanded || localMode) return;
  const menu = document.createElement("div");
  menu.className = "share-options";
  menu.role = "group";
  menu.setAttribute("aria-label", "Share options");
  menu.innerHTML = '<button>Copy link</button><button>Download PNG</button>';
  trigger.after(menu);
  trigger.setAttribute("aria-expanded", "true");
  positionShare();
  const [copy, png] = menu.querySelectorAll("button");
  copy.onclick = async () => {
    closeShare(true);
    const url = new URL(hash, location.href).href;
    try {
      await navigator.clipboard.writeText(url);
      notice(scale ? "Tree link copied" : "Link copied");
    } catch {
      window.prompt("Copy this link", url);
    }
  };
  png.onclick = () => {
    closeShare(true);
    downloadTree(person, scale);
  };
  menu.onkeydown = event => {
    if (["ArrowUp", "ArrowDown"].includes(event.key)) {
      event.preventDefault();
      (event.target === copy ? png : copy).focus();
    }
  };
  copy.focus({ preventScroll: true });
}

document.addEventListener("pointerdown", event => {
  if (!event.target.closest(".share-options, #copy-tree, [data-copy]")) closeShare();
});
document.addEventListener("focusin", event => {
  if (!event.target.closest(".share-options, #copy-tree, [data-copy]")) closeShare();
});
function positionShare() {
  const menu = $(".share-options");
  if (!menu) return;
  const trigger = menu.previousElementSibling;
  const rect = trigger.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, rect.right - menu.offsetWidth)) + "px";
  menu.style.top = (rect.bottom + menu.offsetHeight + 8 < innerHeight
    ? rect.bottom + 5 : Math.max(4, rect.top - menu.offsetHeight - 5)) + "px";
}
window.addEventListener("resize", positionShare);
document.addEventListener("scroll", positionShare, true);

function notice(message) {
  const n = $("#notice");
  n.textContent = message;
  n.hidden = false;
  clearTimeout(notice.timeout);
  notice.timeout = setTimeout(() => (n.hidden = true), 4500);
}
document.addEventListener("click", (e) => {
  const target = e.target.closest("button,[data-person]");
  if (!target) {
    if (!e.target.closest(".top-search")) $("#suggestions").hidden = true;
    return;
  }
  const d = target.dataset;
  if (d.view) {
    switchView(d.view);
    return;
  }
  if (d.root) {
    focus(d.root);
    return;
  }
  if ("close" in d) {
    dismiss();
    return;
  }
  if ("copy" in d) {
    toggleShare(target, "#person/" + encodeURIComponent(state.selected), P.get(state.selected));
    return;
  }
  if (d.focus) {
    const fromPanel = inspector.contains(target);
    focus(d.focus, d.direction);
    if (fromPanel) main.focus({ preventScroll: true });
    return;
  }
  if (d.dir) {
    state.pan = "";
    state.direction = d.dir;
    closeInspector();
    render();
    return;
  }
  if (d.timeScroll) {
    const slider = $("#time-slider");
    if (slider) {
      slider.stepUp(Number(d.timeScroll));
      slider.dispatchEvent(new Event("input"));
    }
    return;
  }
  if (d.event) {
    showEvent(d.event, target);
    return;
  }
  if (d.person) {
    showPerson(
      d.person,
      target.matches("button") ? target : target.querySelector("button"),
    );
    $("#suggestions").hidden = true;
    return;
  }
  if ("clear" in d) {
    state.query =
      state.branch =
      state.evidence =
      state.from =
      state.to =
      state.sourceKind =
        "";
    state.issueStatus = "all";
    state.scope = "smart";
    state.sort = "relevance";
    state.kind = "Milestone";
    state.span = 25;
    if (state.view === "timeline") state.timelineYear = null;
    render();
    return;
  }
  if ("searchAll" in d || "searchContext" in d) {
    state.view = "people";
    state.query = $("#global-search").value;
    state.scope = "searchContext" in d ? "all" : "smart";
    state.sort = "relevance";
    state.branch = state.evidence = state.from = state.to = "";
    $("#suggestions").hidden = true;
    closeInspector();
    render();
    return;
  }
});
$("#global-search").addEventListener("input", (e) => {
  const q = e.target.value.trim(),
    box = $("#suggestions");
  if (!q || !data) {
    box.hidden = true;
    return;
  }
  const all = limitSearch(
    data.people.filter((p) => !p.private),
    q,
    "all",
  );
  const list = limitSearch(
    data.people.filter((p) => !p.private),
    q,
    "smart",
  ).sort(
    (a, b) =>
      searchScore(b, q) - searchScore(a, q) || a.name.localeCompare(b.name),
  );
  box.innerHTML =
    list
      .slice(0, 8)
      .map(
        (p) =>
          `<button class="suggestion" data-person="${esc(p.id)}"><b>${esc(p.name)}</b><span>${esc(p.branch)} · ${esc(p.place || lifesp(p))}</span></button>`,
      )
      .join("") +
    `<button class="suggestion" data-search-all><b>View all ${list.length} matches →</b></button>` +
    (all.length > list.length
      ? `<button class="suggestion context-search" data-search-context><span>Search notes and sources too · ${all.length} matches</span></button>`
      : "");
  box.hidden = false;
});
$("#global-search").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    state.view = "people";
    state.query = e.target.value;
    state.scope = "smart";
    state.sort = "relevance";
    state.branch = state.evidence = state.from = state.to = "";
    $("#suggestions").hidden = true;
    closeInspector();
    render();
  }
  if (e.key === "Escape") $("#suggestions").hidden = true;
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $(".share-options")) {
    closeShare(true);
    return;
  }
  if ($("dialog.connection[open]")) return;
  if (e.key === "Tab" && inspector.hasAttribute("aria-modal")) {
    const stops = Array.from(
      inspector.querySelectorAll("button, a[href], summary"),
    ).filter((element) => {
      const closed = element.closest("details:not([open])");
      return !element.disabled && (!closed || element === closed.firstElementChild);
    });
    const start = e.shiftKey ? stops.at(-1) : stops[0];
    const end = e.shiftKey ? stops[0] : stops.at(-1);
    if (document.activeElement === end) {
      e.preventDefault();
      start.focus();
    }
  }
  if (
    e.key === "/" &&
    !inspector.hasAttribute("aria-modal") &&
    !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)
  ) {
    e.preventDefault();
    $("#global-search").focus();
  }
  if (e.key === "Escape") {
    if (!inspector.hidden) dismiss();
    else if (!$("#suggestions").hidden) $("#suggestions").hidden = true;
  }
});
$("#import-button").onclick = () => $("#import-file").click();
$("#import-file").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    validate(d);
    init(d, f.name);
    notice("Local data opened. Nothing was uploaded.");
  } catch (err) {
    notice("Cannot open data: " + err.message);
  } finally {
    e.target.value = "";
  }
};
$("#reset-data").onclick = () => {
  init(publicData, false);
  if (inspector.hidden) $("#import-button").focus();
  notice("Public atlas restored.");
};
fetch("tree.json", { cache: "no-cache" })
  .then((r) => {
    if (!r.ok) throw Error("Data request failed");
    return r.json();
  })
  .then((d) => {
    if (localMode) validate(d);
    else init(d);
    publicData = d;
    $("#reset-data").disabled = false;
  })
  .catch((err) => {
    if (localMode) {
      notice("The public atlas could not be loaded. Your local file is still open.");
      return;
    }
    main.innerHTML = `<div class="empty"><h2>Could not open the atlas</h2><p>${esc(err.message)}</p><p>Try refreshing, or open a compatible data file.</p></div>`;
  });
