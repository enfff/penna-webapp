/* Diary web UI: list + editor views over the /api JSON. */
"use strict";

const $ = (sel) => document.querySelector(sel);

const state = {
  entries: [],
  currentId: null,
  cm: null,
  dirty: false,
  pillTags: [],
  conflicted: [],
  viewerMode: false,
};

// -- entry date formatting (client-side; ids are naive local time) --

const DATE_FORMAT_DEFAULT = "%Y-%m-%d";
const DATE_FORMAT_PRESETS = [
  { label: "2025-12-18", value: "%Y-%m-%d" },
  { label: "18 Dec 2025", value: "%d %b %Y" },
  { label: "Thu 18, December 2025", value: "%a %d, %B %Y" },
  { label: "December 18, 2025", value: "%B %d, %Y" },
  { label: "18/12/2025", value: "%d/%m/%Y" },
  { label: "12/18/2025", value: "%m/%d/%Y" },
  { label: "18.12.2025", value: "%d.%m.%Y" },
];
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const MONTHS_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const DAYS = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const DAYS_SHORT = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const SUPPORTED_TOKENS = ["Y","m","d","H","M","a","A","b","B"];

function parseEntryId(id) {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(String(id).replace(/\.md$/, ""));
  if (!match) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
  };
}

/// Naive formatting: the id encodes local time, so build a UTC date purely to
/// derive the weekday name and never shift the day.
function formatDate(id, format) {
  const time = parseEntryId(id);
  if (!time) return id;
  const fmt = format && format.trim() ? format.trim() : DATE_FORMAT_DEFAULT;
  // Unsupported tokens degrade to the default format, mirroring the GTK app's
  // fallback instead of rendering garbage.
  const tokens = fmt.match(/%./g) ?? [];
  if (tokens.some((token) => !SUPPORTED_TOKENS.includes(token.slice(1)))) {
    return formatDate(id, DATE_FORMAT_DEFAULT);
  }

  const date = new Date(Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute));
  const weekday = date.getUTCDay();
  const pad = (value) => String(value).padStart(2, "0");

  return fmt.replace(/%./g, (token) => {
    switch (token) {
      case "%Y": return String(time.year).padStart(4, "0");
      case "%m": return pad(time.month);
      case "%d": return pad(time.day);
      case "%H": return pad(time.hour);
      case "%M": return pad(time.minute);
      case "%a": return DAYS_SHORT[weekday];
      case "%A": return DAYS[weekday];
      case "%b": return MONTHS_SHORT[time.month - 1];
      case "%B": return MONTHS[time.month - 1];
      default: return token;
    }
  });
}

function currentDateFormat() {
  return localStorage.getItem("penna-date-format") || DATE_FORMAT_DEFAULT;
}

function saveDateFormat(value) {
  localStorage.setItem("penna-date-format", value);
  renderList();
}

function show(sel) {
  for (const v of document.querySelectorAll(".view")) v.classList.add("hidden");
  document.querySelector(sel).classList.remove("hidden");
}

async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  const token = localStorage.getItem("penna-token");
  if (token) headers["Authorization"] = "Bearer " + token;
  const res = await fetch(path, { ...opts, headers });
  if (res.status === 401) {
    show("#token-view");
    throw new Error("unauthorized");
  }
  if (!res.ok) throw new Error(await res.text());
  return res.status === 204 ? null : res.json();
}

async function loadList() {
  state.entries = await api("/api/entries");
  renderList();
  show("#list-view");
}

function renderList() {
  const q = ($("#search").value || "").toLowerCase();
  const ul = $("#notes");
  ul.textContent = "";
  const visible = state.entries.filter(
    (e) =>
      !q ||
      (e.title ?? "").toLowerCase().includes(q) ||
      formatDate(e.id, currentDateFormat()).toLowerCase().includes(q) ||
      e.id.toLowerCase().includes(q) ||
      e.tags.some((t) => t.toLowerCase().includes(q)),
  );
  for (const e of visible) {
    const li = document.createElement("li");
    li.className = "note-row";
    li.tabIndex = 0;

    const format = currentDateFormat();
    const titled = (e.title ?? "").trim();
    const displayDate = formatDate(e.id, format);

    const title = document.createElement("span");
    title.className = "note-title";
    title.textContent = titled || displayDate;

    const tags = document.createElement("span");
    tags.className = "note-tags";
    tags.textContent = e.tags.join(", ");

    const meta = document.createElement("span");
    meta.className = "note-meta";
    meta.textContent = titled ? displayDate : "";

    li.append(title, tags, meta);
    li.addEventListener("click", () => openEntry(e.id));
    li.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") openEntry(e.id);
    });
    ul.append(li);
  }
  $("#empty").classList.toggle("hidden", visible.length > 0);
}

async function openEntry(id) {
  const e = await api("/api/entries/" + encodeURIComponent(id));
  state.currentId = e.id;
  document.querySelector("#entry-title").textContent =
    (e.title ?? "").trim() || formatDate(e.id, currentDateFormat());
  state.pillTags = e.tags.slice();
  await renderTagPills();
  show("#editor-view");
  if (!state.cm) {
    state.cm = window.pennaEditor.create(
      document.querySelector("#editor"),
      e.content,
      () => { state.dirty = true; },
    );
  } else {
    window.pennaEditor.setDoc(state.cm, e.content);
  }
  state.cm.focus();
  state.dirty = false;
  applyViewerMode();
}

function applyViewerMode() {
  const button = document.querySelector("#viewer-btn");
  if (!state.cm || !button) return;
  window.pennaEditor.setReadOnly(state.cm, state.viewerMode);
  button.classList.toggle("viewing", state.viewerMode);
  button.title = state.viewerMode ? "Exit viewer mode" : "Toggle viewer mode";
}

async function save() {
  if (!state.currentId || !state.cm) return;
  const content = state.cm.state.doc.toString();
  const tags = state.pillTags;
  const e = await api("/api/entries/" + encodeURIComponent(state.currentId), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, tags }),
  });
  state.dirty = false;
  const row = state.entries.find((x) => x.id === e.id);
  if (row) {
    row.title = e.title;
    row.updated_at = e.updated_at;
    row.tags = e.tags;
  }
  document.querySelector("#entry-title").textContent =
    (e.title ?? "").trim() || formatDate(e.id, currentDateFormat());
}

async function newNote() {
  const e = await api("/api/entries", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: "# New note\n\n" }),
  });
  await loadList();
  openEntry(e.id);
}

async function backToList() {
  if (state.dirty) await save();
  show("#list-view");
  await loadList();
}

function showToken() {
  show("#token-view");
}

async function doSync() {
  const status = document.querySelector("#sync-status");
  status.classList.remove("hidden");
  status.textContent = "Syncing…";
  try {
    const report = await api("/api/sync", { method: "POST" });
    const bits = [];
    if (report.status === "up_to_date") bits.push("Journal up to date");
    else if (report.status === "pulled") bits.push("Journal updated from remote");
    else if (report.status === "pushed") bits.push("Journal pushed to remote");
    else if (report.status === "no_remote") bits.push("No remote configured for this journal");
    else if (report.status === "diverged") {
      bits.push(`Diverged from remote — ${report.conflicts.length} note(s) need conflict resolution`);
      state.conflicted = report.conflicts;
      renderConflictBanner();
      return;
    } else bits.push("Sync state: " + report.status);
    state.conflicted = [];
    renderConflictBanner();
    status.textContent = bits.join(" ");
  } catch (e) {
    status.textContent = "Sync failed: " + e.message;
  }
}

function renderConflictBanner() {
  const banner = document.querySelector("#conflict-banner");
  if (!state.conflicted.length) {
    banner.classList.add("hidden");
    banner.textContent = "";
    return;
  }
  banner.classList.remove("hidden");
  banner.textContent = `${state.conflicted.length} note(s) have conflicts to resolve:`;
  for (const id of state.conflicted) {
    const link = document.createElement("span");
    link.className = "conflict-link";
    link.textContent = id;
    link.addEventListener("click", () => openEntry(id));
    banner.append(link);
  }
}

// -- tag pills (editor) --

async function renderTagPills() {
  const container = document.querySelector("#tags-pills");
  container.textContent = "";

  let allTags = [];
  try {
    allTags = await api("/api/tags");
  } catch { /* keep the editor usable even if the tag list fails */ }

  const attached = state.pillTags;
  const existing = allTags.filter((t) => !attached.includes(t));

  for (const tag of attached) {
    container.append(pill(tag, "attached", () => {
      state.pillTags = state.pillTags.filter((t) => t !== tag);
      persistTags();
      renderTagPills();
    }));
  }

  // create-new pill: input + plus, dashed outline
  const addPill = document.createElement("span");
  addPill.className = "tag-pill tag-pill-new tag-pill-add";
  const addInput = document.createElement("input");
  addInput.placeholder = "new tag";
  const addBtn = document.createElement("button");
  addBtn.textContent = "+";
  addBtn.title = "Create tag";
  const commitAdd = () => {
    const t = addInput.value.trim();
    if (t && !state.pillTags.includes(t)) {
      state.pillTags.push(t);
      persistTags();
      renderTagPills();
    }
  };
  addBtn.addEventListener("click", commitAdd);
  addInput.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") { ev.preventDefault(); commitAdd(); }
  });
  addPill.append(addInput, addBtn);
  container.append(addPill);

  for (const tag of existing) {
    container.append(pill(tag, "existing", () => {
      state.pillTags.push(tag);
      persistTags();
      renderTagPills();
    }));
  }
}

function pill(tag, kind, onClick) {
  const el = document.createElement("span");
  el.className = "tag-pill tag-pill-" + kind;
  const label = document.createElement("span");
  label.className = "pill-label";
  label.textContent = tag;
  el.append(label);
  const btn = document.createElement("button");
  btn.textContent = kind === "attached" ? "×" : "+";
  btn.title = kind === "attached" ? "Remove tag from this note" : "Add tag to this note";
  btn.addEventListener("click", (ev) => { ev.stopPropagation(); onClick(); });
  el.append(btn);
  return el;
}

async function persistTags() {
  if (!state.currentId || !state.cm) return;
  const content = state.cm.state.doc.toString();
  await api("/api/entries/" + encodeURIComponent(state.currentId), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, tags: state.pillTags }),
  });
}

function openSettings() {
  show("#settings-view");
  loadSettings();
}

async function loadSettings() {
  const settings = await api("/api/settings");
  document.querySelector("#journal-path").textContent = settings.journal;
  document.querySelector("#settings-branch").textContent = settings.branch ?? "—";
  document.querySelector("#settings-head").textContent =
    (settings.head_commit ?? "").slice(0, 10) || "—";
  document.querySelector("#remote-input").value = settings.remote ?? "";
  document.querySelector("#remote-status").textContent = settings.remote
    ? "Remote configured."
    : "No remote configured — sync will report no remote.";
}

async function saveRemote() {
  const status = document.querySelector("#remote-status");
  status.textContent = "Saving…";
  try {
    const settings = await api("/api/settings/remote", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: document.querySelector("#remote-input").value.trim() }),
    });
    document.querySelector("#remote-input").value = settings.remote ?? "";
    status.textContent = "Remote saved.";
  } catch (e) {
    status.textContent = "Failed: " + e.message;
  }
}

function initDateFormatCard() {
  const preset = document.querySelector("#date-format-preset");
  const custom = document.querySelector("#date-format-custom");
  const preview = document.querySelector("#date-format-preview");

  for (const item of DATE_FORMAT_PRESETS) {
    const option = document.createElement("option");
    option.value = item.value;
    option.textContent = `${item.label}   (${item.value})`;
    preset.append(option);
  }
  const customOption = document.createElement("option");
  customOption.value = "__custom";
  customOption.textContent = "Custom…";
  preset.append(customOption);

  const current = currentDateFormat();
  const isPreset = DATE_FORMAT_PRESETS.some((item) => item.value === current);
  preset.value = isPreset ? current : "__custom";
  custom.hidden = isPreset;
  custom.value = isPreset ? "" : current;
  preview.textContent = formatDate("202512182130", current);

  preset.addEventListener("change", () => {
    if (preset.value === "__custom") {
      custom.hidden = false;
      custom.focus();
      preview.textContent = formatDate("202512182130", custom.value);
      return;
    }
    custom.hidden = true;
    custom.value = "";
    preview.textContent = formatDate("202512182130", preset.value);
    saveDateFormat(preset.value);
  });
  custom.addEventListener("input", () => {
    preview.textContent = formatDate("202512182130", custom.value);
    saveDateFormat(custom.value);
  });
}

async function connectJournal() {
  const status = document.querySelector("#connect-status");
  status.textContent = "Connecting…";
  try {
    const settings = await api("/api/settings/journal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: document.querySelector("#connect-path").value.trim() }),
    });
    document.querySelector("#journal-path").textContent = settings.journal;
    document.querySelector("#connect-path").value = "";
    status.textContent = "Connected.";
    await loadList();
    show("#list-view");
  } catch (e) {
    status.textContent = "Failed: " + e.message;
  }
}

async function cloneJournal() {
  const status = document.querySelector("#clone-status");
  status.textContent = "Cloning…";
  try {
    const settings = await api("/api/settings/clone", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: document.querySelector("#clone-url").value.trim(),
        parent_dir: document.querySelector("#clone-parent").value.trim(),
        directory_name: document.querySelector("#clone-name").value.trim(),
      }),
    });
    document.querySelector("#journal-path").textContent = settings.journal;
    status.textContent = "Cloned and connected.";
    await loadList();
    show("#list-view");
  } catch (e) {
    status.textContent = "Failed: " + e.message;
  }
}

async function boot() {
  document.querySelector("#new-btn").addEventListener("click", newNote);
  document.querySelector("#sync-btn").addEventListener("click", doSync);
  document.querySelector("#settings-btn").addEventListener("click", openSettings);
  document.querySelector("#settings-back-btn").addEventListener("click", () => show("#list-view"));
  document.querySelector("#remote-save-btn").addEventListener("click", saveRemote);
  document.querySelector("#connect-btn").addEventListener("click", connectJournal);
  initDateFormatCard();
  document.querySelector("#clone-btn").addEventListener("click", cloneJournal);
  document.querySelector("#viewer-btn").addEventListener("click", () => {
    state.viewerMode = !state.viewerMode;
    localStorage.setItem("penna-viewer", state.viewerMode ? "1" : "");
    applyViewerMode();
  });
  document.querySelector("#back-btn").addEventListener("click", backToList);
  document.querySelector("#save-btn").addEventListener("click", save);
  document.querySelector("#search").addEventListener("input", renderList);
  document.querySelector("#token-btn").addEventListener("click", async () => {
    localStorage.setItem("penna-token", document.querySelector("#token-input").value.trim());
    show("#list-view");
    await loadList();
  });

  document.addEventListener("keydown", (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") {
      ev.preventDefault();
      save();
    }
    if (ev.key === "Escape") {
      if (state.currentId !== null) backToList();
      else if (!document.querySelector("#settings-view").classList.contains("hidden")) {
        show("#list-view");
      }
    }
  });

  state.viewerMode = localStorage.getItem("penna-viewer") === "1";
  document.querySelector("#viewer-btn").classList.toggle("viewing", state.viewerMode);

  try {
    await loadList();
  } catch {
    show("#token-view");
  }
}

boot();
