// Diary editor: CodeMirror 6 with WYSIWYG-style markdown rendering.
// Markers are hidden and text styled live (bold/italic/code rendered,
// ATX heading markers hidden with the line scaled) — the same styled-
// source philosophy as the GNOME app's editor.
import { EditorState } from "@codemirror/state";
import { EditorView, ViewPlugin, Decoration, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { RangeSetBuilder } from "@codemirror/state";

function buildDecorations(view) {
  const builder = new RangeSetBuilder();
  const tree = syntaxTree(view.state);

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (node) => {
        switch (node.name) {
          case "ATXHeading1":
            builder.add(node.from, node.from, Decoration.line({ class: "md-h1" }));
            break;
          case "ATXHeading2":
            builder.add(node.from, node.from, Decoration.line({ class: "md-h2" }));
            break;
          case "ATXHeading3":
            builder.add(node.from, node.from, Decoration.line({ class: "md-h3" }));
            break;
          case "ATXHeading4":
            builder.add(node.from, node.from, Decoration.line({ class: "md-h4" }));
            break;
          case "ATXHeading5":
            builder.add(node.from, node.from, Decoration.line({ class: "md-h5" }));
            break;
          case "ATXHeading6":
            builder.add(node.from, node.from, Decoration.line({ class: "md-h6" }));
            break;
          case "HeaderMark":
            // hide the # run; the line styling carries the heading look
            builder.add(node.from, node.to, Decoration.replace({}));
            break;
          case "StrongEmphasis":
            builder.add(node.from, node.to, Decoration.mark({ class: "md-strong" }));
            break;
          case "Emphasis":
            builder.add(node.from, node.to, Decoration.mark({ class: "md-italic" }));
            break;
          case "Strikethrough":
            builder.add(node.from, node.to, Decoration.mark({ class: "md-strike" }));
            break;
          case "InlineCode":
            builder.add(node.from, node.to, Decoration.mark({ class: "md-code" }));
            break;
          case "EmphasisMark":
          case "StrikethroughMark":
          case "CodeMark":
            builder.add(node.from, node.to, Decoration.replace({}));
            break;
        }
      },
    });
  }
  return builder.finish();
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

export function create(parent, text, onChange) {
  const view = new EditorView({
    doc: text,
    extensions: [
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      markdown({ base: markdownLanguage }),
      wysiwyg,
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
