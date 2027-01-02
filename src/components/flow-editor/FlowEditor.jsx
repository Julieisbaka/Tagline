import { redo as redoEditor, undo as undoEditor } from '@codemirror/commands';
import { flushSync } from 'react-dom';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  EMPTY_FLOW,
  FLOW_VERSION,
  flowColumns,
  parseFlow as parseFlowData,
} from '../../../electron/flow.mjs';
import {
  cellBounds,
  copyFlowCells,
  parseFlowCells,
  pasteFlowCells,
} from '../../lib/flow/flowCells.js';
import { canRemoveRow } from '../../lib/flow/flowRows.js';
import { canLinkCard, linkCardInCell } from '../../lib/flow/flowCardLinks.js';
import { useI18n } from '../../lib/i18n/i18n.js';
import { binding, displayBinding, matchesBinding } from '../../lib/commands/keybindings.js';
import { draggedNotePath } from '../../lib/vault/noteDrag.js';
import { flushPendingEdits } from '../../lib/vault/pendingEdits.js';
import { useConfirm } from '../dialogs/ConfirmProvider.jsx';
import ContextMenu from '../dialogs/ContextMenu.jsx';
import ModalBackdrop from '../dialogs/ModalBackdrop.jsx';
import FlowGrid from './FlowGrid.jsx';
import FlowSheetTabs from './FlowSheetTabs.jsx';
import JsonEditor from '../JsonEditor.jsx';
import JsonRecovery from '../JsonRecovery.jsx';

export { EMPTY_FLOW } from '../../../electron/flow.mjs';

export default function FlowEditor({
  path,
  content,
  mode,
  jump,
  notePaths,
  resolve,
  onOpenLink,
  onChange,
  onRestore,
  focusNewFlowRow = true,
  keybindings,
  settings,
  extensions,
}) {
  const { t } = useI18n();
  const confirm = useConfirm();
  const [forcedPath, setForcedPath] = useState(null);
  const parseFlow = (source) => parseFlowData(source, { allowUnsupported: forcedPath === path });
  const [active, setActive] = useState(0);
  const [reorderAnnouncement, setReorderAnnouncement] = useState('');
  const [renaming, setRenaming] = useState(null);
  const [menu, setMenu] = useState(null);
  const [cardTarget, setCardTarget] = useState(null);
  const [cardQuery, setCardQuery] = useState('');
  const flowRef = useRef(null);
  const menuEvent = useRef(null);
  const pendingMenu = useRef(null);
  const draggedSheet = useRef(null);
  const [sheetDropIndex, setSheetDropIndex] = useState(null);
  const gridRef = useRef(null);
  const focusCellRef = useRef(null);
  const sheetTabsRef = useRef(null);
  const pendingSheetFocus = useRef(null);
  const focusTarget = useRef(null);
  const [focusVersion, setFocusVersion] = useState(0);
  const [selection, setSelection] = useState(null);
  const keepSelection = useRef(false);
  const liveActions = useRef({});
  const sourceEditor = useRef(null);
  const flowHistory = useRef({ path, undo: [], redo: [], expected: content });
  const currentContent = useRef(content);
  if (flowHistory.current.path !== path) {
    flowHistory.current = { path, undo: [], redo: [], expected: content };
  }
  currentContent.current = content;
  const parsed = useMemo(() => {
    try {
      const data = parseFlowData(content || '{}', { allowUnsupported: forcedPath === path });
      return { data };
    } catch (e) {
      return { error: e.message };
    }
  }, [content, forcedPath, path]);
  const idx = useMemo(
    () => Math.min(active, (parsed.data?.sheets.length ?? 1) - 1),
    [active, parsed.data?.sheets.length]
  );
  const sheet = useMemo(() => parsed.data?.sheets[idx], [parsed.data?.sheets, idx]);
  // Restore tab focus after the remounted grid has run its own focus effect.
  useEffect(() => {
    const target = pendingSheetFocus.current;
    if (target && parsed.data?.sheets[target.index]?.name === target.name) {
      sheetTabsRef.current?.querySelectorAll('.flow-sheet-select')[target.index]?.focus();
      pendingSheetFocus.current = null;
    }
  }, [parsed.data?.sheets]);
  useEffect(() => {
    const history = flowHistory.current;
    if (history.expected === content) {
      history.expected = null;
      return;
    }
    history.undo = [];
    history.redo = [];
    history.expected = null;
  }, [path, content]);
  useEffect(() => {
    const action = (event) => liveActions.current[event.detail]?.();
    window.addEventListener('workspace-action', action);
    return () => window.removeEventListener('workspace-action', action);
  }, []);
  useLayoutEffect(() => {
    if (!focusTarget.current) {
      return;
    }
    const { row, column } = focusTarget.current;
    // Let the grid move its editing state to the target first, so the cell we
    // focus is an editable textarea rather than a read-only preview.
    focusCellRef.current?.(row, column);
    gridRef.current?.querySelector(`[data-row="${row}"][data-column="${column}"]`)?.focus();
    focusTarget.current = null;
  }, [sheet, focusVersion]);

  // A search result points at a synthetic line of the flow text. Map it back
  // to a real cell, switch to that sheet, and focus the cell once the grid
  // has remounted.
  useEffect(() => {
    if (!jump || jump.path !== path || !jump.cellMap) {
      return;
    }
    const cell = jump.cellMap[jump.line];
    if (!cell) {
      return;
    }
    setActive(cell.sheetIndex);
    focusTarget.current = { row: cell.row, column: cell.column };
    setFocusVersion((version) => version + 1);
  }, [jump, path]);
  const context = (e, items) => {
    const allowSpellcheck = e.target.matches('input, textarea');
    if (!allowSpellcheck) {
      e.preventDefault();
      e.stopPropagation();
    }
    menuEvent.current = e.nativeEvent;
    const contributed =
      extensions?.contextMenuItems('flow', {
        path,
        selection: selected ? { sheet: idx, bounds } : null,
        uri: `tagline://note/${encodeURIComponent(path)}`,
      }) || [];
    const nextMenu = {
      x: e.clientX,
      y: e.clientY,
      items: [...items, ...(contributed.length ? [{ separator: true }, ...contributed] : [])],
    };
    pendingMenu.current = allowSpellcheck ? nextMenu : null;
    setMenu(allowSpellcheck ? null : nextMenu);
  };
  useEffect(() => {
    const spellcheckMenu = (event) => {
      const { phase, sourceEvent, target, items = [], pending } = event.detail;
      if (
        menuEvent.current !== sourceEvent ||
        !pendingMenu.current ||
        !flowRef.current?.contains(target)
      ) {
        return;
      }
      event.preventDefault();
      if (phase === 'open') {
        setMenu({ ...pendingMenu.current });
        if (!pending) {
          pendingMenu.current = null;
        }
        return;
      }
      if (items.length) {
        setMenu((current) =>
          current && menuEvent.current === sourceEvent
            ? { ...current, items: [...items, { separator: true }, ...current.items] }
            : current
        );
      }
      pendingMenu.current = null;
    };
    window.addEventListener('flow-spellcheck-context', spellcheckMenu);
    return () => window.removeEventListener('flow-spellcheck-context', spellcheckMenu);
  }, []);
  const applyFlowContent = (next) => {
    flowHistory.current.expected = next;
    currentContent.current = next;
    onChange(next);
  };
  const saveFlowContent = (next) => {
    const history = flowHistory.current;
    const previous = currentContent.current;
    if (previous === next) {
      return;
    }
    history.undo.push({ content: previous, active });
    if (history.undo.length > 100) {
      history.undo.shift();
    }
    history.redo = [];
    applyFlowContent(next);
  };
  const focusFlowContentCell = (next, sheetIndex = active) => {
    const nextData = parseFlow(next);
    const sheet = nextData.sheets[Math.min(sheetIndex, nextData.sheets.length - 1)];
    if (!sheet?.rows.length || !sheet.columns.length) {
      return;
    }
    const focused = document.activeElement?.matches('.flow-grid textarea')
      ? document.activeElement.dataset
      : null;
    const row = Number(focused?.row ?? selection?.head.row ?? 0);
    const column = Number(focused?.column ?? selection?.head.column ?? 0);
    focusTarget.current = {
      row: Math.max(0, Math.min(sheet.rows.length - 1, row)),
      column: Math.max(0, Math.min(sheet.columns.length - 1, column)),
    };
  };
  const undoFlow = () => {
    if (!flushSync(() => flushPendingEdits())) {
      return;
    }
    const history = flowHistory.current;
    const previous = history.undo.pop();
    if (previous === undefined) {
      return;
    }
    history.redo.push({ content: currentContent.current, active });
    focusFlowContentCell(previous.content, previous.active);
    setActive(previous.active);
    setSelection(null);
    applyFlowContent(previous.content);
  };
  const redoFlow = () => {
    if (!flushSync(() => flushPendingEdits())) {
      return;
    }
    const history = flowHistory.current;
    const next = history.redo.pop();
    if (next === undefined) {
      return;
    }
    history.undo.push({ content: currentContent.current, active });
    if (history.undo.length > 100) {
      history.undo.shift();
    }
    focusFlowContentCell(next.content, next.active);
    setActive(next.active);
    setSelection(null);
    applyFlowContent(next.content);
  };
  const handleHistoryShortcut = (event) => {
    // The card picker's search input keeps its own native text undo.
    if (event.target.closest?.('.flow-card-picker')) {
      return;
    }
    if (matchesBinding(event, binding('flow-undo', keybindings))) {
      event.preventDefault();
      event.stopPropagation();
      if (mode === 'edit') {
        if (sourceEditor.current) {
          undoEditor(sourceEditor.current);
        }
      } else {
        undoFlow();
      }
    } else if (matchesBinding(event, binding('flow-redo', keybindings))) {
      event.preventDefault();
      event.stopPropagation();
      if (mode === 'edit') {
        if (sourceEditor.current) {
          redoEditor(sourceEditor.current);
        }
      } else {
        redoFlow();
      }
    }
  };

  liveActions.current = {};

  if (mode === 'edit') {
    return (
      <div className='flow' ref={flowRef} onKeyDownCapture={handleHistoryShortcut}>
        {parsed.error && (
          <div className='editor-notice' role='alert'>
            {parsed.error}
            {parsed.error === 'Unsupported flow version.' && (
              <button onClick={() => setForcedPath(path)}>{t('Load anyway')}</button>
            )}
            <JsonRecovery path={path} content={content} onRestore={onRestore} />
          </div>
        )}
        <JsonEditor
          className='canvas-json-editor'
          label={t('Flow JSON')}
          value={content}
          onChange={onChange}
          onCreateEditor={(view) => {
            sourceEditor.current = view;
          }}
          height='100%'
          settings={settings}
        />
      </div>
    );
  }

  if (parsed.error) {
    return (
      <div className='flow-error'>
        <p>{t('This flow file could not be parsed ({error}).', { error: parsed.error })}</p>
        {parsed.error === 'Unsupported flow version.' && (
          <button onClick={() => setForcedPath(path)}>{t('Load anyway')}</button>
        )}
        <JsonRecovery path={path} content={content} onRestore={onRestore} />
        <button
          onClick={async () => {
            if (
              await confirm({
                title: t('Reset flow'),
                message: t('Reset to an empty flow?'),
                confirmLabel: t('Reset flow'),
                tone: 'danger',
              })
            ) {
              onChange(EMPTY_FLOW);
            }
          }}
        >
          {t('Reset to an empty flow')}
        </button>
      </div>
    );
  }

  const { data } = parsed;
  const renameSheet = (index, name) => {
    if (!flushPendingEdits()) {
      return false;
    }
    const current = parseFlow(currentContent.current);
    const sheets = current.sheets.map((item, i) =>
      i === index ? { ...item, name: name || item.name } : item
    );
    saveFlowContent(JSON.stringify({ ...current, version: FLOW_VERSION, sheets }, null, 2));
    return true;
  };
  const reorderSheet = (from, to) => {
    if (!flushPendingEdits()) {
      return;
    }
    const data = parseFlow(currentContent.current);
    if (
      from === to ||
      from < 0 ||
      to < 0 ||
      from >= data.sheets.length ||
      to >= data.sheets.length
    ) {
      return;
    }
    const sheets = [...data.sheets];
    const [moved] = sheets.splice(from, 1);
    sheets.splice(to, 0, moved);
    saveFlowContent(JSON.stringify({ ...data, version: FLOW_VERSION, sheets }, null, 2));
    setActive(
      idx === from
        ? to
        : idx > from && idx <= to
          ? idx - 1
          : idx < from && idx >= to
            ? idx + 1
            : idx
    );
    setSelection(null);
    setReorderAnnouncement(t('Sheet reordered'));
  };

  const addSheet = (preset) => {
    if (!flushPendingEdits()) {
      return;
    }
    const data = parseFlow(currentContent.current);
    const columns = flowColumns(
      preset,
      data.sheets.some((item) => item.columns.includes('2NC') && item.columns.includes('1NR'))
    );
    const name = preset.startsWith('Off') ? 'Off-case' : preset.startsWith('CX') ? 'CX' : 'Case';
    const sheets = [...data.sheets, { name, columns, rows: [Array(columns.length).fill('')] }];
    saveFlowContent(JSON.stringify({ ...data, version: FLOW_VERSION, sheets }, null, 2));
    setActive(data.sheets.length);
    setSelection(null);
  };

  const removeSheet = async (i) => {
    if (!flushPendingEdits()) {
      return;
    }
    const data = parseFlow(currentContent.current);
    if (data.sheets.length === 1) {
      return;
    }
    if (
      !(await confirm({
        title: t('Delete sheet'),
        message: t('Delete sheet "{name}"?', { name: data.sheets[i].name }),
        confirmLabel: t('Delete sheet'),
        tone: 'danger',
      }))
    ) {
      return;
    }
    const current = parseFlow(currentContent.current);
    const sheets = current.sheets.filter((_, j) => j !== i);
    saveFlowContent(JSON.stringify({ ...current, version: FLOW_VERSION, sheets }, null, 2));
    // Keep viewing the same sheet when an earlier one is removed; otherwise
    // fall back to the previous sheet only when the active one was deleted.
    setActive(i <= idx ? Math.max(0, idx - 1) : idx);
  };

  const updateDraftSheet = (patch) => {
    const current = parseFlow(currentContent.current);
    const sheets = current.sheets.map((item, i) => (i === idx ? patch(item) : item));
    saveFlowContent(JSON.stringify({ ...current, version: FLOW_VERSION, sheets }, null, 2));
  };
  const setCell = (r, c, value) =>
    updateDraftSheet((item) => ({
      ...item,
      rows: item.rows.map((row, i) => (i === r ? row.map((v, j) => (j === c ? value : v)) : row)),
    }));

  const linkCard = (cardPath) => {
    flushPendingEdits();
    const current = parseFlow(currentContent.current);
    const target = current.sheets[cardTarget.sheet];
    if (!target?.rows[cardTarget.row] || cardTarget.column >= target.columns.length) {
      setCardTarget(null);
      return;
    }
    const rows = target.rows.map((row, r) =>
      r === cardTarget.row
        ? row.map((cell, c) => (c === cardTarget.column ? linkCardInCell(cell, cardPath) : cell))
        : row
    );
    const sheets = current.sheets.map((item, i) =>
      i === cardTarget.sheet ? { ...item, rows } : item
    );
    saveFlowContent(JSON.stringify({ ...current, version: FLOW_VERSION, sheets }, null, 2));
    setCardTarget(null);
  };

  const addRow = (after, column = null) => {
    if (!flushPendingEdits()) {
      return;
    }
    const sheet = parseFlow(currentContent.current).sheets[idx];
    after ??= sheet.rows.length - 1;
    setSelection(null);
    const rows = [...sheet.rows];
    rows.splice(after + 1, 0, Array(sheet.columns.length).fill(''));
    if (column !== null && focusNewFlowRow) {
      focusTarget.current = { row: after + 1, column };
    }
    updateDraftSheet((item) => ({ ...item, rows }));
  };
  const insertRowAbove = (row, column) => addRow(row - 1, column);

  const removeRow = (r) => {
    if (!flushPendingEdits()) {
      return;
    }
    const sheet = parseFlow(currentContent.current).sheets[idx];
    if (!canRemoveRow(sheet.rows.length)) {
      return;
    }
    setSelection(null);
    updateDraftSheet((item) => ({ ...item, rows: item.rows.filter((_, i) => i !== r) }));
  };

  const renameColumn = (c, name) =>
    updateDraftSheet((item) => ({
      ...item,
      columns: item.columns.map((v, i) => (i === c ? name : v)),
    }));

  const addColumn = () => {
    if (!flushPendingEdits()) {
      return;
    }
    updateDraftSheet((item) => ({
      ...item,
      columns: [...item.columns, 'New'],
      rows: item.rows.map((row) => [...row, '']),
    }));
  };

  const removeColumn = async (c) => {
    if (!flushPendingEdits()) {
      return;
    }
    const sheet = parseFlow(currentContent.current).sheets[idx];
    if (sheet.columns.length === 1) {
      return;
    }
    if (
      !(await confirm({
        title: t('Delete column'),
        message: t('Delete column "{name}" and its contents?', { name: sheet.columns[c] }),
        confirmLabel: t('Delete column'),
        tone: 'danger',
      }))
    ) {
      return;
    }
    setSelection(null);
    updateDraftSheet((item) => ({
      ...item,
      columns: item.columns.filter((_, i) => i !== c),
      rows: item.rows.map((row) => row.filter((_, i) => i !== c)),
    }));
  };
  const selected =
    selection?.sheet === idx &&
    Math.max(selection.anchor.row, selection.head.row) < sheet.rows.length &&
    Math.max(selection.anchor.column, selection.head.column) < sheet.columns.length
      ? selection
      : null;
  const bounds = selected && cellBounds(selected.anchor, selected.head);
  const multi = bounds && (bounds.top !== bounds.bottom || bounds.left !== bounds.right);
  const inside = (r, c) =>
    bounds && r >= bounds.top && r <= bounds.bottom && c >= bounds.left && c <= bounds.right;
  const choose = (row, column, extend = false) => {
    const focused = document.activeElement?.matches('.flow-grid textarea')
      ? document.activeElement.dataset
      : null;
    const anchor = extend
      ? selected?.anchor ||
        (focused ? { row: Number(focused.row), column: Number(focused.column) } : { row, column })
      : { row, column };
    setSelection({ sheet: idx, anchor, head: { row, column } });
  };
  const clear = (area = bounds) => {
    if (!area || !flushSync(() => flushPendingEdits())) {
      return;
    }
    updateDraftSheet((item) => ({
      ...item,
      rows: item.rows.map((row, r) =>
        row.map((value, c) =>
          r >= area.top && r <= area.bottom && c >= area.left && c <= area.right ? '' : value
        )
      ),
    }));
  };
  const clipboardError = (error) =>
    window.dispatchEvent(new CustomEvent('app-error', { detail: error.message }));
  const copyCells = (area) => {
    if (!area || !flushSync(() => flushPendingEdits())) {
      return null;
    }
    return copyFlowCells(parseFlow(currentContent.current).sheets[idx].rows, area);
  };
  const copy = async (area = bounds, cut = false) => {
    const text = copyCells(area);
    if (text === null) {
      return;
    }
    if (window.api?.clipboardWrite) {
      await window.api.clipboardWrite(text);
    } else {
      window.focus();
      await navigator.clipboard.writeText(text);
    }
    if (cut) {
      clear(area);
    }
  };
  const paste = (text, row, column) => {
    const cells = parseFlowCells(text);
    if (!flushSync(() => flushPendingEdits())) {
      return;
    }
    updateDraftSheet((item) => ({ ...item, ...pasteFlowCells(item, row, column, cells) }));
    setSelection({
      sheet: idx,
      anchor: { row, column },
      head: {
        row: row + cells.length - 1,
        column: column + Math.max(...cells.map((item) => item.length)) - 1,
      },
    });
  };
  const insertFileLink = (row, column, dataTransfer) => {
    const path = draggedNotePath(dataTransfer, notePaths || []);
    if (!path || !canLinkCard(path)) {
      clipboardError(new Error(t('The dragged file cannot be linked in a flow cell.')));
      return;
    }
    if (!flushSync(() => flushPendingEdits())) {
      return;
    }
    const target = parseFlow(currentContent.current).sheets[idx];
    if (!target?.rows[row] || column >= target.columns.length) {
      return;
    }
    setCell(row, column, linkCardInCell(target.rows[row][column], path));
    setSelection({
      sheet: idx,
      anchor: { row, column },
      head: { row, column },
    });
    focusTarget.current = { row, column };
  };
  liveActions.current = {
    'flow-row': () => addRow(selected?.head.row, selected?.head.column ?? 0),
    'flow-row-above': () => insertRowAbove(selected?.head.row ?? 0, selected?.head.column ?? 0),
    'flow-add-column': addColumn,
    'flow-clear-selection': () => clear(),
    'flow-select-all': () =>
      setSelection({
        sheet: idx,
        anchor: { row: 0, column: 0 },
        head: { row: Math.max(0, sheet.rows.length - 1), column: sheet.columns.length - 1 },
      }),
  };
  const shortcutFor = (id) => displayBinding(binding(id, keybindings));
  const shortcutHints = [
    ['flow-row-above', 'Insert row above'],
    ['flow-add-column', 'Add column'],
    ['flow-select-all', 'Select all cells'],
    ['flow-clear-selection', 'Clear selected cells'],
    ['flow-undo', 'Undo'],
    ['flow-redo', 'Redo'],
    ['flow-next-cell', 'Next cell'],
    ['flow-previous-cell', 'Previous cell'],
    ['flow-cell-down', 'Cell below'],
    ['flow-cell-up', 'Cell above'],
    ['flow-extend-up', 'Extend selection up'],
    ['flow-extend-down', 'Extend selection down'],
    ['flow-extend-left', 'Extend selection left'],
    ['flow-extend-right', 'Extend selection right'],
    ['flow-deselect', 'Clear cell selection'],
  ]
    .map(([id, label]) => {
      const shortcut = shortcutFor(id);
      return shortcut
        ? { id, text: t('{action}: {shortcut}', { action: t(label), shortcut }) }
        : null;
    })
    .filter(Boolean);

  const cardResults = cardTarget
    ? (notePaths || [])
        .filter((item) => canLinkCard(item) && item.toLowerCase().includes(cardQuery.toLowerCase()))
        .slice(0, 50)
    : [];
  return (
    <div className='flow' ref={flowRef} onKeyDownCapture={handleHistoryShortcut}>
      <FlowSheetTabs
        data={data}
        idx={idx}
        renaming={renaming}
        setRenaming={setRenaming}
        settings={settings}
        sheetDropIndex={sheetDropIndex}
        setSheetDropIndex={setSheetDropIndex}
        draggedSheet={draggedSheet}
        reorderSheet={reorderSheet}
        removeSheet={removeSheet}
        setActive={setActive}
        setSelection={setSelection}
        sheetTabsRef={sheetTabsRef}
        pendingSheetFocus={pendingSheetFocus}
        addSheet={addSheet}
        renameSheet={renameSheet}
        t={t}
        context={context}
        reorderAnnouncement={reorderAnnouncement}
      />
      <FlowGrid
        key={idx}
        gridRef={gridRef}
        focusCellRef={focusCellRef}
        sheet={sheet}
        settings={settings}
        keybindings={keybindings}
        selection={{ selected, bounds, multi, inside, choose, keepSelection, setSelection }}
        actions={{
          addColumn,
          removeColumn,
          renameColumn,
          addRow,
          insertRowAbove,
          removeRow,
          setCell,
          clear,
          copy,
          copyCells,
          paste,
          insertFileLink,
          clipboardError,
          selectAll: liveActions.current['flow-select-all'],
          resolve,
          onOpenLink,
          linkCardHere: (row, column) => {
            flushPendingEdits();
            setCardQuery('');
            setCardTarget({ sheet: idx, row, column });
          },
        }}
        t={t}
        context={context}
        shortcutFor={shortcutFor}
        shortcutHints={shortcutHints}
      />
      {menu && (
        <ContextMenu
          {...menu}
          onClose={() => {
            setMenu(null);
            menuEvent.current = null;
            pendingMenu.current = null;
          }}
        />
      )}
      {cardTarget && (
        <ModalBackdrop onMouseDown={() => setCardTarget(null)}>
          <div
            className='modal dialog flow-card-picker'
            role='dialog'
            aria-modal='true'
            aria-labelledby='flow-card-picker-title'
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                setCardTarget(null);
              }
            }}
          >
            <h3 id='flow-card-picker-title'>{t('Link card here')}</h3>
            <input
              autoFocus
              aria-label={t('Find a note')}
              placeholder={t('Find a note')}
              value={cardQuery}
              onChange={(event) => setCardQuery(event.target.value)}
            />
            <div className='flow-card-results'>
              {cardResults.length === 0 && (
                <div className='empty-hint'>{t('No matching notes.')}</div>
              )}
              {cardResults.map((item) => (
                <button key={item} title={item} onClick={() => linkCard(item)}>
                  {item}
                </button>
              ))}
            </div>
            <div className='dialog-buttons'>
              <button onClick={() => setCardTarget(null)}>{t('Cancel')}</button>
            </div>
          </div>
        </ModalBackdrop>
      )}
    </div>
  );
}
