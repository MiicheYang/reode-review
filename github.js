// The review board outside Claude: the same page, its data read from data/*.json (a copy the
// coordinator refreshes at each sync) and its decisions sent as one GitHub issue per batch.
// It stands in for the page's claude.use("db"); the page itself is unchanged.
(function () {
  const REPO = "MiicheYang/reode-review";
  const KEY = "reode-review-unsynced";
  const MAX_URL = 7500;
  const data = {}, waiting = {}, listeners = {};
  let others = [];  // decisions in open issues: sent by someone, not filed yet
  let mine = [];
  try { mine = JSON.parse(localStorage.getItem(KEY) || "[]"); } catch (e) { mine = []; }
  const keep = () => localStorage.setItem(KEY, JSON.stringify(mine));
  const same = (a, b) => a.card === b.card && a.version === b.version && a.at === b.at;

  // Decisions already sent as issues show at once for everyone, so nobody reviews a card twice.
  // One unauthenticated GitHub API call per visit; issues from accounts not on REVIEWERS are left out.
  function sentByOthers() {
    const list = fetch("REVIEWERS", {cache: "no-cache"}).then(r => (r.ok ? r.text() : "")).then(t =>
      new Set(t.split("\n").map(x => x.trim().toLowerCase()).filter(x => x && !x.startsWith("#"))));
    const open = fetch(`https://api.github.com/repos/${REPO}/issues?state=open&per_page=100`)
      .then(r => (r.ok ? r.json() : [])).catch(() => []);
    return Promise.all([list, open]).then(([allowed, issues]) => {
      const out = [];
      (Array.isArray(issues) ? issues : []).forEach(i => {
        if (i.pull_request || !allowed.has(String(i.user && i.user.login).toLowerCase())) return;
        const m = /```json\s*([\s\S]*?)```/.exec(i.body || "");
        try { (m ? JSON.parse(m[1]) : []).forEach(x => { if (x && x.card && x.verdict) out.push({...x, issue: i.number}); }); } catch (e) { /* not a decisions block */ }
      });
      others = out;
    }).catch(() => {});
  }
  const othersReady = sentByOthers();

  function load(name) {
    if (!waiting[name]) {
      waiting[name] = Promise.all([
        fetch(`data/${name}.json`, {cache: "no-cache"}).then(r => (r.ok ? r.json() : [])).catch(() => []),
        name === "reviews" ? othersReady : null,
      ])
        .then(([rows]) => {
          data[name] = rows;
          if (name === "reviews") {
            // a decision that came back from the sync is no longer this browser's to send
            const synced = rows.map(r => r.data);
            mine = mine.filter(m => !synced.some(s => same(s, m)));
            keep();
            bar();
          }
        });
    }
    return waiting[name];
  }
  function rows(name) {
    const out = (data[name] || []).slice();
    if (name === "reviews") {
      const filed = out.map(r => r.data);
      others.filter(o => !filed.some(f => same(f, o)) && !mine.some(m => same(m, o)))
        .forEach((o, i) => out.push({id: "issue-" + i, data: o}));
      mine.forEach((m, i) => out.push({id: "mine-" + i, data: m}));
    }
    return out;
  }
  function emit(name) {
    const snap = {docs: rows(name).map(r => ({id: r.id, exists: true, data: () => r.data}))};
    (listeners[name] || []).forEach(cb => cb(snap));
  }
  const db = {
    collection(name) {
      return {
        onSnapshot(cb) {
          (listeners[name] = listeners[name] || []).push(cb);
          load(name).then(() => emit(name));
          return () => {};
        },
      };
    },
    doc(path) {
      return {
        async set(value) {
          if (path.startsWith("reviews/")) {
            mine.push({...value, sent: false});
            keep(); emit("reviews"); bar();
          }
          // Chinese views are made on the Claude page only; here the saved ones are shown
        },
      };
    },
  };
  window.claude = {use: name => Promise.resolve(name === "db" ? db : null)};

  // --- the bar at the bottom: decisions made here and not yet in the board's copy
  function issueText() {
    const name = (document.getElementById("name") || {}).value || "";
    const list = mine.map(({sent, ...r}) => r);
    const title = `Review: ${list.length} decision${list.length === 1 ? "" : "s"}${name ? " by " + name.trim() : ""}`;
    const body = "Decisions from the REODE review board. Submit this issue as it is; the coordinator files it at the next sync.\n\n" +
      "```json\n" + JSON.stringify(list, null, 1) + "\n```\n";
    return {title, body};
  }
  async function send() {
    const {title, body} = issueText();
    const base = `https://github.com/${REPO}/issues/new?title=${encodeURIComponent(title)}`;
    let url = base + "&body=" + encodeURIComponent(body);
    let copied = false;
    if (url.length > MAX_URL) {
      try { await navigator.clipboard.writeText(body); copied = true; } catch (e) { copied = false; }
      url = base + "&body=" + encodeURIComponent(copied ? "Paste the copied decisions here (Cmd/Ctrl+V), then submit." : "");
      if (!copied) { show(body); return; }
    }
    mine.forEach(m => { m.sent = true; }); keep(); bar();
    window.open(url, "_blank", "noopener");
    if (copied) note("The decisions are long, so they were copied: paste them into the new issue, then submit it.");
  }
  function show(body) {
    const t = document.createElement("textarea");
    t.value = body; t.readOnly = true; t.rows = 12; t.style.width = "100%";
    const n = document.getElementById("notice");
    n.innerHTML = "<b>Copy this text into a new issue on GitHub and submit it.</b> ";
    const a = document.createElement("a");
    a.href = `https://github.com/${REPO}/issues/new`; a.target = "_blank"; a.rel = "noopener"; a.textContent = "Open a new issue";
    n.append(a, t); n.hidden = false;
    mine.forEach(m => { m.sent = true; }); keep(); bar();
  }
  function note(text) {
    const n = document.getElementById("notice");
    if (!n) return;
    n.textContent = text; n.hidden = false;
  }
  function bar() {
    let b = document.getElementById("gh-bar");
    if (!b) {
      if (!document.body) return;
      b = document.createElement("div");
      b.id = "gh-bar";
      b.setAttribute("role", "region");
      b.setAttribute("aria-label", "Decisions to send");
      b.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:20;display:flex;gap:12px;align-items:center;flex-wrap:wrap;" +
        "padding:10px 16px;background:Canvas;color:CanvasText;border-top:1px solid color-mix(in srgb, CanvasText 25%, transparent);" +
        "box-shadow:0 -2px 8px rgba(0,0,0,.12);font:14px/1.4 system-ui,sans-serif";
      document.body.append(b);
    }
    document.body.style.paddingBottom = mine.length ? "64px" : "";
    const unsent = mine.filter(m => !m.sent).length, sent = mine.length - unsent;
    b.style.display = mine.length ? "flex" : "none";
    b.replaceChildren();
    const t = document.createElement("span");
    t.textContent = unsent
      ? `${unsent} decision${unsent === 1 ? "" : "s"} not sent yet.`
      : `${sent} decision${sent === 1 ? "" : "s"} sent on GitHub; they show for everyone after the next sync.`;
    const go = document.createElement("button");
    go.type = "button"; go.textContent = unsent ? "Send on GitHub" : "Send again";
    go.onclick = send;
    const drop = document.createElement("button");
    drop.type = "button"; drop.textContent = "Discard";
    drop.onclick = () => { if (confirm("Discard these decisions from this browser?")) { mine = []; keep(); emit("reviews"); bar(); } };
    b.append(t, go, drop);
  }

  document.addEventListener("DOMContentLoaded", () => {
    bar();
    const top = document.querySelector("header .top");
    if (top) {
      const p = document.createElement("p");
      p.style.cssText = "margin:4px 0 0;font-size:13px;opacity:.8;flex-basis:100%";
      p.textContent = "Decisions you make here are collected at the bottom of the page and sent as one GitHub issue (you need a GitHub account on the reviewer list). The board is refreshed at each sync, about every two hours.";
      top.append(p);
    }
  });
})();
