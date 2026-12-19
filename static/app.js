/* Diary web UI: list + editor views over the /api JSON. */
"use strict";

const $ = (sel) => document.querySelector(sel);

const state = {
  entries: [],
  currentId: null,
  cm: null,
  dirty: false,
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
  document.querySelector("#tags-input").value = e.tags.join(", ");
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
}

async function save() {
  if (!state.currentId || !state.cm) return;
  const content = state.cm.state.doc.toString();
  const tags = document
    .querySelector("#tags-input")
    .value.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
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

async function boot() {
  document.querySelector("#new-btn").addEventListener("click", newNote);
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
    if (ev.key === "Escape" && state.currentId !== null) {
      backToList();
    }
  });

  try {
    await loadList();
  } catch {
    show("#token-view");
  }
}

boot();
