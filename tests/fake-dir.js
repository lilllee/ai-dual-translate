// 테스트용 가짜 폴더: File System Access API 의 폴더 핸들처럼 움직이는, 메모리 안의 폴더.
//   fakeDir({ "a.md": "내용", "하위": fakeDir() }, { closeFailures: 2 })
// options
//   closeFailures: 처음 N 번의 close 가 InvalidStateError 로 실패한다 (Obsidian 이 새 파일을 건드릴 때의 모습)
//   closeError:    모든 close 가 이 이름의 오류로 실패한다
//   unreadable:    읽으면 오류가 나는 파일 이름들
//   emptyWrites:   처음 N 번의 close 가 성공한 척하지만 파일은 비어 있다
// 검사용: dir.read(name) → 내용 또는 undefined, dir.names() → 이름 목록
export function fakeDir(files = {}, options = {}) {
  const entries = new Map(Object.entries(files));
  let closeFailures = options.closeFailures ?? 0;
  let emptyWrites = options.emptyWrites ?? 0;
  const fail = (name) => new DOMException(name, name);
  const missing = (name) => !entries.has(name);

  const fileHandle = (name) => ({
    kind: "file",
    name,
    async getFile() {
      if (options.unreadable?.includes(name)) throw fail("NotReadableError");
      const bytes = new TextEncoder().encode(entries.get(name));
      const view = (part) => ({ size: part.length, text: async () => new TextDecoder().decode(part) });
      return { ...view(bytes), slice: (start, end) => view(bytes.slice(start, end)) };
    },
    async createWritable() {
      let pending = "";
      return {
        async write(data) {
          pending += data;
        },
        // 진짜 API 처럼: close 가 성공해야 내용이 바뀐다. 실패하면 있던 내용이 그대로다.
        async close() {
          if (options.closeError) throw fail(options.closeError);
          if (closeFailures > 0) {
            closeFailures--;
            throw fail("InvalidStateError");
          }
          entries.set(name, emptyWrites-- > 0 ? "" : pending);
        },
      };
    },
  });

  return {
    kind: "directory",
    name: options.name ?? "",
    async *entries() {
      for (const [name, value] of entries) yield [name, typeof value === "string" ? fileHandle(name) : value];
    },
    async getDirectoryHandle(name, { create = false } = {}) {
      if (missing(name)) {
        if (!create) throw fail("NotFoundError");
        entries.set(name, fakeDir());
      }
      if (typeof entries.get(name) === "string") throw fail("TypeMismatchError");
      return entries.get(name);
    },
    // 진짜 API 처럼: create 로 만들면 그 자리에서 빈 파일이 생긴다.
    async getFileHandle(name, { create = false } = {}) {
      if (missing(name)) {
        if (!create) throw fail("NotFoundError");
        entries.set(name, "");
      }
      if (typeof entries.get(name) !== "string") throw fail("TypeMismatchError");
      return fileHandle(name);
    },
    async removeEntry(name) {
      if (!entries.delete(name)) throw fail("NotFoundError");
    },
    read: (name) => (typeof entries.get(name) === "string" ? entries.get(name) : undefined),
    names: () => [...entries.keys()],
  };
}
