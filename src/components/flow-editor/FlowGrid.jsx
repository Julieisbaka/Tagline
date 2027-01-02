import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { binding, displayBinding, matchesBinding } from '../../lib/commands/keybindings.js';
import { cellBounds } from '../../lib/flow/flowCells.js';
import { canRemoveRow } from '../../lib/flow/flowRows.js';
import { pasteClipboardCells } from '../../lib/flow/pasteClipboardCells.js';
import { hasNoteDrag } from '../../lib/vault/noteDrag.js';
import { useDraft } from '../../lib/vault/useDraft.js';
import Icon from '../Icon.jsx';

const AFF = new Set(['1AC', '2AC', '1AR', '2AR', 'AC', 'AR']);
const sideOf = (col) => {
  if (!col.trim()) {
    return 'none';
  }
  return AFF.has(col.split(' ')[0].toUpperCase()) ? 'aff' : 'neg';
};

function measureCellHeight(cell) {
  const style = getComputedStyle(cell);
  // Avoid resizing for invisible blank lines when editing an empty cell.
  const content = cell instanceof HTMLTextAreaElement ? cell.value : (cell.textContent ?? '');
  if (!content.trim()) {
    return parseFloat(style.minHeight) || 0;
  }
  return cell.scrollHeight + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
}

function sizeRow(rowElement, scroller, editedCell = null) {
  if (!rowElement) {
    return;
  }
  const cells = [...rowElement.querySelectorAll('textarea, .flow-cell-preview')];
  if (!cells.length) {
    return;
  }
  const scrollTop = scroller?.scrollTop ?? 0;
  const scrollLeft = scroller?.scrollLeft ?? 0;
  const previousHeightStr = cells[0].style.height;
  const previousHeight = parseFloat(previousHeightStr) || 0;
  const allMatchPrevious =
    editedCell &&
    previousHeight > 0 &&
    cells.every((cell) => cell.style.height === previousHeightStr);

  if (allMatchPrevious) {
    editedCell.style.height = '0px';
    const editedHeight = measureCellHeight(editedCell);
    if (editedHeight === previousHeight) {
      editedCell.style.height = previousHeightStr;
      if (scroller && (scrollTop > 0 || scrollLeft > 0)) {
        void scroller.scrollHeight;
        scroller.scrollTop = scrollTop;
        scroller.scrollLeft = scrollLeft;
      }
      return;
    }
    if (editedHeight > previousHeight) {
      const nextHeight = `${editedHeight}px`;
      cells.forEach((cell) => {
        cell.style.height = nextHeight;
      });
      if (scroller) {
        void scroller.scrollHeight;
        scroller.scrollTop = scrollTop;
        scroller.scrollLeft = scrollLeft;
      }
      return;
    }
    // Shrinking: collapse sibling cells too so the row shrinks to the tallest remaining cell.
    cells.forEach((cell) => {
      if (cell !== editedCell) {
        cell.style.height = '0px';
      }
    });
    const height = Math.max(
      editedHeight,
      ...cells.filter((cell) => cell !== editedCell).map(measureCellHeight)
    );
    const nextHeight = `${height}px`;
    cells.forEach((cell) => {
      cell.style.height = nextHeight;
    });
    if (scroller && (nextHeight !== previousHeightStr || scrollTop > 0 || scrollLeft > 0)) {
      void scroller.scrollHeight;
      scroller.scrollTop = scrollTop;
      scroller.scrollLeft = scrollLeft;
    }
    return;
  }

  // Reset every cell in the row before measuring so formerly tall rows can shrink.
  cells.forEach((cell) => {
    cell.style.height = '0px';
  });
  const height = Math.max(0, ...cells.map(measureCellHeight));
  const nextHeight = `${height}px`;
  cells.forEach((cell) => {
    cell.style.height = nextHeight;
  });
  // Collapsing the row briefly shrinks the scrollable area. Flush the
  // restored layout before assigning the offset, otherwise the browser
  // clamps it against the still-collapsed content height.
  if (scroller && (nextHeight !== previousHeightStr || scrollTop > 0 || scrollLeft > 0)) {
    void scroller.scrollHeight;
    scroller.scrollTop = scrollTop;
    scroller.scrollLeft = scrollLeft;
  }
}

/**
 * Cell textarea that keeps a local draft and commits on blur/unmount, so one
 * typed passage becomes one save and one undo step instead of one per keystroke.
 */
function FlowCellEditor({ value, onCommit, onChange, onBlur, as: Element = 'textarea', ...props }) {
  const [draft, setDraft, commit] = useDraft(value, onCommit);
  return (
    <Element
      {...props}
      value={draft}
      onChange={(event) => {
        setDraft(event.target.value);
        onChange?.(event);
      }}
      onBlur={(event) => {
        commit();
        onBlur?.(event);
      }}
    />
  );
}

export default function FlowGrid({
  gridRef,
  focusCellRef,
  sheet,
  settings,
  keybindings,
  selection,
  actions,
  t,
  context,
  shortcutFor,
  shortcutHints,
}) {
  const [editing, setEditing] = useState(() =>
    sheet.rows.length && sheet.columns.length ? { row: 0, column: 0 } : null
  );
  // Single tab stop for the grid. Follows focus/editing so Tab enters the grid once.
  const [tabStop, setTabStop] = useState(editing);
  const [dropCell, setDropCell] = useState(null);
  useEffect(() => {
    if (!sheet.rows.length || !sheet.columns.length) {
      setEditing(null);
      setTabStop(null);
      return;
    }
    setEditing((current) => {
      if (current && current.row < sheet.rows.length && current.column < sheet.columns.length) {
        return current;
      }
      return { row: 0, column: 0 };
    });
    setTabStop((current) => {
      if (current && current.row < sheet.rows.length && current.column < sheet.columns.length) {
        return current;
      }
      return { row: 0, column: 0 };
    });
  }, [sheet.rows.length, sheet.columns.length]);
  useEffect(() => {
    if (!editing) {
      return;
    }
    const target = gridRef.current?.querySelector(
      `textarea[data-row="${editing.row}"][data-column="${editing.column}"]`
    );
    if (target && target !== document.activeElement) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [editing, gridRef]);
  // Expose a way for the editor to move editing focus to a newly added row.
  // Child layout effects run before the parent's, so this is registered by the
  // time the editor applies a pending focus target.
  useLayoutEffect(() => {
    if (!focusCellRef) {
      return;
    }
    focusCellRef.current = (row, column) => {
      setTabStop({ row, column });
      setEditing({ row, column });
    };
    return () => {
      focusCellRef.current = null;
    };
  }, [focusCellRef]);
  const { selected, bounds, multi, inside, choose, keepSelection, setSelection } = selection;
  const {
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
    selectAll,
    linkCardHere,
  } = actions;

  const onCellDragOver = (event, r, c) => {
    if (!hasNoteDrag(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setDropCell((current) =>
      current?.row === r && current?.column === c ? current : { row: r, column: c }
    );
  };
  const onCellDrop = (event, r, c) => {
    if (!hasNoteDrag(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    setDropCell(null);
    insertFileLink(r, c, event.dataTransfer);
  };
  const goToCell = (row, column, edit = true) => {
    setTabStop({ row, column });
    if (edit) {
      setEditing({ row, column });
    }
    const target = gridRef.current?.querySelector(`[data-row="${row}"][data-column="${column}"]`);
    if (target && target !== document.activeElement) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };

  const sizeRowsRef = useRef(() => {});
  const previousEditingRef = useRef(editing);
  const onCellKeyDown = (e, r, c, isEditing) => {
    // Enter/F2 opens a cell for editing, but must not swallow the row
    // shortcuts (Mod+Enter / Mod+Shift+Enter), including on preview cells.
    const rowShortcut =
      matchesBinding(e, binding('flow-row', keybindings)) ||
      matchesBinding(e, binding('flow-row-above', keybindings));
    if (!isEditing && !rowShortcut && (e.key === 'Enter' || e.key === 'F2')) {
      e.preventDefault();
      goToCell(r, c);
      return;
    }
    const extend = [
      ['flow-extend-up', -1, 0],
      ['flow-extend-down', 1, 0],
      ['flow-extend-left', 0, -1],
      ['flow-extend-right', 0, 1],
    ].find(([id]) => matchesBinding(e, binding(id, keybindings)));
    if (extend) {
      e.preventDefault();
      const head = selected?.head || { row: r, column: c };
      const targetRow = Math.max(0, Math.min(sheet.rows.length - 1, head.row + extend[1]));
      const targetColumn = Math.max(0, Math.min(sheet.columns.length - 1, head.column + extend[2]));
      choose(targetRow, targetColumn, true);
      const target = gridRef.current?.querySelector(
        `[data-row="${targetRow}"][data-column="${targetColumn}"]`
      );
      if (target && target !== document.activeElement) {
        keepSelection.current = true;
        goToCell(targetRow, targetColumn);
      }
      return;
    }
    if (matchesBinding(e, binding('flow-deselect', keybindings))) {
      e.preventDefault();
      setSelection(null);
      return;
    }
    if (multi && ['Delete', 'Backspace'].includes(e.key)) {
      e.preventDefault();
      clear();
      return;
    }
    if (matchesBinding(e, binding('flow-select-all', keybindings))) {
      e.preventDefault();
      selectAll();
      return;
    }
    if (matchesBinding(e, binding('flow-clear-selection', keybindings))) {
      e.preventDefault();
      clear();
      return;
    }
    if (matchesBinding(e, binding('flow-add-column', keybindings))) {
      e.preventDefault();
      addColumn();
      return;
    }
    const cellDown = matchesBinding(e, binding('flow-cell-down', keybindings));
    const cellUp = matchesBinding(e, binding('flow-cell-up', keybindings));
    if (cellDown || cellUp) {
      const nextRow = r + (cellDown ? 1 : -1);
      if (nextRow < 0 || nextRow >= sheet.rows.length) {
        return;
      }
      const target = gridRef.current?.querySelector(`[data-row="${nextRow}"][data-column="${c}"]`);
      if (!target) {
        return;
      }
      e.preventDefault();
      choose(nextRow, c);
      goToCell(nextRow, c);
      return;
    }
    const nextCell = matchesBinding(e, binding('flow-next-cell', keybindings));
    const previousCell = matchesBinding(e, binding('flow-previous-cell', keybindings));
    if (nextCell || previousCell) {
      const direction = previousCell ? -1 : 1;
      let nextRow = r;
      let nextColumn = c + direction;
      if (nextColumn < 0) {
        nextRow -= 1;
        nextColumn = sheet.columns.length - 1;
      } else if (nextColumn >= sheet.columns.length) {
        nextRow += 1;
        nextColumn = 0;
      }
      const nextCellEl = gridRef.current?.querySelector(
        `[data-row="${nextRow}"][data-column="${nextColumn}"]`
      );
      if (nextCellEl) {
        e.preventDefault();
        choose(nextRow, nextColumn);
        goToCell(nextRow, nextColumn);
      }
      return;
    }
    if (matchesBinding(e, binding('flow-row-above', keybindings))) {
      e.preventDefault();
      insertRowAbove(r, c);
      return;
    }
    if (matchesBinding(e, binding('flow-row', keybindings))) {
      e.preventDefault();
      addRow(r, c);
    }
  };

  useLayoutEffect(() => {
    const table = gridRef.current?.querySelector('table');
    if (!table) {
      return;
    }
    const sizeRows = () => {
      const rows = [...table.querySelectorAll('tbody tr')].map((row) => [
        ...row.querySelectorAll('textarea, .flow-cell-preview'),
      ]);
      const scroller = gridRef.current;
      const scrollTop = scroller?.scrollTop ?? 0;
      const scrollLeft = scroller?.scrollLeft ?? 0;
      // Reset every cell before measuring so formerly tall rows can shrink.
      rows.flat().forEach((cell) => {
        cell.style.height = '0px';
      });
      const heights = rows.map((cells) => Math.max(0, ...cells.map(measureCellHeight)));
      rows.forEach((cells, index) => {
        cells.forEach((cell) => {
          cell.style.height = `${heights[index]}px`;
        });
      });
      // Collapsing the rows briefly shrinks the scrollable area. Flush the
      // restored layout before assigning the offset, otherwise the browser
      // clamps it against the still-collapsed content height.
      if (scroller) {
        void scroller.scrollHeight;
        scroller.scrollTop = scrollTop;
        scroller.scrollLeft = scrollLeft;
      }
    };
    sizeRowsRef.current = sizeRows;
    sizeRows();
  }, [gridRef, sheet]);

  useLayoutEffect(() => {
    const previous = previousEditingRef.current;
    previousEditingRef.current = editing;
    if (previous?.row === editing?.row && previous?.column === editing?.column) {
      return;
    }
    const table = gridRef.current?.querySelector('table');
    if (!table) {
      return;
    }
    const tbodyRows = table.querySelectorAll('tbody tr');
    const rowIndices = new Set();
    if (previous?.row != null) {
      rowIndices.add(previous.row);
    }
    if (editing?.row != null) {
      rowIndices.add(editing.row);
    }
    for (const rowIndex of rowIndices) {
      sizeRow(tbodyRows[rowIndex], gridRef.current);
    }
  }, [editing, gridRef]);

  useEffect(() => {
    const table = gridRef.current?.querySelector('table');
    if (!table) {
      return;
    }
    let width = table.getBoundingClientRect().width;
    let frame;
    const observer = new ResizeObserver(() => {
      const nextWidth = table.getBoundingClientRect().width;
      if (nextWidth !== width) {
        width = nextWidth;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => sizeRowsRef.current());
      }
    });
    observer.observe(table);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [gridRef]);

  return (
    <div className='flow-grid-wrap' ref={gridRef}>
      <table
        className='flow-grid'
        aria-label={t('Flow cells')}
        style={{ minWidth: `${sheet.columns.length * 160 + 32}px` }}
      >
        <thead>
          <tr>
            {sheet.columns.map((col, c) => (
              <th
                key={c}
                className={`side-${sideOf(col)}`}
                onContextMenu={(e) =>
                  context(e, [
                    { label: 'Add column', command: 'flow-add-column', run: addColumn },
                    {
                      label: 'Remove column',
                      run: () => removeColumn(c),
                      disabled: sheet.columns.length === 1,
                      danger: true,
                    },
                  ])
                }
              >
                <FlowCellEditor
                  as='input'
                  spellCheck={settings.flowSpellcheck !== false}
                  value={col}
                  onCommit={(name) => renameColumn(c, name)}
                />
                <button className='mini' title={t('Remove column')} onClick={() => removeColumn(c)}>
                  <Icon name='x' size={10} />
                </button>
              </th>
            ))}
            <th className='flow-actions'>
              <button
                className='mini'
                title={`${t('Add column')}${
                  binding('flow-add-column', keybindings)
                    ? ` (${displayBinding(binding('flow-add-column', keybindings))})`
                    : ''
                }`}
                onClick={addColumn}
              >
                +
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          {sheet.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => (
                <td
                  key={c}
                  className={`side-${sideOf(sheet.columns[c] || '')}${
                    inside(r, c) ? ' cell-selected' : ''
                  }${dropCell?.row === r && dropCell?.column === c ? ' cell-drop-target' : ''}`}
                  onDragOver={(event) => onCellDragOver(event, r, c)}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) {
                      setDropCell((current) =>
                        current?.row === r && current?.column === c ? null : current
                      );
                    }
                  }}
                  onDrop={(event) => onCellDrop(event, r, c)}
                  onContextMenu={(e) => {
                    if (
                      !multi &&
                      e.target instanceof HTMLTextAreaElement &&
                      e.target.selectionStart !== e.target.selectionEnd
                    ) {
                      return;
                    }
                    const area = inside(r, c)
                      ? bounds
                      : cellBounds({ row: r, column: c }, { row: r, column: c });
                    if (!inside(r, c)) {
                      choose(r, c);
                      setEditing({ row: r, column: c });
                    } else if (!editing) {
                      setEditing({ row: r, column: c });
                    }
                    context(e, [
                      { label: 'Link card here', run: () => linkCardHere(r, c) },
                      { label: 'Copy cells', run: () => copy(area) },
                      { label: 'Cut cells', run: () => copy(area, true) },
                      {
                        label: 'Paste cells',
                        run: () =>
                          pasteClipboardCells({
                            api: window.api,
                            navigator,
                            paste,
                            onError: clipboardError,
                            row: area.top,
                            column: area.left,
                          }),
                      },
                      {
                        label: 'Clear selected cells',
                        command: 'flow-clear-selection',
                        run: () => clear(area),
                      },
                      { label: 'Select all cells', command: 'flow-select-all', run: selectAll },
                      {
                        label: 'Insert row above',
                        command: 'flow-row-above',
                        run: () => insertRowAbove(r, c),
                      },
                      { label: 'Insert row below', command: 'flow-row', run: () => addRow(r, c) },
                      {
                        label: 'Clear cell',
                        run: () => clear(cellBounds({ row: r, column: c }, { row: r, column: c })),
                      },
                      ...(canRemoveRow(sheet.rows.length)
                        ? [{ label: 'Remove row', run: () => removeRow(r), danger: true }]
                        : []),
                    ]);
                  }}
                >
                  {editing?.row === r && editing?.column === c ? (
                    <FlowCellEditor
                      data-row={r}
                      data-column={c}
                      tabIndex={tabStop?.row === r && tabStop?.column === c ? 0 : -1}
                      aria-label={t('Row {row}, {column}', {
                        row: r + 1,
                        column: sheet.columns[c],
                      })}
                      spellCheck={settings.flowSpellcheck !== false}
                      value={cell}
                      onCommit={(text) => setCell(r, c, text)}
                      onBlur={(event) => {
                        if (!event.relatedTarget?.closest?.('.flow-grid-wrap, .context-menu')) {
                          setEditing(null);
                        }
                      }}
                      onPointerDown={(event) => {
                        if (event.button !== 0) {
                          return;
                        }
                        if (event.shiftKey) {
                          event.preventDefault();
                          choose(r, c, true);
                        } else {
                          choose(r, c);
                        }
                      }}
                      onFocus={() => {
                        setTabStop({ row: r, column: c });
                        if (keepSelection.current) {
                          keepSelection.current = false;
                          return;
                        }
                        if (!inside(r, c)) {
                          choose(r, c);
                        }
                      }}
                      onCopy={(event) => {
                        if (
                          !multi &&
                          event.currentTarget.selectionStart !== event.currentTarget.selectionEnd
                        ) {
                          return;
                        }
                        event.preventDefault();
                        const text = copyCells(
                          bounds || cellBounds({ row: r, column: c }, { row: r, column: c })
                        );
                        if (text !== null) {
                          event.clipboardData.setData('text/plain', text);
                        }
                      }}
                      onCut={(event) => {
                        if (
                          !multi &&
                          event.currentTarget.selectionStart !== event.currentTarget.selectionEnd
                        ) {
                          return;
                        }
                        event.preventDefault();
                        const area =
                          bounds || cellBounds({ row: r, column: c }, { row: r, column: c });
                        const text = copyCells(area);
                        if (text !== null) {
                          event.clipboardData.setData('text/plain', text);
                          clear(area);
                        }
                      }}
                      onPaste={(event) => {
                        const text = event.clipboardData.getData('text/plain');
                        const quotedCell =
                          event.currentTarget.value === '' && /^"(?:[^"]|"")*"$/s.test(text);
                        if (!multi && !quotedCell && !/[\t\r\n]/.test(text)) {
                          return;
                        }
                        event.preventDefault();
                        try {
                          paste(text, multi ? bounds.top : r, multi ? bounds.left : c);
                        } catch (error) {
                          clipboardError(error);
                        }
                      }}
                      placeholder='…'
                      onChange={(event) => {
                        choose(r, c);
                        sizeRow(
                          event.currentTarget.closest('tr'),
                          gridRef.current,
                          event.currentTarget
                        );
                      }}
                      onKeyDown={(e) => onCellKeyDown(e, r, c, true)}
                    />
                  ) : (
                    <div
                      className='flow-cell-preview plain-text'
                      data-row={r}
                      data-column={c}
                      tabIndex={tabStop?.row === r && tabStop?.column === c ? 0 : -1}
                      aria-label={t('Row {row}, {column}', {
                        row: r + 1,
                        column: sheet.columns[c],
                      })}
                      aria-keyshortcuts='Enter F2'
                      onFocus={() => {
                        setTabStop({ row: r, column: c });
                        if (keepSelection.current) {
                          keepSelection.current = false;
                        } else if (!inside(r, c)) {
                          choose(r, c);
                        }
                      }}
                      onKeyDown={(e) => onCellKeyDown(e, r, c, false)}
                      onPointerDown={(event) => {
                        if (event.button !== 0) {
                          return;
                        }
                        if (event.shiftKey) {
                          event.preventDefault();
                          choose(r, c, true);
                        } else {
                          choose(r, c);
                        }
                      }}
                      onClick={() => goToCell(r, c)}
                    >
                      {cell || '…'}
                    </div>
                  )}
                </td>
              ))}
              <td className='flow-actions'>
                <button
                  className='mini'
                  title={t('Remove row')}
                  disabled={!canRemoveRow(sheet.rows.length)}
                  onClick={() => removeRow(r)}
                >
                  <Icon name='x' size={10} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className='flow-footer'>
        <button className='flow-add-row' onClick={() => addRow()}>
          {t('+ Add argument row')}{' '}
          {shortcutFor('flow-row') && <span className='hint'>{shortcutFor('flow-row')}</span>}
        </button>
        {shortcutHints.map(({ id, text }) => (
          <span className='flow-keyboard-hint' key={id}>
            {text}
          </span>
        ))}
      </div>
    </div>
  );
}
