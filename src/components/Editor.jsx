import { autocompletion } from '@codemirror/autocomplete';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { codeFolding, indentUnit } from '@codemirror/language';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { EditorSelection, EditorState, Prec } from '@codemirror/state';
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import CodeMirror from '@uiw/react-codemirror';
import { Editor as TiptapEditor } from '@tiptap/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createCodeMirrorFindReplacePanel } from '../lib/editor/codeMirrorFindReplace.js';
import { detectCards } from '../lib/evidence/cardDetection.js';
import {
  clearFormatting,
  debateDecorations,
  extensionDiagnostics,
  extensionDiagnosticsEffect,
  editorTheme,
  linkAt,
  setHeading,
  toggleWrap,
} from '../lib/editor/editorExtensions.js';
import { applicationEvents } from '../lib/extensions/extensionCapabilities.js';
import { useI18n } from '../lib/i18n/i18n.js';
import { binding, editorBinding, KEYBINDINGS } from '../lib/commands/keybindings.js';
import { draggedNoteLink, draggedNotePath, hasNoteDrag } from '../lib/vault/noteDrag.js';
import { smartPasteMarkdown } from '../lib/editor/smartPaste.js';
import { visualExtensions } from '../lib/editor/visualExtensions.js';
import EditorLinkForm from './EditorLinkForm.jsx';
import EditorToolbar from './EditorToolbar.jsx';

const SOURCE_ACTIONS = {
  pocket: setHeading(1),
  hat: setHeading(2),
  block: setHeading(3),
  tag: setHeading(4),
  'mark-card': (view) => {
    const { from, to } = view.state.selection.main;
    if (from === to) {
      return false;
    }
    const start = view.state.doc.lineAt(from).from;
    const end = view.state.doc.lineAt(to > from ? to - 1 : to).to;
    const text = view.state.doc.toString();
    if (
      /<!-- card:(?:start|end) -->/.test(text.slice(start, end)) ||
      detectCards(text).some(
        (card) => card.explicit && start < card.endOffset && end > card.startOffset
      )
    ) {
      return false;
    }
    view.dispatch({
      changes: [
        { from: start, insert: '<!-- card:start -->\n' },
        { from: end, insert: '\n<!-- card:end -->' },
      ],
    });
    return true;
  },
  cite: toggleWrap('**'),
  bold: toggleWrap('**'),
  italic: toggleWrap('*'),
  underline: toggleWrap('++'),
  'underline-alt': toggleWrap('++'),
  emphasis: toggleWrap('**++', '++**'),
  highlight: toggleWrap('=='),
  'clear-format': clearFormatting,
};

export default function Editor({
  value,
  onChange,
  noteNames,
  notePaths,
  notify,
  onOpenLink,
  onSendCard,
  onCursor,
  viewRef,
  keybindings,
  settings,
  jump,
}) {
  const { t } = useI18n();
  const ownViewRef = useRef(null);
  const [view, setView] = useState(null);
  const [linkOpen, setLinkOpen] = useState(false);
  // Keep callbacks in a ref so extensions stay stable across renders.
  const cb = useRef({});
  cb.current = { noteNames, notePaths, notify, onOpenLink, onSendCard, onCursor, t };
  useEffect(() => {
    if (!view || jump?.line == null) {
      return;
    }
    const line = view.state.doc.line(Math.min(jump.line + 1, view.state.doc.lines));
    view.dispatch({
      selection: EditorSelection.cursor(line.from),
      effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 40 }),
    });
    view.focus();
  }, [jump, view]);

  useEffect(() => {
    if (!view) {
      return;
    }
    const diagnostics = new Map();
    const update = (event) => {
      diagnostics.set(
        event.detail.extensionId,
        event.detail.diagnostics.map((item) => ({ ...item, extensionId: event.detail.extensionId }))
      );
      view.dispatch({ effects: extensionDiagnosticsEffect.of([...diagnostics.values()].flat()) });
    };
    window.addEventListener('tagline-extension-diagnostics', update);
    return () => window.removeEventListener('tagline-extension-diagnostics', update);
  }, [view]);

  const extensions = useMemo(() => {
    const wikiComplete = (ctx) => {
      const m = ctx.matchBefore(/\[\[[^\]\n]*/);
      if (!m) {
        return null;
      }
      return {
        from: m.from + 2,
        options: cb.current.noteNames.map((n) => ({ label: n, apply: `${n}]]`, type: 'text' })),
        validFor: /^[^\]\n]*$/,
      };
    };

    const actions = {
      find: openSearchPanel,
      'send-card': (view) => {
        const { from, to, head } = view.state.selection.main;
        cb.current.onSendCard(head, view.state.sliceDoc(from, to));
      },
      ...SOURCE_ACTIONS,
    };
    const debateKeys = Prec.highest(
      keymap.of(
        KEYBINDINGS.filter((item) => item.scope === 'editor' && binding(item.id, keybindings)).map(
          (item) => ({
            key: editorBinding(binding(item.id, keybindings)),
            run: actions[item.id],
          })
        )
      )
    );

    return [
      search({ top: true, createPanel: createCodeMirrorFindReplacePanel }),
      keymap.of(searchKeymap.filter((item) => item.key !== 'Mod-f')),
      markdown({ base: markdownLanguage, codeLanguages: languages }),
      EditorState.tabSize.of(settings.sourceTabSize),
      indentUnit.of(settings.sourceIndentWithTabs ? '\t' : ' '.repeat(settings.sourceTabSize)),
      ...(settings.sourceCodeFolding ? [codeFolding()] : []),
      ...(settings.sourceLineNumbers ? [lineNumbers()] : []),
      ...(settings.sourceLineWrapping ? [EditorView.lineWrapping] : []),
      ...(settings.sourceActiveLine ? [highlightActiveLine()] : []),
      ...(settings.sourceActiveLine && settings.sourceLineNumbers
        ? [highlightActiveLineGutter()]
        : []),
      ...(settings.sourceAutocomplete ? [autocompletion({ override: [wikiComplete] })] : []),
      debateKeys,
      keymap.of({
        key: editorBinding(binding('send-card', keybindings)),
        run: actions['send-card'],
      }),
      ...debateDecorations,
      extensionDiagnostics,
      ...editorTheme,
      EditorView.contentAttributes.of({
        'aria-label': t('Source note editor'),
        'aria-multiline': 'true',
        spellcheck: String(settings.sourceSpellcheck !== false),
      }),
      ...(settings.sourceActiveLine
        ? [EditorView.theme({ '.cm-activeLine': { backgroundColor: 'var(--bg-hover)' } })]
        : []),
      EditorView.domEventHandlers({
        paste(event, view) {
          const plain = event.clipboardData?.getData('text/plain');
          if (!plain) {
            return false;
          }
          const html = event.clipboardData.getData('text/html');
          let text = plain;
          if (html) {
            let editor;
            try {
              editor = new TiptapEditor({
                element: null,
                extensions: visualExtensions(),
                content: html,
              });
              const normalized = (value) => value.replace(/\s+/g, ' ').trim();
              if (
                normalized(editor.state.doc.textBetween(0, editor.state.doc.content.size, '\n')) ===
                normalized(plain)
              ) {
                text = editor.getMarkdown();
              }
            } catch {
              // Fall back to the original plain text if HTML cannot be represented safely.
            } finally {
              editor?.destroy();
            }
          }
          const structured = smartPasteMarkdown(text);
          const { from, to } = view.state.selection.main;
          if (structured !== text) {
            text = structured;
            if (from > 0 && view.state.doc.sliceString(from - 1, from) !== '\n') {
              text = '\n\n' + text;
            }
            if (to < view.state.doc.length && view.state.doc.sliceString(to, to + 1) !== '\n') {
              text += '\n\n';
            }
          }
          if (text === plain) {
            return false;
          }
          event.preventDefault();
          view.dispatch({
            changes: { from, to, insert: text },
            selection: { anchor: from + text.length },
            userEvent: 'input.paste',
            scrollIntoView: true,
          });
          return true;
        },
        dragover(e) {
          if (!hasNoteDrag(e.dataTransfer)) {
            return false;
          }
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          return true;
        },
        drop(e, view) {
          const path = draggedNotePath(e.dataTransfer, cb.current.notePaths);
          if (!path) {
            return false;
          }
          e.preventDefault();
          const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
          if (pos == null) {
            cb.current.notify(cb.current.t('Could not insert a link at the drop position.'));
            return true;
          }
          let text;
          try {
            text = draggedNoteLink(path);
          } catch (error) {
            cb.current.notify(cb.current.t(error.message));
            return true;
          }
          view.dispatch({
            changes: { from: pos, insert: text },
            selection: { anchor: pos + text.length },
          });
          view.focus();
          return true;
        },
        mousedown(e, view) {
          if (!(e.ctrlKey || e.metaKey)) {
            return false;
          }
          const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
          const link = pos != null && linkAt(view.state, pos);
          if (!link) {
            return false;
          }
          e.preventDefault();
          cb.current.onOpenLink?.(link.target, link.heading, e.shiftKey);
          return true;
        },
      }),
      EditorView.updateListener.of((u) => {
        if (u.selectionSet || u.docChanged) {
          cb.current.onCursor?.(u.state.selection.main.head);
        }
        if (u.selectionSet) {
          const { from, to } = u.state.selection.main;
          applicationEvents.emit('editor.selectionChanged', {
            mode: 'edit',
            selection: { from, to },
          });
        }
      }),
    ];
  }, [
    keybindings,
    settings.sourceActiveLine,
    settings.sourceAutocomplete,
    settings.sourceLineNumbers,
    settings.sourceLineWrapping,
    settings.sourceTabSize,
    settings.sourceIndentWithTabs,
    settings.sourceCodeFolding,
    settings.sourceSpellcheck,
    t,
  ]);

  const run = (command) => () => {
    const view = ownViewRef.current;
    if (!view || view.destroyed) {
      return;
    }
    if (command(view) === false && command === SOURCE_ACTIONS['mark-card']) {
      notify(t('Select content outside existing card markers.'));
    }
    view.focus();
  };
  return (
    <div className='source-editor'>
      {settings.visualToolbar && (
        <EditorToolbar
          keybindings={keybindings}
          active={{ link: linkOpen }}
          actions={{
            ...Object.fromEntries(
              Object.entries(SOURCE_ACTIONS).map(([id, action]) => [id, run(action)])
            ),
            link: () => setLinkOpen((open) => !open),
            find: () => {
              const view = ownViewRef.current;
              if (view && !view.destroyed) {
                openSearchPanel(view);
              }
            },
            'send-card': () => {
              const view = ownViewRef.current;
              if (!view || view.destroyed) {
                return;
              }
              const { from, to, head } = view.state.selection.main;
              onSendCard(head, view.state.sliceDoc(from, to));
            },
          }}
        />
      )}
      {linkOpen && (
        <EditorLinkForm
          noteNames={noteNames}
          onClose={() => {
            setLinkOpen(false);
            ownViewRef.current?.focus();
          }}
          onInsert={(target) => {
            const view = ownViewRef.current;
            const { from, to } = view.state.selection.main;
            const text = `[[${target}]]`;
            view.dispatch({
              changes: { from, to, insert: text },
              selection: { anchor: from + text.length },
            });
            setLinkOpen(false);
            view.focus();
          }}
        />
      )}
      <CodeMirror
        className='editor'
        value={value}
        onChange={onChange}
        extensions={extensions}
        theme='none'
        basicSetup={{
          highlightSelectionMatches: settings.sourceSelectionMatches,
          lineNumbers: false,
          foldGutter: settings.sourceCodeFolding,
          foldKeymap: settings.sourceCodeFolding,
          bracketMatching: settings.sourceBracketMatching,
          closeBrackets: settings.sourceCloseBrackets,
          closeBracketsKeymap: settings.sourceCloseBrackets,
          highlightActiveLine: false,
          highlightActiveLineGutter: false,
          autocompletion: false,
          searchKeymap: false,
        }}
        onCreateEditor={(view) => {
          ownViewRef.current = view;
          setView(view);
          if (viewRef) {
            viewRef.current = view;
          }
          applicationEvents.emit('editor.ready', { mode: 'edit' });
        }}
        height='100%'
        autoFocus
      />
    </div>
  );
}
