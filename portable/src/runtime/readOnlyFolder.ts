/**
 * Read-only mode: for browsers that cannot write to folders (Firefox, Safari) and PCs where IT has
 * blocked it. The person picks the data folder with an ordinary folder upload field (nothing is
 * uploaded: the browser just lets the page read those files), and this wraps the files in the same
 * folder-handle shape the rest of the app uses. Anything the app writes (cached picture sizes,
 * temporary files) stays in memory and is gone when the tab closes; the library itself is never
 * changed.
 */

const notFound = (n: string) => new DOMException(`${n} was not found`, 'NotFoundError');

class RoFile {
  readonly kind = 'file';
  constructor(
    readonly name: string,
    private data: Blob,
    private mtime: number,
  ) {}
  async getFile() {
    return this.data instanceof File && this.data.name === this.name ? this.data : new File([this.data], this.name, { lastModified: this.mtime });
  }
  async createWritable() {
    const parts: BlobPart[] = [];
    return {
      write: async (d: unknown) => {
        const w = d as { type?: string; data?: BlobPart };
        const v = w && typeof w === 'object' && w.type === 'write' ? (w.data as BlobPart) : (d as BlobPart);
        parts.push(v);
      },
      close: async () => {
        this.data = new Blob(parts);
        this.mtime = Date.now();
      },
      abort: async () => undefined,
    };
  }
  async queryPermission() {
    return 'granted' as PermissionState;
  }
  async requestPermission() {
    return 'granted' as PermissionState;
  }
}

class RoDir {
  readonly kind = 'directory';
  readonly children = new Map<string, RoDir | RoFile>();
  constructor(readonly name: string) {}
  async getDirectoryHandle(n: string, o: { create?: boolean } = {}) {
    let c = this.children.get(n);
    if (!c) {
      if (!o.create) throw notFound(n);
      c = new RoDir(n);
      this.children.set(n, c);
    }
    if (c.kind !== 'directory') throw new DOMException(`${n} is not a folder`, 'TypeMismatchError');
    return c;
  }
  async getFileHandle(n: string, o: { create?: boolean } = {}) {
    let c = this.children.get(n);
    if (!c) {
      if (!o.create) throw notFound(n);
      c = new RoFile(n, new Blob([]), Date.now());
      this.children.set(n, c);
    }
    if (c.kind !== 'file') throw new DOMException(`${n} is not a file`, 'TypeMismatchError');
    return c;
  }
  async removeEntry(n: string, o: { recursive?: boolean } = {}) {
    const c = this.children.get(n);
    if (!c) throw notFound(n);
    if (c.kind === 'directory' && c.children.size && !o.recursive) throw new DOMException(`${n} is not empty`, 'InvalidModificationError');
    this.children.delete(n);
  }
  async *keys() {
    yield* this.children.keys();
  }
  async *values() {
    yield* this.children.values();
  }
  async *entries() {
    yield* this.children.entries();
  }
  [Symbol.asyncIterator]() {
    return this.entries();
  }
  async queryPermission() {
    return 'granted' as PermissionState;
  }
  async requestPermission() {
    return 'granted' as PermissionState;
  }
}

/**
 * Builds the folder from the files the person picked, and returns the folder that holds the
 * library (sop-machine.db), wherever it is inside what they picked. Null if there is none.
 */
export function folderFromFiles(files: FileList | File[], dbFile: string): FileSystemDirectoryHandle | null {
  const root = new RoDir('');
  let best: { dir: RoDir; depth: number } | null = null;
  for (const f of Array.from(files)) {
    const parts = ((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name).split('/').filter(Boolean);
    let dir = root;
    for (const p of parts.slice(0, -1)) {
      let next = dir.children.get(p);
      if (!next || next.kind !== 'directory') {
        next = new RoDir(p);
        dir.children.set(p, next);
      }
      dir = next;
    }
    const name = parts[parts.length - 1];
    dir.children.set(name, new RoFile(name, f, f.lastModified));
    if (name === dbFile && (!best || parts.length < best.depth)) best = { dir, depth: parts.length };
  }
  return (best?.dir as unknown as FileSystemDirectoryHandle) ?? null;
}
