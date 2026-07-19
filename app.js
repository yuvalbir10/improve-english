/* ============================================================
   Improve My English — app logic
   Two flashcard "decks" share one engine: Words and Idioms.
   - Words list: online frequency DB (importance-ordered), cached locally.
   - Idioms list: prebuilt 10k DB (idioms-data.js), most common first.
   - Hebrew + examples fetched on demand and cached.
   - Per-deck progress (know / neutral / don't know) saved in localStorage.
   ============================================================ */

/* ---------- Storage keys ---------- */
const DB_KEY = "improve-english-progress-v1";              // words status
const IDIOM_PROGRESS_KEY = "improve-english-idioms-progress-v1"; // idioms status
const FREQ_CACHE_KEY = "eng-freq-list-v1";                 // downloaded word list
const DETAILS_CACHE_KEY = "eng-details-v1";                // {word: {he, example, pos}}
const IDIOM_HE_KEY = "eng-idiom-he-v1";                    // {idiom: hebrew}
const AUTH_KEY = "improve-english-auth-v1";               // "1" once this device has logged in
// SHA-256 of the site password. Soft gate only (client-side): raises the
// bar vs plaintext, but is not real security. Change by replacing this hash.
const PASSWORD_HASH = "43b145c30e20cb4d783ac6435b736ee7a5230129f9e9d52a218f9d65e199c39c";
function isAuthed() { try { return localStorage.getItem(AUTH_KEY) === "1"; } catch { return false; } }

const FREQ_URL =
  "https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/en/en_50k.txt";
const USER_EMAIL = "yuvalbir10@gmail.com"; // raises the free MyMemory daily limit
const MAX_WORDS = 50000;
const UNDO_LIMIT = 100;

/* ---------- JSON localStorage helpers ---------- */
function loadJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) || fallback; }
  catch { return fallback; }
}

let progress = loadJSON(DB_KEY, {});
let idiomProgress = loadJSON(IDIOM_PROGRESS_KEY, {});
let detailsCache = loadJSON(DETAILS_CACHE_KEY, {});
let idiomHeCache = loadJSON(IDIOM_HE_KEY, {});

function saveDetailsCache() { localStorage.setItem(DETAILS_CACHE_KEY, JSON.stringify(detailsCache)); }
function saveIdiomHeCache() { localStorage.setItem(IDIOM_HE_KEY, JSON.stringify(idiomHeCache)); }

// Seed caches with curated data for common items.
for (const w of FALLBACK_WORDS) {
  if (!detailsCache[w.word]) detailsCache[w.word] = { he: w.he, example: w.example, pos: w.pos };
}
for (const it of IDIOMS) {
  const k = it.idiom.toLowerCase();
  if (!idiomHeCache[k]) idiomHeCache[k] = it.he;
}

/* ---------- The word list (filled after download) ---------- */
let WORDS = []; // [{ word, idx }]

/* ---------- The idiom list (ready immediately) ---------- */
const IDIOM_SOURCE =
  typeof IDIOMS_DB !== "undefined" && IDIOMS_DB.length
    ? IDIOMS_DB.map((o, i) => ({ idiom: o.i, meaning: o.m, example: o.e, idx: i }))
    : [...IDIOMS]
        .sort((a, b) => b.rank - a.rank || a.idiom.localeCompare(b.idiom))
        .map((o, i) => ({ idiom: o.idiom, meaning: o.he, example: o.example, idx: i }));

/* ---------- Shared constants ---------- */
const STATUS_META = {
  know: { label: "✅ Know" },
  neutral: { label: "🤔 Neutral" },
  dontknow: { label: "❌ Don't know" },
};
const SLIDE_DIR = { know: "slide-left", neutral: "slide-down", dontknow: "slide-right" };

function importanceBand(idx) {
  if (idx < 1000) return 5;
  if (idx < 5000) return 4;
  if (idx < 15000) return 3;
  return 2;
}
function bandLabel(band) {
  return ({ 5: "⭐ Top 1,000", 4: "Very common", 3: "Common", 2: "Useful" })[band] || "Word";
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

/* ---------- Online lookups ---------- */
async function translateHe(text) {
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|he&de=${encodeURIComponent(USER_EMAIL)}`;
    const r = await fetch(url);
    const j = await r.json();
    const t = j && j.responseData && j.responseData.translatedText;
    if (t && !/PLEASE SELECT|INVALID|MYMEMORY WARNING|QUERY LENGTH/i.test(t)) return t;
  } catch { /* offline / blocked */ }
  return "";
}

async function fetchWordDetails(word) {
  if (detailsCache[word] && detailsCache[word].he) return detailsCache[word];
  const out = { he: "", example: "", pos: detailsCache[word]?.pos || "" };

  out.he = await translateHe(word);

  try {
    const r = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
    if (r.ok) {
      const entry = (await r.json())[0];
      out.pos = (entry.meanings && entry.meanings[0] && entry.meanings[0].partOfSpeech) || out.pos;
      for (const m of entry.meanings || []) {
        for (const d of m.definitions || []) { if (d.example) { out.example = d.example; break; } }
        if (out.example) break;
      }
      if (!out.example) {
        const def = entry.meanings?.[0]?.definitions?.[0]?.definition;
        if (def) out.example = "Meaning: " + def;
      }
    }
  } catch { /* offline / blocked */ }

  if (!out.he) out.he = "—";
  detailsCache[word] = out;
  saveDetailsCache();
  return out;
}

async function fetchIdiomDetails(it) {
  const k = it.idiom.toLowerCase();
  if (idiomHeCache[k]) return { he: idiomHeCache[k] };
  const [heIdiom, heMeaning] = await Promise.all([translateHe(it.idiom), translateHe(it.meaning)]);
  let combined = "";
  if (heIdiom) combined += heIdiom;
  if (heMeaning) combined += (combined ? " — " : "") + heMeaning;
  if (!combined) combined = "תרגום לא זמין כרגע.";
  idiomHeCache[k] = combined;
  saveIdiomHeCache();
  return { he: combined };
}

/* ============================================================
   Deck factory — one reusable flashcard engine.
   opts: { prefix, items(), key(item), progress, progressKey,
           revealLabel, renderFront(item, idx), cachedDetails(item),
           fetchDetails(item), detailRows(item, data) }
   ============================================================ */
function createDeck(opts) {
  const dom = {
    cardArea: document.getElementById(opts.prefix + "-card-area"),
    empty: document.getElementById(opts.prefix + "-empty"),
    progress: document.getElementById(opts.prefix + "-progress"),
    filter: document.getElementById(opts.prefix + "-filter"),
    undo: document.getElementById(opts.prefix + "-undo"),
  };
  const prog = opts.progress;
  const state = { filter: "new", list: [], index: 0, undoStack: [], animating: false };

  const items = () => opts.items();
  const key = (it) => opts.key(it);
  function saveProg() { localStorage.setItem(opts.progressKey, JSON.stringify(prog)); }

  function getFiltered(f) {
    const all = items();
    switch (f) {
      case "new":      return all.filter((it) => !prog[key(it)]);
      case "all-seen": return all.filter((it) => prog[key(it)]);
      case "know":     return all.filter((it) => prog[key(it)] === "know");
      case "neutral":  return all.filter((it) => prog[key(it)] === "neutral");
      case "dontknow": return all.filter((it) => prog[key(it)] === "dontknow");
      default:         return all;
    }
  }

  function renderProgressLine() {
    const all = items();
    let seen = 0, know = 0;
    for (const it of all) {
      const s = prog[key(it)];
      if (s) { seen++; if (s === "know") know++; }
    }
    const pos = state.list.length ? `${state.index + 1} / ${state.list.length}` : "0";
    dom.progress.textContent = `Card ${pos}  •  Seen ${seen}/${all.length.toLocaleString()}  •  Known ${know}`;
  }

  function renderCard() {
    const it = state.list[state.index];
    const status = prog[key(it)];
    dom.cardArea.innerHTML = `
      <div class="card">
        ${opts.renderFront(it, it.idx)}
        <button class="reveal-btn" data-role="reveal">👁️ ${opts.revealLabel} &nbsp;(Space)</button>
        <div class="details hidden" data-role="details"></div>
        <div class="marks">
          <button class="mark-btn mark-know" data-mark="know">✅ Know</button>
          <button class="mark-btn mark-neutral" data-mark="neutral">🤔 Neutral</button>
          <button class="mark-btn mark-dontknow" data-mark="dontknow">❌ Don't know</button>
        </div>
        <div class="current-status">${status ? `You marked this: ${STATUS_META[status].label}` : "Not marked yet"}</div>
        <div class="key-hint">⌨️ Space Reveal &nbsp;•&nbsp; ← Know &nbsp;•&nbsp; ↓ Neutral &nbsp;•&nbsp; → Don't know</div>
        <div class="nav-row">
          <button data-role="prev" ${state.index === 0 ? "disabled" : ""}>← Previous</button>
          <button data-role="next" ${state.index >= state.list.length - 1 ? "disabled" : ""}>Next →</button>
        </div>
      </div>`;

    const card = dom.cardArea.querySelector(".card");
    card.querySelector('[data-role="reveal"]').addEventListener("click", () => reveal(card));
    card.querySelectorAll(".mark-btn").forEach((b) => b.addEventListener("click", () => slideAndMark(b.dataset.mark)));
    const prev = card.querySelector('[data-role="prev"]');
    const next = card.querySelector('[data-role="next"]');
    if (prev) prev.addEventListener("click", () => move(-1));
    if (next) next.addEventListener("click", () => move(1));
  }

  function renderRows(rows) {
    return rows.map((r) =>
      `<div class="detail-row"><span class="detail-label">${r.label}</span><span class="${r.cls || ""}">${r.value}</span></div>`
    ).join("");
  }

  async function reveal(card) {
    const btn = card.querySelector('[data-role="reveal"]');
    const details = card.querySelector('[data-role="details"]');
    details.classList.remove("hidden");
    btn.style.display = "none";

    const it = state.list[state.index];
    const cached = opts.cachedDetails(it);
    if (cached) { details.innerHTML = renderRows(opts.detailRows(it, cached)); return; }

    details.innerHTML = `<div class="detail-row"><span class="he">טוען…</span></div>`;
    const data = await opts.fetchDetails(it);
    if (state.list[state.index] === it) details.innerHTML = renderRows(opts.detailRows(it, data));
  }

  function move(delta) {
    const target = state.index + delta;
    if (target < 0 || target >= state.list.length) return;
    state.index = target;
    renderProgressLine();
    renderCard();
  }

  function slideAndMark(status) {
    if (state.animating || !state.list.length) return;
    const card = dom.cardArea.querySelector(".card");
    const item = state.list[state.index];
    if (!card) { commitMark(item, status); return; }
    state.animating = true;
    card.classList.add(SLIDE_DIR[status]);
    const finish = () => { state.animating = false; commitMark(item, status); };
    card.addEventListener("animationend", finish, { once: true });
    setTimeout(() => { if (state.animating) finish(); }, 320);
  }

  function commitMark(item, status) {
    const k = key(item);
    state.undoStack.push({
      k,
      prevStatus: Object.prototype.hasOwnProperty.call(prog, k) ? prog[k] : null,
      item,
    });
    if (state.undoStack.length > UNDO_LIMIT) state.undoStack.shift();
    updateUndo();

    prog[k] = status;
    saveProg();

    const subset = ["new", "know", "neutral", "dontknow", "all-seen"];
    if (subset.includes(state.filter)) {
      state.list = getFiltered(state.filter);
      if (state.index >= state.list.length) state.index = state.list.length - 1;
      if (state.index < 0) state.index = 0;
      renderProgressLine();
      if (state.list.length === 0) { dom.cardArea.innerHTML = ""; dom.empty.classList.remove("hidden"); return; }
      dom.empty.classList.add("hidden");
      renderCard();
    } else {
      renderProgressLine();
      if (state.index < state.list.length - 1) state.index++;
      renderCard();
    }
  }

  function updateUndo() { if (dom.undo) dom.undo.disabled = state.undoStack.length === 0; }

  function undoLast() {
    if (!state.undoStack.length) return;
    const last = state.undoStack.pop();
    if (last.prevStatus === null || last.prevStatus === undefined) delete prog[last.k];
    else prog[last.k] = last.prevStatus;
    saveProg();

    state.list = getFiltered(state.filter);
    let idx = state.list.findIndex((it) => key(it) === last.k);
    if (idx < 0 && last.item) {
      let pos = state.list.findIndex((it) => it.idx > last.item.idx);
      if (pos < 0) pos = state.list.length;
      state.list.splice(pos, 0, last.item);
      idx = pos;
    }
    state.index = idx < 0 ? 0 : idx;
    dom.empty.classList.add("hidden");
    renderProgressLine();
    if (state.list.length) renderCard();
    updateUndo();
  }

  function refresh(keepIndex = false) {
    state.list = getFiltered(state.filter);
    if (!keepIndex) state.index = 0;
    if (state.index >= state.list.length) state.index = state.list.length - 1;
    if (state.index < 0) state.index = 0;
    renderProgressLine();
    if (state.list.length === 0) { dom.cardArea.innerHTML = ""; dom.empty.classList.remove("hidden"); return; }
    dom.empty.classList.add("hidden");
    renderCard();
  }

  function handleKey(e) {
    if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z")) {
      e.preventDefault();
      undoLast();
      return;
    }
    if (!state.list.length) return;
    if (e.key === " " || e.code === "Space") {
      e.preventDefault();
      const btn = dom.cardArea.querySelector('[data-role="reveal"]');
      if (btn && btn.style.display !== "none") btn.click();
      return;
    }
    let status = null;
    if (e.key === "ArrowLeft") status = "know";
    else if (e.key === "ArrowRight") status = "dontknow";
    else if (e.key === "ArrowDown") status = "neutral";
    if (!status) return;
    e.preventDefault();
    slideAndMark(status);
  }

  function resetProgress() {
    for (const k in prog) delete prog[k];
    saveProg();
    state.undoStack = [];
    updateUndo();
    refresh(false);
  }

  // Wire controls
  dom.filter.addEventListener("change", () => { state.filter = dom.filter.value; refresh(false); });
  if (dom.undo) dom.undo.addEventListener("click", undoLast);
  updateUndo();

  return { refresh, handleKey, resetProgress, setMessage: (html) => {
    dom.empty.classList.add("hidden");
    dom.cardArea.innerHTML = `<div class="card"><p class="muted" style="text-align:center;margin:10px 0">${html}</p></div>`;
  }};
}

/* ---------- Build the two decks ---------- */
const decks = {};

decks.words = createDeck({
  prefix: "words",
  items: () => WORDS,
  key: (it) => it.word,
  progress: progress,
  progressKey: DB_KEY,
  revealLabel: "Show Hebrew translation & example",
  renderFront: (it, idx) => `
    <div class="card-top">
      <span class="rank">${bandLabel(importanceBand(idx))}</span>
      <span class="topic-tag">#${(idx + 1).toLocaleString()} most common</span>
    </div>
    <div class="word">${escapeHtml(it.word)}</div>`,
  cachedDetails: (it) => { const d = detailsCache[it.word]; return d && d.he ? d : null; },
  fetchDetails: (it) => fetchWordDetails(it.word),
  detailRows: (it, d) => [
    { label: "Hebrew", value: escapeHtml(d.he || "—"), cls: "he" },
    { label: "Example", value: d.example ? `“${escapeHtml(d.example)}”` : "No example found online.", cls: "example" },
    ...(d.pos ? [{ label: "Part of speech", value: escapeHtml(d.pos), cls: "pos" }] : []),
  ],
});

decks.idioms = createDeck({
  prefix: "idioms",
  items: () => IDIOM_SOURCE,
  key: (it) => it.idiom.toLowerCase(),
  progress: idiomProgress,
  progressKey: IDIOM_PROGRESS_KEY,
  revealLabel: "Show meaning, example & Hebrew",
  renderFront: (it, idx) => `
    <div class="card-top">
      <span class="rank">Idiom</span>
      <span class="topic-tag">#${(idx + 1).toLocaleString()} most common</span>
    </div>
    <div class="word idiom-term">${escapeHtml(it.idiom)}</div>`,
  cachedDetails: (it) => { const he = idiomHeCache[it.idiom.toLowerCase()]; return he ? { he } : null; },
  fetchDetails: (it) => fetchIdiomDetails(it),
  detailRows: (it, d) => [
    { label: "Meaning", value: escapeHtml(it.meaning), cls: "idiom-meaning" },
    ...(it.example ? [{ label: "Example", value: `“${escapeHtml(it.example)}”`, cls: "example" }] : []),
    { label: "Hebrew", value: escapeHtml(d.he || "—"), cls: "he" },
  ],
});

/* ---------- Active-deck routing for keyboard ---------- */
function activeDeck() {
  return document.getElementById("view-idioms").classList.contains("active") ? decks.idioms : decks.words;
}
document.addEventListener("keydown", (e) => {
  if (!isAuthed()) return; // ignore shortcuts while the login gate is up
  const t = e.target;
  if (t && (t.tagName === "SELECT" || t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
  activeDeck().handleKey(e);
});

/* ---------- Menu / view switching ---------- */
document.querySelectorAll(".menu-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".menu-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    document.getElementById("view-" + btn.dataset.view).classList.add("active");
  });
});

/* ---------- Reset (clears both decks) ---------- */
document.getElementById("reset-btn").addEventListener("click", () => {
  if (confirm("Reset all your saved progress (words AND idioms) on this device?")) {
    decks.words.resetProgress();
    decks.idioms.resetProgress();
  }
});

/* ---------- Load the online word list ---------- */
function buildWords(wordArray) {
  WORDS = wordArray.map((w, i) => ({ word: w, idx: i }));
  decks.words.refresh(false);
}

async function loadWordList() {
  const cached = loadJSON(FREQ_CACHE_KEY, null);
  if (Array.isArray(cached) && cached.length) { buildWords(cached); return; }

  decks.words.setMessage("⬇️ Downloading the English word list (importance-ordered)…<br>This happens only once.");
  try {
    const r = await fetch(FREQ_URL);
    if (!r.ok) throw new Error("HTTP " + r.status);
    const text = await r.text();
    const seen = new Set();
    const words = [];
    for (const line of text.split("\n")) {
      const w = line.trim().split(/\s+/)[0];
      if (!w) continue;
      const lw = w.toLowerCase();
      if (!/^[a-z][a-z'-]*[a-z]$/.test(lw)) continue;
      if (seen.has(lw)) continue;
      seen.add(lw);
      words.push(lw);
      if (words.length >= MAX_WORDS) break;
    }
    if (!words.length) throw new Error("empty list");
    localStorage.setItem(FREQ_CACHE_KEY, JSON.stringify(words));
    buildWords(words);
  } catch (err) {
    console.warn("Online word list unavailable, using bundled fallback:", err);
    buildWords(FALLBACK_WORDS.map((w) => w.word));
  }
}

/* ============================================================
   Progress durability: persistence + backup / restore.
   ------------------------------------------------------------
   Progress lives in localStorage and already survives app
   updates (deploys only refresh cached code, not localStorage).
   These helpers guard against the remaining risks: storage
   eviction, reinstalling the app, clearing browser data,
   losing the device, or moving to a different domain.
   ============================================================ */

// Keys that make up a user's saved state. FREQ_CACHE_KEY (the big
// re-downloadable word list) is deliberately excluded to keep
// backups small. Never rename these keys or old progress orphans.
const BACKUP_KEYS = [DB_KEY, IDIOM_PROGRESS_KEY, DETAILS_CACHE_KEY, IDIOM_HE_KEY];

// Ask the browser to keep our data even under storage pressure.
// On installed PWAs this is usually granted silently.
async function requestPersistentStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      const already = await navigator.storage.persisted();
      if (!already) await navigator.storage.persist();
    }
  } catch { /* not supported — ignore */ }
}

function exportBackup() {
  const data = { app: "improve-my-english", version: 1, exportedAt: new Date().toISOString(), store: {} };
  for (const k of BACKUP_KEYS) {
    const v = localStorage.getItem(k);
    if (v !== null) data.store[k] = v;
  }
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `improve-english-backup-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function importBackup(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      const store = data && data.store;
      if (!store || typeof store !== "object") throw new Error("Not a valid backup file.");
      const keys = Object.keys(store).filter((k) => BACKUP_KEYS.includes(k));
      if (!keys.length) throw new Error("No recognizable progress in this file.");
      if (!confirm("Restore this backup? It will replace the progress currently on this device.")) return;
      for (const k of keys) localStorage.setItem(k, store[k]);
      alert("Backup restored. Reloading…");
      location.reload();
    } catch (err) {
      alert("Could not restore: " + err.message);
    }
  };
  reader.onerror = () => alert("Could not read that file.");
  reader.readAsText(file);
}

document.getElementById("backup-btn").addEventListener("click", exportBackup);
document.getElementById("restore-btn").addEventListener("click", () =>
  document.getElementById("restore-input").click()
);
document.getElementById("restore-input").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (file) importBackup(file);
  e.target.value = ""; // allow re-selecting the same file later
});

/* ============================================================
   Login gate (soft, client-side).
   First visit on a device asks for the password; after a correct
   entry we set AUTH_KEY so the device stays signed in.
   ============================================================ */
async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function unlockApp() {
  try { localStorage.setItem(AUTH_KEY, "1"); } catch { /* ignore */ }
  document.documentElement.classList.add("authed");
}

(function initLoginGate() {
  const form = document.getElementById("login-form");
  const input = document.getElementById("login-password");
  const error = document.getElementById("login-error");
  if (!form) return;

  // Already signed in? Make sure the gate is hidden and stop here.
  if (isAuthed()) { document.documentElement.classList.add("authed"); return; }

  // Not signed in: focus the field for convenience.
  setTimeout(() => input && input.focus(), 50);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    error.classList.add("hidden");
    const entered = (input.value || "").trim();
    if (!entered) return;
    let hash = "";
    try { hash = await sha256Hex(entered); } catch { /* crypto unavailable */ }
    if (hash === PASSWORD_HASH) {
      unlockApp();
    } else {
      error.classList.remove("hidden");
      input.value = "";
      input.focus();
    }
  });
})();

/* ---------- Init ---------- */
requestPersistentStorage();
decks.idioms.refresh(false);
loadWordList();
