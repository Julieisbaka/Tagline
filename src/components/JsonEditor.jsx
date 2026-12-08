import { json } from '@codemirror/lang-json';
import { codeFolding, indentUnit } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import CodeMirror from '@uiw/react-codemirror';
import { useMemo } from 'react';
import { editorHighlighting, settingsCodeMirrorTheme } from '../lib/editor/editorExtensions.js';

const extensions = [json(), editorHighlighting, settingsCodeMirrorTheme, EditorView.lineWrapping];

export default function JsonEditor({ label, settings, ...props }) {
  const labeled = useMemo(
    () => [
      ...extensions,
      ...(settings
        ? [
            EditorState.tabSize.of(settings.sourceTabSize),
            indentUnit.of(
              settings.sourceIndentWithTabs ? '\t' : ' '.repeat(settings.sourceTabSize)
            ),
            ...(settings.sourceCodeFolding ? [codeFolding()] : []),
          ]
        : []),
      EditorView.contentAttributes.of({
        'aria-label': label,
        'aria-multiline': 'true',
        spellcheck: 'false',
      }),
    ],
    [label, settings]
  );
  return (
    <CodeMirror
      {...props}
      extensions={labeled}
      theme='none'
      basicSetup={{
        highlightActiveLine: false,
        highlightActiveLineGutter: false,
        ...(settings
          ? {
              highlightSelectionMatches: settings.sourceSelectionMatches,
              bracketMatching: settings.sourceBracketMatching,
              closeBrackets: settings.sourceCloseBrackets,
              closeBracketsKeymap: settings.sourceCloseBrackets,
              foldGutter: settings.sourceCodeFolding,
              foldKeymap: settings.sourceCodeFolding,
            }
          : {}),
      }}
    />
  );
}
