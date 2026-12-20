// Diary editor: CodeMirror 6 with WYSIWYG-style markdown rendering.
// Markers are hidden and text styled live (bold/italic/code rendered,
// ATX heading markers hidden with the line scaled) — the same styled-
// source philosophy as the GNOME app's editor.
import { EditorState, Compartment } from "@codemirror/state";
import { EditorView, ViewPlugin, Decoration, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";

function buildDecorations(view) {
  const ranges = [];

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (node) => {
        switch (node.name) {
          case "ATXHeading1":
            ranges.push(Decoration.line({ class: "md-h1" }).range(node.from, node.from));
            break;
          case "ATXHeading2":
            ranges.push(Decoration.line({ class: "md-h2" }).range(node.from, node.from));
            break;
          case "ATXHeading3":
            ranges.push(Decoration.line({ class: "md-h3" }).range(node.from, node.from));
            break;
          case "ATXHeading4":
            ranges.push(Decoration.line({ class: "md-h4" }).range(node.from, node.from));
            break;
          case "ATXHeading5":
            ranges.push(Decoration.line({ class: "md-h5" }).range(node.from, node.from));
            break;
          case "ATXHeading6":
            ranges.push(Decoration.line({ class: "md-h6" }).range(node.from, node.from));
            break;
          case "HeaderMark":
            ranges.push(Decoration.replace({}).range(node.from, node.to));
            break;
          case "StrongEmphasis":
            ranges.push(Decoration.mark({ class: "md-strong" }).range(node.from, node.to));
            break;
          case "Emphasis":
            ranges.push(Decoration.mark({ class: "md-italic" }).range(node.from, node.to));
            break;
          case "Strikethrough":
            ranges.push(Decoration.mark({ class: "md-strike" }).range(node.from, node.to));
            break;
          case "InlineCode":
            ranges.push(Decoration.mark({ class: "md-code" }).range(node.from, node.to));
            break;
          case "EmphasisMark":
          case "StrikethroughMark":
          case "CodeMark":
            ranges.push(Decoration.replace({}).range(node.from, node.to));
            break;
        }
      },
    });
  }
  // sort=true: tree iteration can emit same-position ranges whose start
  // sides order differently than RangeSetBuilder requires.
  return Decoration.set(ranges, true);
}

const wysiwyg = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = buildDecorations(view);
    }
    update(update) {
      if (update.docChanged || update.viewportChanged || update.selectionSet) {
        this.decorations = buildDecorations(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

const editableCompartment = new Compartment();

export function create(parent, text, onChange) {
  const view = new EditorView({
    doc: text,
    extensions: [
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      markdown({ base: markdownLanguage }),
      wysiwyg,
      editableCompartment.of([
        EditorState.readOnly.of(false),
        EditorView.editable.of(true),
      ]),
      EditorView.lineWrapping,
      EditorView.updateListener.of((update) => {
        if (update.docChanged) onChange(update.state.doc.toString());
      }),
    ],
    parent,
  });
  return view;
}

export function setDoc(view, text) {
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    selection: { anchor: 0 },
    scrollIntoView: true,
  });
}

export function content(view) {
  return view.state.doc.toString();
}

/// Toggles read-only (viewer) mode: the editor stops accepting input but
/// keeps rendering the styled markdown.
export function setReadOnly(view, readOnly) {
  view.dispatch({
    effects: editableCompartment.reconfigure([
      EditorState.readOnly.of(readOnly),
      EditorView.editable.of(!readOnly),
    ]),
  });
}

// Expose the editor to static/app.js. Required: the bundle is an IIFE, so
// without this the functions above are invisible to the page.
window.pennaEditor = { create, setDoc, content, setReadOnly };
