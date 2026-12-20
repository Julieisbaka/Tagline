const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('flow cells commit on blur as one edit instead of per keystroke', async () => {
  const source = await fs.readFile(
    path.join(root, 'src', 'components', 'flow-editor', 'FlowGrid.jsx'),
    'utf8'
  );
  assert.match(source, /function FlowCellEditor\(/);
  assert.match(source, /useDraft\(value, onCommit\)/);
  assert.match(source, /onCommit=\{\(text\) => setCell\(r, c, text\)\}/);
  assert.doesNotMatch(source, /setCell\(r, c, e\.target\.value\)/);
  assert.match(source, /onCommit=\{\(name\) => renameColumn\(c, name\)\}/);
  assert.doesNotMatch(source, /renameColumn\(c, e\.target\.value\)/);
});

test('blank column names do not take the negative side color', async () => {
  const source = await fs.readFile(
    path.join(root, 'src', 'components', 'flow-editor', 'FlowGrid.jsx'),
    'utf8'
  );
  assert.match(source, /if \(!col\.trim\(\)\) \{\s*return 'none';/);
});

test('switching sheets remounts the grid so the cursor resets', async () => {
  const source = await fs.readFile(
    path.join(root, 'src', 'components', 'flow-editor', 'FlowEditor.jsx'),
    'utf8'
  );
  assert.match(source, /<FlowGrid\s+key=\{idx\}/);
});

test('Ctrl+Enter adds a row on preview cells and focuses the new cell for editing', async () => {
  const editor = await fs.readFile(
    path.join(root, 'src', 'components', 'flow-editor', 'FlowEditor.jsx'),
    'utf8'
  );
  const grid = await fs.readFile(
    path.join(root, 'src', 'components', 'flow-editor', 'FlowGrid.jsx'),
    'utf8'
  );
  assert.doesNotMatch(grid, /if \(!isEditing && \(e\.key === 'Enter' \|\| e\.key === 'F2'\)\)/);
  assert.match(grid, /!isEditing && !rowShortcut && \(e\.key === 'Enter' \|\| e\.key === 'F2'\)/);
  assert.match(grid, /matchesBinding\(e, binding\('flow-row', keybindings\)\)/);
  assert.match(editor, /focusCellRef\.current\?\.\(row, column\);/);
  assert.match(editor, /<FlowGrid\s+key=\{idx\}/);
});

test('cell measurement preserves the scroll position of long flows', async () => {
  const grid = await fs.readFile(
    path.join(root, 'src', 'components', 'flow-editor', 'FlowGrid.jsx'),
    'utf8'
  );
  const css = await fs.readFile(path.join(root, 'src', 'styles', 'widgets', 'flow.css'), 'utf8');
  assert.match(grid, /scrollTop = scroller\?.scrollTop \?\? 0/);
  assert.match(grid, /scroller\.scrollTop = scrollTop;/);
  assert.match(grid, /rowSizeSignatureRef\.current/);
  assert.match(css, /\.flow-grid-wrap\s*\{[^}]*overflow-anchor: none;/s);
});

test('dropping a file tree note into a flow cell inserts a card link', async () => {
  const grid = await fs.readFile(
    path.join(root, 'src', 'components', 'flow-editor', 'FlowGrid.jsx'),
    'utf8'
  );
  const editor = await fs.readFile(
    path.join(root, 'src', 'components', 'flow-editor', 'FlowEditor.jsx'),
    'utf8'
  );
  assert.match(grid, /import \{ hasNoteDrag \} from '\.\.\/\.\.\/lib\/vault\/noteDrag\.js'/);
  assert.match(grid, /onDragOver=\{\(event\) => onCellDragOver\(event, r, c\)\}/);
  assert.match(grid, /onDrop=\{\(event\) => onCellDrop\(event, r, c\)\}/);
  assert.match(grid, /cell-drop-target/);
  assert.match(editor, /draggedNotePath\(dataTransfer, notePaths \|\| \[\]\)/);
  assert.match(editor, /linkCardInCell\(target\.rows\[row\]\[column\], path\)/);
  assert.match(editor, /insertFileLink,/);
});

test('undo and redo commit pending cell drafts first', async () => {
  const source = await fs.readFile(
    path.join(root, 'src', 'components', 'flow-editor', 'FlowEditor.jsx'),
    'utf8'
  );
  assert.match(
    source,
    /const undoFlow = \(\) => \{\s*if \(!flushSync\(\(\) => flushPendingEdits\(\)\)\)/
  );
  assert.match(
    source,
    /const redoFlow = \(\) => \{\s*if \(!flushSync\(\(\) => flushPendingEdits\(\)\)\)/
  );
});

test('removing the last flow row is guarded and the controls show it', async () => {
  const { canRemoveRow } = await import('../src/lib/flow/flowRows.js');
  assert.equal(canRemoveRow(0), false);
  assert.equal(canRemoveRow(1), false, 'the only argument row must be kept');
  assert.equal(canRemoveRow(2), true);
  assert.equal(canRemoveRow(10), true);

  const editor = await fs.readFile(
    path.join(root, 'src', 'components', 'flow-editor', 'FlowEditor.jsx'),
    'utf8'
  );
  const grid = await fs.readFile(
    path.join(root, 'src', 'components', 'flow-editor', 'FlowGrid.jsx'),
    'utf8'
  );
  assert.match(editor, /if \(!canRemoveRow\(sheet\.rows\.length\)\)/);
  assert.match(grid, /disabled=\{!canRemoveRow\(sheet\.rows\.length\)\}/);
  assert.match(grid, /\.\.\.\(canRemoveRow\(sheet\.rows\.length\)/);
});
