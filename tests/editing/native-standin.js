// A stand-in for the native side while the editing checks run in a plain browser:
// one scratch note, kept in memory.
(() => {
  let saved = 'x\n';
  const note = { id: '/notes/note.md', filePath: '/notes/note.md', fileName: 'note.md', title: 'note', snippet: '', folder: '/', modifiedAt: Date.now(), createdAt: Date.now(), frontmatter: {} };
  const known = {
    listNotesTree: () => ({ rootPath: '/notes', folders: [], allNotes: [note], trashNotes: [], trashCount: 0 }),
    readNote: () => ({ markdown: saved, frontmatter: {} }),
    saveNote: ({ markdown }) => { saved = markdown; return { conflict: false, markdown, snippet: '' }; },
    getNotesPath: () => '/notes',
    getZoomFactor: () => 1,
    getDateTimePreferences: () => ({ locale: 'en-US' }),
    loadFolderAppearances: () => null,
    searchNotes: () => [],
    searchExcerpts: () => [],
    listVersions: () => [],
    getShortcutSettings: () => ({ config: { command: true, control: true, alt: true, shift: false, key: 'N' }, defaultConfig: { command: true, control: true, alt: true, shift: false, key: 'N' }, available: true, label: '⌃⌥⌘N', isMac: true }),
  };
  window.scribeAPI = new Proxy({}, {
    get: (_target, name) => {
      if (known[name]) return async (...args) => known[name](...args);
      if (name.startsWith('on')) return () => () => {};
      return async () => undefined;
    }
  });
})();
