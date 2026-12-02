import { fillCellContent } from '../../../lib/notebook-table-formulas.js';

const DATA_COLUMN_START = 1; // Tabulator includes the row-number gutter.

function selectedBounds(grid) {
  const range = grid.getRanges()[0];
  if (!range || range.getRightEdge() < DATA_COLUMN_START) return null;
  return {
    top: range.getTopEdge(),
    bottom: range.getBottomEdge(),
    left: Math.max(DATA_COLUMN_START, range.getLeftEdge()),
    right: range.getRightEdge()
  };
}

function extensionOf(source, row, column, vertical) {
  if (vertical && (row < source.top || row > source.bottom)) {
    return { ...source, top: Math.min(row, source.top), bottom: Math.max(row, source.bottom) };
  }
  if (!vertical && (column < source.left || column > source.right)) {
    return { ...source, left: Math.min(column, source.left), right: Math.max(column, source.right) };
  }
  return source;
}

function includes(bounds, row, column) {
  return row >= bounds.top && row <= bounds.bottom && column >= bounds.left && column <= bounds.right;
}

function repeatIndex(index, first, last) {
  const size = last - first + 1;
  return first + ((index - first) % size + size) % size;
}

export function bindNotebookRangeFill({ grid, tableHost, onFill, onSelectTable }) {
  const doc = tableHost.ownerDocument;
  const win = doc.defaultView;
  const holder = tableHost.querySelector('.tabulator-tableholder');
  const handles = ['row', 'column'].map((axis) => {
    const handle = doc.createElement('span');
    handle.className = `notebook-range-fill-handle spreadsheet-fill-handle spreadsheet-fill-handle--${axis}`;
    handle.setAttribute('aria-hidden', 'true');
    return handle;
  });
  let handleFrame = 0;
  let handleSource = null;
  let hoverCell = null;
  let drag = null;
  let preview = new Set();

  function sourceBounds(columns) {
    const bounds = selectedBounds(grid);
    // Hover offers a shortcut for one cell. Keep the bars on a selected block.
    if (bounds && (bounds.top !== bounds.bottom || bounds.left !== bounds.right)) return bounds;
    const field = hoverCell?.getField();
    if (field) {
      const row = hoverCell.getRow().getPosition() - 1;
      const column = columns.findIndex((item) => item.getField() === field);
      if (row >= 0 && column >= DATA_COLUMN_START) {
        return { top: row, bottom: row, left: column, right: column };
      }
    }
    return bounds;
  }

  function syncHandle() {
    if (handleFrame || drag) return;
    handleFrame = win.requestAnimationFrame(() => {
      handleFrame = 0;
      if (drag) return;
      const columns = grid.getColumns();
      const bounds = sourceBounds(columns);
      const field = bounds && columns[bounds.right]?.getField();
      const row = field && grid.getRowFromPosition(bounds.bottom + 1);
      const cell = row && row.getCell(field)?.getElement();
      handleSource = cell?.isConnected && !cell.classList.contains('tabulator-editing') ? bounds : null;
      const canExtend = handleSource && [
        bounds.top > 0 || bounds.bottom < grid.getDataCount() - 1,
        bounds.left > DATA_COLUMN_START || bounds.right < columns.length - 1
      ];
      handles.forEach((handle, index) => {
        if (!canExtend?.[index]) handle.remove();
        else if (cell !== handle.parentElement) cell.appendChild(handle);
      });
    });
  }

  function setPreview(next = new Set()) {
    preview.forEach((cell) => {
      if (!next.has(cell)) cell.classList.remove('is-fill-target');
    });
    next.forEach((cell) => {
      if (!preview.has(cell)) cell.classList.add('is-fill-target');
    });
    preview = next;
  }

  function updateTarget() {
    const { source, columns, x, y, vertical } = drag;
    const holderRect = holder.getBoundingClientRect();
    const bottom = holderRect.top + holder.clientHeight;
    const right = holderRect.left + holder.clientWidth;
    const rows = grid.getRows('visible');
    // Tabulator renders only a window of long tables. Resolve the destination
    // against visible rows so detached cells never register as being at (0, 0).
    let row = (rows[0]?.getPosition() ?? source.bottom + 1) - 1;
    for (const item of rows) {
      if (Math.min(y, bottom - 1) < item.getElement().getBoundingClientRect().top) break;
      row = item.getPosition() - 1;
    }
    const gutterRight = columns[0].getElement().getBoundingClientRect().right;
    let column;
    for (let i = DATA_COLUMN_START; i < columns.length; i += 1) {
      const rect = columns[i].getElement().getBoundingClientRect();
      if (rect.left >= right) break;
      if (rect.right <= gutterRight) continue;
      if (x < rect.left && column !== undefined) break;
      column = i;
    }
    drag.destination = extensionOf(source, row, column ?? source.right, vertical);
    const next = new Set();
    if (drag.destination !== source) {
      for (const item of rows) {
        const index = item.getPosition() - 1;
        for (let i = drag.destination.left; i <= drag.destination.right; i += 1) {
          if (includes(drag.destination, index, i) && !includes(source, index, i)) {
            const cell = item.getCell(columns[i].getField())?.getElement();
            if (cell) next.add(cell);
          }
        }
      }
    }
    setPreview(next);
  }

  function updateDrag() {
    drag.frame = 0;
    updateTarget();
    const { vertical } = drag;
    const rect = holder.getBoundingClientRect();
    const direction = (position, minimum, maximum) => (
      position < minimum + 16 ? -12 : position > maximum - 16 ? 12 : 0
    );
    const before = vertical ? holder.scrollTop : holder.scrollLeft;
    if (vertical) {
      if (drag.y !== drag.startY) holder.scrollTop += direction(drag.y, rect.top, rect.top + holder.clientHeight);
    } else if (drag.x !== drag.startX) {
      const gutter = drag.columns[0].getWidth();
      holder.scrollLeft += direction(drag.x, rect.left + gutter, rect.left + holder.clientWidth);
    }
    if (before !== (vertical ? holder.scrollTop : holder.scrollLeft)) {
      drag.frame = win.requestAnimationFrame(updateDrag);
    }
  }

  function onMove(event) {
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (!drag.frame) drag.frame = win.requestAnimationFrame(updateDrag);
  }

  function cancel() {
    if (!drag) return;
    win.cancelAnimationFrame(drag.frame);
    drag.listeners.abort();
    drag = null;
    setPreview();
    syncHandle();
  }

  function finish(event) {
    if (event.button !== 0) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    const { source, columns, rows, startX, startY } = drag;
    if (drag.x !== startX || drag.y !== startY) updateTarget();
    const { destination } = drag;
    cancel();
    if (source === destination) return;

    const patches = new Map();
    const values = rows.map((row) => row.getData());
    for (let row = destination.top; row <= destination.bottom; row += 1) {
      for (let column = destination.left; column <= destination.right; column += 1) {
        if (includes(source, row, column)) continue;
        const sourceRow = repeatIndex(row, source.top, source.bottom);
        const sourceColumn = repeatIndex(column, source.left, source.right);
        const field = columns[column].getField();
        const value = fillCellContent(values[sourceRow][columns[sourceColumn].getField()],
          column - sourceColumn, row - sourceRow);
        if (value === String(values[row][field] ?? '')) continue;
        if (!patches.has(row)) patches.set(row, {});
        patches.get(row)[field] = value;
      }
    }
    if (!patches.size) return;
    // Update each affected row once, then let Notebook recalculate all its tables.
    patches.forEach((values, index) => rows[index].update(values));
    onFill();
    const first = rows[destination.top].getCell(columns[destination.left].getField());
    const last = rows[destination.bottom].getCell(columns[destination.right].getField());
    grid.getRanges()[0]?.setBounds(first, last);
  }

  function start(event) {
    if (drag || event.button !== 0 || !handleSource || !handles.includes(event.target)) return;
    const source = handleSource;
    event.preventDefault();
    event.stopPropagation();
    const input = tableHost.querySelector('.tabulator-editing input');
    input?.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
    const { clientX: x, clientY: y } = event;
    const listeners = new win.AbortController();
    const options = { capture: true, signal: listeners.signal };
    drag = { source, destination: source, vertical: event.target === handles[0],
      columns: grid.getColumns(), rows: grid.getRows(),
      startX: x, startY: y, x, y, frame: 0, listeners };
    doc.addEventListener('mousemove', onMove, options);
    doc.addEventListener('mouseup', finish, options);
    doc.addEventListener('keydown', (keyEvent) => {
      if (keyEvent.key === 'Escape') cancel();
    }, options);
    win.addEventListener('blur', cancel, options);
    onSelectTable();
  }

  function onCellMove(event, cell) {
    if (drag || event.buttons || cell === hoverCell) return;
    hoverCell = cell;
    syncHandle();
  }

  function clearHover() {
    hoverCell = null;
    syncHandle();
  }

  tableHost.addEventListener('mousedown', start, true);
  holder.addEventListener('mouseleave', clearHover);
  grid.on('cellMouseDown', onSelectTable);
  grid.on('cellMouseMove', onCellMove);
  const resetEvents = ['rangeAdded', 'rangeChanged', 'scrollVertical', 'scrollHorizontal'];
  resetEvents.forEach((event) => grid.on(event, clearHover));
  const redrawEvents = ['renderComplete', 'cellEditing', 'cellEditCancelled'];
  redrawEvents.forEach((event) => grid.on(event, syncHandle));
  syncHandle();
  return {
    syncHandle,
    destroy() {
      cancel();
      win.cancelAnimationFrame(handleFrame);
      tableHost.removeEventListener('mousedown', start, true);
      holder.removeEventListener('mouseleave', clearHover);
      grid.off('cellMouseDown', onSelectTable);
      grid.off('cellMouseMove', onCellMove);
      resetEvents.forEach((event) => grid.off(event, clearHover));
      redrawEvents.forEach((event) => grid.off(event, syncHandle));
      handles.forEach((handle) => handle.remove());
    }
  };
}
