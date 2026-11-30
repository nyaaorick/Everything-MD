// storage.js — 通过 Dexie 访问管理器的 IndexedDB 数据

const Storage = (() => {
  const db = new Dexie('EverythingMD_DB');
  db.version(1).stores({
    folders: 'id, parentId',
    docs: 'id, folderId',
    contents: 'id',
    highlights: 'id, docId',
    assets: 'id'
  });

  let _folders = {};
  let _docs = {};

  function generateId(prefix = '') {
    return prefix + Date.now().toString(36) + Math.random().toString(36).substr(2, 6);
  }

  async function init() {
    await db.open();
    const folderArr = await db.folders.toArray();
    const docArr = await db.docs.toArray();
    _folders = {};
    folderArr.forEach(f => _folders[f.id] = f);
    _docs = {};
    docArr.forEach(d => _docs[d.id] = d);

    // Drop legacy text-only highlights. They were located by searching for their text, which
    // could not survive a selection crossing an inline element; they carry no block/offset
    // anchor and cannot be converted.
    await db.highlights.filter(h => h.start === undefined).delete();
  }

  function getFolders() { return { ..._folders }; }

  async function createFolder(name, parentId = null) {
    const id = generateId('f_');
    const folder = { id, name, parentId, order: Date.now(), createdAt: Date.now() };
    await db.folders.put(folder);
    _folders[id] = folder;
    return folder;
  }

  async function renameFolder(id, newName) {
    if (!_folders[id]) return;
    await db.folders.update(id, { name: newName });
    _folders[id].name = newName;
  }

  async function deleteFolder(id) {
    if (!_folders[id]) return;
    const parentId = _folders[id].parentId;

    const subfs = await db.folders.where('parentId').equals(id).toArray();
    for (const f of subfs) {
      await db.folders.update(f.id, { parentId });
      if (_folders[f.id]) _folders[f.id].parentId = parentId;
    }

    const subdocs = await db.docs.where('folderId').equals(id).toArray();
    for (const d of subdocs) {
      await db.docs.update(d.id, { folderId: parentId });
      if (_docs[d.id]) _docs[d.id].folderId = parentId;
    }

    await db.folders.delete(id);
    delete _folders[id];
  }

  function getDocMeta() { return { ..._docs }; }

  async function getDocContent(id) {
    const record = await db.contents.get(id);
    return record ? record.content : '';
  }

  async function createDoc(title, content = '', folderId = null) {
    const id = generateId('d_');
    const now = Date.now();
    const meta = { id, title, folderId, isBookmarked: false, createdAt: now, updatedAt: now };

    await db.transaction('rw', db.docs, db.contents, async () => {
      await db.docs.put(meta);
      await db.contents.put({ id, content });
    });

    _docs[id] = meta;
    return meta;
  }

  async function updateDocContent(id, content) {
    if (!_docs[id]) return;
    const now = Date.now();
    await db.transaction('rw', db.docs, db.contents, async () => {
      await db.docs.update(id, { updatedAt: now });
      await db.contents.put({ id, content });
    });
    _docs[id].updatedAt = now;
  }

  async function updateDocMeta(id, changes) {
    if (!_docs[id]) return;
    changes.updatedAt = Date.now();
    await db.docs.update(id, changes);
    Object.assign(_docs[id], changes);
  }

  async function deleteDoc(id) {
    if (!_docs[id]) return;
    await db.transaction('rw', db.docs, db.contents, db.highlights, async () => {
      await db.docs.delete(id);
      await db.contents.delete(id);
      await db.highlights.where('docId').equals(id).delete();
    });
    delete _docs[id];
  }

  async function toggleBookmark(id) {
    if (!_docs[id]) return false;
    const newState = !_docs[id].isBookmarked;
    const now = Date.now();
    await db.docs.update(id, { isBookmarked: newState, updatedAt: now });
    _docs[id].isBookmarked = newState;
    _docs[id].updatedAt = now;
    return newState;
  }

  async function getHighlights(docId) {
    return await db.highlights.where('docId').equals(docId).toArray();
  }

  async function addHighlight(docId, highlight) {
    highlight.id = generateId('hl_');
    highlight.docId = docId;
    await db.highlights.put(highlight);
    return highlight;
  }

  async function removeHighlight(docId, highlightId) {
    await db.highlights.delete(highlightId);
  }

  async function searchDocs(query) {
    if (!query || !query.trim()) return [];
    const q = query.toLowerCase().trim();
    const results = [];

    await db.contents.each(record => {
      const doc = _docs[record.id];
      if (!doc) return;
      let score = 0;
      if (doc.title.toLowerCase().includes(q)) score += 10;
      if (record.content.toLowerCase().includes(q)) score += 5;

      if (score > 0) {
        results.push({
          ...doc,
          score,
          snippet: _extractSnippet(record.content, q)
        });
      }
    });

    return results.sort((a, b) => b.score - a.score);
  }

  function _extractSnippet(content, query) {
    const idx = content.toLowerCase().indexOf(query);
    if (idx === -1) return content.substring(0, 80) + (content.length > 80 ? '...' : '');
    const start = Math.max(0, idx - 30);
    const end = Math.min(content.length, idx + query.length + 50);
    return (start > 0 ? '...' : '') + content.substring(start, end) + (end < content.length ? '...' : '');
  }

  // Save pure binary asset (Blob/File/Uint8Array) and return relative physical path
  async function saveAsset(blobData, filenameOrExt = 'png') {
    if (!blobData) {
      throw new Error('saveAsset failed: blobData is required');
    }

    let relativePath;
    if (typeof filenameOrExt === 'string' && filenameOrExt.includes('.')) {
      const cleanName = filenameOrExt.replace(/^[./\\]+/, '').replace(/^assets\//, '');
      relativePath = `assets/${cleanName}`;
    } else {
      const ext = (typeof filenameOrExt === 'string' ? filenameOrExt : 'png').replace(/^\./, '') || 'png';
      const cleanId = generateId('img_');
      relativePath = `assets/${cleanId}.${ext}`;
    }

    let blob = blobData;
    if (blobData instanceof Uint8Array || blobData instanceof ArrayBuffer) {
      blob = new Blob([blobData]);
    }

    await db.assets.put({ id: relativePath, data: blob });
    return relativePath;
  }

  // Recognize a local asset reference (assets/..., ./assets/..., local://...)
  function isLocalAssetRef(ref) {
    return typeof ref === 'string' && /^(?:\.\/)?assets\/|^local:\/\//.test(ref);
  }

  // Strip local asset ref prefixes (local://, ./, assets/) down to the bare filename
  function normalizeAssetPath(ref) {
    return (ref || '').replace(/^local:\/\//, '').replace(/^\.\//, '').replace(/^assets\//, '');
  }

  async function getAsset(assetPathOrId) {
    if (!assetPathOrId) return null;
    const bareName = normalizeAssetPath(assetPathOrId);
    let record = await db.assets.get(`assets/${bareName}`);
    if (!record) {
      record = await db.assets.get(bareName);
    }
    return record ? record.data : null;
  }

  return {
    db,
    init,
    generateId,
    getFolders, createFolder, renameFolder, deleteFolder,
    getDocMeta, getDocContent, createDoc, updateDocContent, updateDocMeta, deleteDoc, toggleBookmark,
    getHighlights, addHighlight, removeHighlight,
    searchDocs,
    saveAsset, getAsset, isLocalAssetRef, normalizeAssetPath
  };
})();
