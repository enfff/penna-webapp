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
      e.title.toLowerCase().includes(q) ||
      e.tags.some((t) => t.toLowerCase().includes(q)),
  );
  for (const e of visible) {
    const li = document.createElement("li");
    li.className = "note-row";
    li.tabIndex = 0;

    const title = document.createElement("span");
    title.className = "note-title";
    title.textContent = e.title || e.id;

    const tags = document.createElement("span");
    tags.className = "note-tags";
    tags.textContent = e.tags.join(", ");

    const meta = document.createElement("span");
    meta.className = "note-meta";
    meta.textContent = e.updated_at.slice(0, 10);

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
  document.querySelector("#entry-title").textContent = e.title || e.id;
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
  document.querySelector("#entry-title").textContent = e.title || e.id;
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
