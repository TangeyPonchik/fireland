// История правок блоков для Undo/Redo. Мир сообщает об изменениях через
// onEdit, а каждая пользовательская операция оборачивается в run(label, fn).
// Изменения воды вне такой операции в историю не попадают.

export class EditHistory {
  constructor({ limit = 100 } = {}) {
    this.limit = Math.max(1, limit | 0);
    this.undoStack = [];
    this.redoStack = [];
    this.active = null;
    this.applying = false;
  }

  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  get undoCount() { return this.undoStack.length; }
  get redoCount() { return this.redoStack.length; }

  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.active = null;
  }

  begin(label = 'edit') {
    if (this.active) return false;
    this.active = { label, cells: new Map() };
    return true;
  }

  // change: { x, y, z, oldId, oldMeta, newId, newMeta }
  record(change) {
    if (!this.active || this.applying || !change) return;
    const key = `${change.x},${change.y},${change.z}`;
    let cell = this.active.cells.get(key);
    if (!cell) {
      cell = {
        x: change.x, y: change.y, z: change.z,
        oldId: change.oldId, oldMeta: change.oldMeta & 7,
        newId: change.newId, newMeta: change.newMeta & 7,
        // Программа снесённого Компьютера: Undo должен вернуть её вместе с
        // блоком, иначе отмена операции строителя теряла бы код.
        oldProgram: Array.isArray(change.oldProgram) ? change.oldProgram.slice() : null,
      };
      this.active.cells.set(key, cell);
    } else {
      cell.newId = change.newId;
      cell.newMeta = change.newMeta & 7;
    }
  }

  commit() {
    const tx = this.active;
    this.active = null;
    if (!tx) return null;
    const cells = [];
    for (const c of tx.cells.values()) {
      if (c.oldId !== c.newId || (c.oldMeta & 7) !== (c.newMeta & 7)) cells.push(c);
    }
    if (!cells.length) return null;
    const entry = { label: tx.label, cells, at: Date.now() };
    this.undoStack.push(entry);
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
    return entry;
  }

  rollback(apply) {
    const tx = this.active;
    this.active = null;
    if (!tx || typeof apply !== 'function') return;
    this.applying = true;
    try {
      const cells = [...tx.cells.values()].reverse();
      for (const c of cells) apply(c, { id: c.oldId, meta: c.oldMeta, program: c.oldProgram || null });
    } finally {
      this.applying = false;
    }
  }

  run(label, fn, apply) {
    if (this.active) return fn();
    this.begin(label);
    try {
      const result = fn();
      this.commit();
      return result;
    } catch (err) {
      this.rollback(apply);
      throw err;
    }
  }

  undo(apply) {
    if (this.active || !this.undoStack.length) return null;
    const entry = this.undoStack.pop();
    this.applying = true;
    try {
      for (let i = entry.cells.length - 1; i >= 0; i--) {
        const c = entry.cells[i];
        apply(c, { id: c.oldId, meta: c.oldMeta, program: c.oldProgram || null });
      }
    } finally {
      this.applying = false;
    }
    this.redoStack.push(entry);
    while (this.redoStack.length > this.limit) this.redoStack.shift();
    return entry;
  }

  redo(apply) {
    if (this.active || !this.redoStack.length) return null;
    const entry = this.redoStack.pop();
    this.applying = true;
    try {
      for (const c of entry.cells) apply(c, { id: c.newId, meta: c.newMeta });
    } finally {
      this.applying = false;
    }
    this.undoStack.push(entry);
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    return entry;
  }
}
