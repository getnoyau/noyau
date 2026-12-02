// SPDX-License-Identifier: AGPL-3.0-only
import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EditorContent, NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, useEditorState } from "@tiptap/react";
import { Extension, mergeAttributes } from "@tiptap/core";
import { PluginKey, Selection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import { TaskItem } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import Suggestion from "@tiptap/suggestion";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { KIND_ICON, internalHref, internalTarget, linkLabel } from "./note-links.js";
import { isNoteFile, useNoteFile } from "./note-file.jsx";
import { Callout, NoteLinkBase, OBSIDIAN_EXTENSIONS, STARTER, TaskList, markdownFidelity, tidyMarkdown as tidyObsidianMarkdown } from "./note-markdown.js";

// Lien d'une note : les liens internes (?session=, ?todo=, ?note=) deviennent des pastilles.
const NoteLink = NoteLinkBase.extend({
  renderHTML({ HTMLAttributes }) {
    const target = internalTarget(HTMLAttributes.href);
    const extra = target ? { class: `nyn-chip nyn-chip-${target.kind}`, "data-kind": target.kind, target: null, rel: null } : isNoteFile(HTMLAttributes.href) ? { class: "nyn-file-link", target: null } : {};
    return ["a", mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, extra), 0];
  },
});

function NoteFileImage({ src, alt }) {
  const { src: blob, failed } = useNoteFile(src);
  if (failed) return <span className="nyn-file-missing"><AppIcon name="image" size={13}/>{tr("Image indisponible")}{alt ? ` · ${alt}` : ""}</span>;
  return blob ? <img src={blob} alt={alt || ""}/> : <span className="nyn-image-loading" role="img" aria-label={alt || tr("Image")}/>;
}

function ImageView({ node, selected }) {
  const { src, alt } = node.attrs;
  return <NodeViewWrapper className={`nyn-rimage${selected ? " is-selected" : ""}`} data-drag-handle="">
    {!src ? <span className="nyn-upload-pending"><AppIcon name="image" size={13}/>{alt}</span> : isNoteFile(src) ? <NoteFileImage src={src} alt={alt}/> : <img src={src} alt={alt || ""} loading="lazy"/>}
  </NodeViewWrapper>;
}

const NoteImage = Image.extend({ addNodeView() { return ReactNodeViewRenderer(ImageView); } });

function CalloutView({ node }) {
  const [open, setOpen] = useState(node.attrs.fold !== "-");
  return <NodeViewWrapper className={`nyn-callout nyn-callout-${node.attrs.kind}`} data-callout={node.attrs.kind}>
    <div className="nyn-callout-head" contentEditable={false}>
      {node.attrs.fold && <button type="button" aria-expanded={open} aria-label={tr("Replier ou déplier l'encadré")} onClick={() => setOpen((value) => !value)}>{open ? "▾" : "▸"}</button>}
      <strong>{node.attrs.title || node.attrs.kind}</strong>
    </div>
    <NodeViewContent className={open ? "nyn-callout-content" : "nyn-callout-content nyn-callout-closed"}/>
  </NodeViewWrapper>;
}
const VisualCallout = Callout.extend({ addNodeView() { return ReactNodeViewRenderer(CalloutView); } });

// @ agents et fils, # ou / tâches : une liste au curseur, le choix devient une pastille.
function linkSuggestion(name, char, source, bridge) {
  return Extension.create({
    name,
    addProseMirrorPlugins() {
      return [Suggestion({
        editor: this.editor,
        char,
        pluginKey: new PluginKey(name),
        allowSpaces: false,
        items: ({ query }) => source.current(char, query),
        command: ({ editor, range, props }) => {
          if (props.kind === "block") { props.run(editor.chain().focus().deleteRange(range)).run(); return; }
          if (props.kind === "tag") { editor.chain().focus().insertContentAt(range, `#${props.id} `).run(); return; }
          editor.chain().focus().insertContentAt(range, [{ type: "text", text: props.label, marks: [{ type: "link", attrs: { href: internalHref(props.kind, props.id) } }] }, { type: "text", text: " " }]).run();
        },
        render: () => ({
          onStart: (props) => bridge.current.show(props, char),
          onUpdate: (props) => bridge.current.show(props, char),
          onExit: () => bridge.current.hide(),
          onKeyDown: ({ event }) => bridge.current.key(event),
        }),
      })];
    },
  });
}

function SuggestionList({ state, onPick, active, setActive }) {
  const rect = state.rect?.();
  if (!rect || !state.items.length) return null;
  // Sous le curseur s'il reste de la place au-dessus du clavier et de la barre, sinon au-dessus.
  const viewport = window.visualViewport;
  const bottom = (viewport ? viewport.offsetTop + viewport.height : window.innerHeight) - 60;
  const room = bottom - rect.bottom;
  const style = { left: Math.max(8, Math.min(rect.left, window.innerWidth - 308)), ...(room >= 180 || room >= rect.top ? { top: rect.bottom + 6, maxHeight: Math.max(120, room - 6) } : { bottom: window.innerHeight - rect.top + 6, maxHeight: Math.max(120, rect.top - (viewport?.offsetTop || 0) - 12) }) };
  return <div className="nyn-suggest" role="listbox" aria-label={state.char === "@" ? tr("Fils et notes") : state.char === "/" ? tr("Blocs et tâches") : tr("Étiquettes et tâches")} style={style} onMouseDown={(event) => event.preventDefault()}>
    <p className="nyn-suggest-head">{state.char === "@" ? tr("Lier un fil ou une note") : state.char === "/" ? tr("Blocs et tâches") : tr("Étiquettes et tâches")}</p>
    {state.items.map((item, index) => <button type="button" role="option" key={`${item.kind}-${item.id}`} aria-selected={index === active} onMouseEnter={() => setActive(index)} onClick={() => onPick(item)}>
      <AppIcon name={KIND_ICON[item.kind] || (item.kind === "tag" ? "tag" : "note")} size={14}/><span>{item.label}</span>{item.detail && <small>{item.detail}</small>}
    </button>)}
  </div>;
}

const TOOLS = [
  { id: "bold", label: "Gras", glyph: <b>B</b>, run: (chain) => chain.toggleBold(), active: (editor) => editor.isActive("bold") },
  { id: "italic", label: "Italique", glyph: <i>I</i>, run: (chain) => chain.toggleItalic(), active: (editor) => editor.isActive("italic") },
  { id: "heading", label: "Titre de section", glyph: "H", run: (chain) => chain.toggleHeading({ level: 2 }), active: (editor) => editor.isActive("heading") },
  { id: "bullet", label: "Liste", glyph: "•", run: (chain) => chain.toggleBulletList(), active: (editor) => editor.isActive("bulletList") },
  { id: "task", label: "Case à cocher", glyph: "☐", run: (chain) => chain.toggleTaskList(), active: (editor) => editor.isActive("taskList") },
];
const MORE_TOOLS = [
  { id: "quote", label: "Citation", glyph: "❝", run: (chain) => chain.toggleBlockquote(), active: (editor) => editor.isActive("blockquote") },
  { id: "code", label: "Code", glyph: "</>", run: (chain) => chain.toggleCodeBlock(), active: (editor) => editor.isActive("codeBlock") },
  { id: "table", label: "Tableau", icon: "board", run: (chain) => chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }), active: (editor) => editor.isActive("table") },
];
const BLOCKS = [
  { id: "heading", label: "Titre de section", run: (chain) => chain.toggleHeading({ level: 2 }) },
  { id: "bullet", label: "Liste", run: (chain) => chain.toggleBulletList() },
  { id: "task", label: "Case à cocher", run: (chain) => chain.toggleTaskList() },
  { id: "quote", label: "Citation", run: (chain) => chain.toggleBlockquote() },
  { id: "code", label: "Code", run: (chain) => chain.toggleCodeBlock() },
  { id: "table", label: "Tableau", run: (chain) => chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }) },
  { id: "callout", label: "Encadré", run: (chain) => chain.setCallout({ kind: "note" }) },
];

// Barre de mise en forme : au-dessus du clavier au téléphone, en tête du corps au bureau. Ne prend jamais le focus.
function Toolbar({ editor, onLink, onImage, onFile }) {
  const [more, setMore] = useState(false);
  const moreButton = useRef(null);
  const menu = useRef(null);
  useEffect(() => {
    if (!more) return undefined;
    const dismiss = (event) => { if (event.key === "Escape" || (event.type === "pointerdown" && !menu.current?.contains(event.target) && !moreButton.current?.contains(event.target))) setMore(false); };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    return () => { document.removeEventListener("pointerdown", dismiss); document.removeEventListener("keydown", dismiss); };
  }, [more]);
  const rect = moreButton.current?.getBoundingClientRect();
  const active = useEditorState({ editor, selector: ({ editor: current }) => Object.fromEntries([...TOOLS, ...MORE_TOOLS].map((tool) => [tool.id, tool.active(current)])) });
  const keep = (event) => event.preventDefault();
  const button = (tool) => <button type="button" key={tool.id} aria-label={tr(tool.label)} title={tr(tool.label)} aria-pressed={Boolean(active?.[tool.id])} onPointerDown={keep} onMouseDown={keep} onClick={() => tool.run(editor.chain().focus()).run()}>{tool.icon ? <AppIcon name={tool.icon} size={14}/> : tool.glyph}</button>;
  return <div className="nyn-toolbar nyn-rtoolbar" role="toolbar" aria-label={tr("Mise en forme")}>
    {TOOLS.map(button)}
    <span className="nyn-toolbar-sep"/>
    <button type="button" className="nyn-link-btn" aria-label={tr("Lier un fil, une tâche…")} title={tr("Lier un fil, une tâche… (ou tapez @ et #)")} onPointerDown={keep} onMouseDown={keep} onClick={onLink}><AppIcon name="share" size={13}/><span>{tr("Lier")}</span></button>
    <button type="button" className="nyn-tool-icon" aria-label={tr("Insérer une image")} title={tr("Insérer une image")} onPointerDown={keep} onMouseDown={keep} onClick={onImage}><AppIcon name="image" size={14}/></button>
    <span className="nyn-toolbar-sep"/>
    {MORE_TOOLS.map(button)}
    <button type="button" aria-label={tr("Surligner")} title={tr("Surligner")} onPointerDown={keep} onClick={() => editor.chain().focus().toggleHighlight().run()}>◩</button>
    <button ref={moreButton} type="button" aria-label={tr("Plus de mise en forme")} aria-haspopup="menu" aria-expanded={more} onPointerDown={keep} onClick={() => setMore((value) => !value)}>⋯</button>
    {more && rect && createPortal(<div ref={menu} className="nyn-format-menu" role="menu" aria-label={tr("Plus de mise en forme")} style={{ left: Math.max(8, Math.min(rect.right - 220, window.innerWidth - 228)), ...(rect.bottom + 320 < window.innerHeight ? { top: rect.bottom + 4 } : { bottom: window.innerHeight - rect.top + 4 }) }}>
      {BLOCKS.map((tool) => <button type="button" role="menuitem" key={tool.id} onPointerDown={keep} onClick={() => { tool.run(editor.chain().focus()).run(); setMore(false); }}>{tr(tool.label)}</button>)}
    </div>, document.body)}
    <button type="button" className="nyn-tool-icon" aria-label={tr("Joindre un fichier")} title={tr("Joindre un fichier (ou collez, glissez-déposez)")} onPointerDown={keep} onMouseDown={keep} onClick={onFile}><AppIcon name="paperclip" size={14}/></button>
  </div>;
}

const RichEditorInner = forwardRef(function RichEditor({ value, onChange, placeholder, onOpenLink, sessions, notes, loadTodos, onFiles, onLinkRequest, onImage, onFile, onReady }, ref) {
  const last = useRef(value);
  const props = useRef({});
  props.current = { onChange, onOpenLink, onFiles, sessions, notes, loadTodos };
  const [suggest, setSuggest] = useState(null);
  const [active, setActive] = useState(0);
  const suggestRef = useRef({ state: null, active: 0 });
  suggestRef.current.active = active;
  const bridge = useRef(null);
  bridge.current = {
    show: (state, char) => { suggestRef.current.state = { ...state, char }; setSuggest({ items: state.items, rect: state.clientRect, command: state.command, char }); },
    hide: () => { suggestRef.current.state = null; setSuggest(null); },
    key: (event) => {
      const state = suggestRef.current.state;
      if (!state?.items?.length) return false;
      if (event.key === "Escape") { setSuggest(null); suggestRef.current.state = null; return true; }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") { setActive((index) => (index + (event.key === "ArrowDown" ? 1 : -1) + state.items.length) % state.items.length); return true; }
      if (event.key === "Enter" || event.key === "Tab") { const item = state.items[suggestRef.current.active] || state.items[0]; if (item) state.command(item); return true; }
      return false;
    },
  };
  useEffect(() => setActive(0), [suggest?.items]);
  const source = useRef(null);
  source.current = async (char, query) => {
    const needle = query.trim().toLowerCase();
    const match = (item) => !needle || `${item.label} ${item.detail}`.toLowerCase().includes(needle);
    if (char === "@") {
      const sessionsList = (props.current.sessions || []).map((session) => ({ kind: "session", id: session.id, label: linkLabel(session.name), detail: session.project?.name || "" }));
      const notesList = (props.current.notes || []).map((note) => ({ kind: "note", id: note.id, label: linkLabel(note.title || tr("Sans titre")), detail: tr("Note") }));
      return [...sessionsList.filter(match).slice(0, 8), ...notesList.filter(match).slice(0, 3)];
    }
    const todos = await props.current.loadTodos();
    const tasks = todos.filter((todo) => todo.status !== "done").map((todo) => ({ kind: "todo", id: todo.id, label: linkLabel(todo.text), detail: todo.ref || "" })).filter(match).slice(0, 10);
    if (char === "/") return [...BLOCKS.map((block) => ({ ...block, kind: "block", label: tr(block.label), detail: "" })).filter(match), ...tasks];
    const tags = [...new Set((props.current.notes || []).flatMap((note) => note.tags || []))].map((tag) => ({ kind: "tag", id: tag, label: `#${tag}`, detail: "" })).filter(match).slice(0, 10);
    return [...tags, ...tasks];
  };
  const extensions = useMemo(() => [
    StarterKit.configure(STARTER),
    NoteLink.configure({ openOnClick: false, autolink: true, linkOnPaste: true, HTMLAttributes: { target: "_blank", rel: "noopener noreferrer" }, isAllowedUri: (url, context) => Boolean(internalTarget(url) || isNoteFile(url) || context.defaultValidate(url)) }),
    NoteImage,
    TaskList,
    TaskItem.configure({ nested: true, a11y: { checkboxLabel: (node, checked) => (checked ? tr("Décocher « {0} »", node.textContent || tr("Case vide")) : tr("Cocher « {0} »", node.textContent || tr("Case vide"))) } }),
    TableKit.configure({ table: { resizable: false } }),
    ...OBSIDIAN_EXTENSIONS.map((extension) => extension.name === "callout" ? VisualCallout : extension),
    Placeholder.configure({ placeholder }),
    Markdown,
    linkSuggestion("mentionAgent", "@", source, bridge),
    linkSuggestion("mentionTask", "#", source, bridge),
    linkSuggestion("mentionTaskSlash", "/", source, bridge),
  ], []); // eslint-disable-line react-hooks/exhaustive-deps
  const editor = useEditor({
    extensions,
    content: value,
    contentType: "markdown",
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: { class: "nyn-markdown nyn-rich-doc", role: "textbox", "aria-multiline": "true", "aria-label": tr("Contenu"), spellcheck: "true" },
      handleDOMEvents: {
        click: (view, event) => {
          const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
          if (!anchor) return false;
          const target = internalTarget(anchor.getAttribute("href"));
          event.preventDefault();
          if (target) { props.current.onOpenLink?.(target); return true; }
          if ((event.ctrlKey || event.metaKey) && !isNoteFile(anchor.getAttribute("href"))) window.open(anchor.href, "_blank", "noopener");
          return true;
        },
      },
      handlePaste: (view, event) => {
        const data = event.clipboardData;
        const files = [...(data?.files || [])];
        if (!files.length || (data.getData("text/plain") && !files.every((file) => /^image\//.test(file.type)))) return false;
        event.preventDefault();
        props.current.onFiles?.(files);
        return true;
      },
      handleDrop: (view, event) => {
        const files = [...(event.dataTransfer?.files || [])];
        if (!files.length) return false;
        event.preventDefault();
        const spot = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (spot) view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(spot.pos))));
        props.current.onFiles?.(files);
        return true;
      },
    },
    onUpdate: ({ editor: current }) => {
      const markdown = tidyObsidianMarkdown(current.getMarkdown());
      last.current = markdown;
      props.current.onChange(markdown);
    },
  });

  // Changement venu d'ailleurs (envoi de fichier terminé, version d'un autre, Markdown brut) : on recharge sans renvoyer.
  useEffect(() => {
    if (!editor || value === last.current) return;
    const { from } = editor.state.selection;
    last.current = value;
    editor.commands.setContent(value, { contentType: "markdown", emitUpdate: false });
    try { editor.commands.setTextSelection(Math.min(from, editor.state.doc.content.size - 1)); } catch {}
  }, [value, editor]);

  const ready = useRef(onReady);
  ready.current = onReady;
  useEffect(() => { if (editor) requestAnimationFrame(() => ready.current?.()); }, [editor]);

  useImperativeHandle(ref, () => ({
    focus: (where = "end") => editor?.commands.focus(where),
    insertLink: (label, href) => {
      if (!editor) return;
      const { $from } = editor.state.selection;
      const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 1), $from.parentOffset, "", " ");
      const lead = before && !/\s/.test(before) ? [{ type: "text", text: " " }] : [];
      editor.chain().focus().insertContent([...lead, { type: "text", text: linkLabel(label), marks: [{ type: "link", attrs: { href } }] }, { type: "text", text: " " }]).run();
    },
    insertMarkdown: (markdown) => editor?.chain().focus().insertContent(markdown, { contentType: "markdown" }).run(),
    get editor() { return editor; },
  }), [editor]);

  if (!editor) return null;
  return <div className="nyn-rich">
    <Toolbar editor={editor} onLink={onLinkRequest} onImage={onImage} onFile={onFile}/>
    <EditorContent editor={editor} className="nyn-rich-body"/>
    {suggest && <SuggestionList state={suggest} active={active} setActive={setActive} onPick={(item) => suggest.command(item)}/>}
  </div>;
});

// Ne jamais ouvrir dans Tiptap une syntaxe qu'il ne peut pas réécrire fidèlement.
const RichEditor = forwardRef(function SafeRichEditor(props, ref) {
  const [source, setSource] = useState(() => !markdownFidelity(props.value).faithful);
  const previous = useRef(props.value);
  useEffect(() => {
    if (props.value !== previous.current && !markdownFidelity(props.value).faithful) setSource(true);
    previous.current = props.value;
  }, [props.value]);
  if (source) return <div className="nyn-source-fallback">
    <p role="status">{tr("Cette note contient du Markdown qui ne peut pas être conservé fidèlement dans l'éditeur visuel. Modifiez sa source pour éviter toute perte.")}</p>
    <textarea value={props.value} onChange={(event) => props.onChange(event.target.value)} aria-label={tr("Contenu")} spellCheck />
    <button type="button" onClick={() => { if (markdownFidelity(props.value).faithful) setSource(false); }}>{tr("Éditeur visuel")}</button>
  </div>;
  return <RichEditorInner {...props} ref={ref} onChange={(value) => { previous.current = value; props.onChange(value); }}/>;
});

export default RichEditor;
