import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function atomic(file: string, value: unknown) {
  writeFileSync(file + '.tmp', JSON.stringify(value));
  renameSync(file + '.tmp', file);
}

// A complete snapshot stays valid during compaction. A stale tail cannot
// override a newer base, even when interrupted between the two writes.
export function snapshots(dir: string) {
  const full = join(dir, 'state.json');
  const tail = join(dir, 'tail.json');
  let offset = -1;
  let generation = 0;
  function read() {
    const base = JSON.parse(readFileSync(full, 'utf8'));
    generation = base.generation ?? 0;
    if (!existsSync(tail)) return base;
    const delta = JSON.parse(readFileSync(tail, 'utf8'));
    if (delta.generation !== generation) return base;
    if (delta.offset !== base.rows.length)
      throw Error('Invalid checkpoint offset');
    return { ...delta.state, rows: base.rows.concat(delta.state.rows) };
  }
  function write(state: { rows: unknown[]; finished?: number }, force = false) {
    if (
      force ||
      offset < 0 ||
      state.finished ||
      state.rows.length - offset >= 128
    ) {
      generation++;
      atomic(full, { ...state, generation });
      offset = state.rows.length;
    } else {
      atomic(tail, {
        generation,
        offset,
        state: { ...state, rows: state.rows.slice(offset) },
      });
    }
  }
  return { read, write };
}
