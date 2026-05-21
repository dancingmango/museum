// db.js — thin IndexedDB wrapper
// Stores sessions and photo blobs separately for performance

const DB_NAME = 'MuseumCapture';
const DB_VERSION = 1;

let _db = null;

function openDB() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      // Sessions store: full session JSON (without photo blobs)
      if (!db.objectStoreNames.contains('sessions')) {
        db.createObjectStore('sessions', { keyPath: 'id' });
      }
      // Photos store: keyed by a composite key sessionId+photoKey
      if (!db.objectStoreNames.contains('photos')) {
        db.createObjectStore('photos', { keyPath: 'key' });
      }
    };
    req.onsuccess = e => { _db = e.target.result; resolve(_db); };
    req.onerror = () => reject(req.error);
  });
}

function tx(storeName, mode, fn) {
  return openDB().then(db => {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const store = transaction.objectStore(storeName);
      const req = fn(store);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  });
}

export const DB = {
  // Sessions (without photo data — photos stored separately)
  saveSession(session) {
    const lean = stripPhotos(session);
    return tx('sessions', 'readwrite', s => s.put(lean));
  },
  getSession(id) {
    return tx('sessions', 'readonly', s => s.get(id));
  },
  getAllSessions() {
    return openDB().then(db => new Promise((resolve, reject) => {
      const transaction = db.transaction('sessions', 'readonly');
      const store = transaction.objectStore('sessions');
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
  },
  deleteSession(id) {
    return openDB().then(db => new Promise((resolve, reject) => {
      const transaction = db.transaction(['sessions', 'photos'], 'readwrite');
      transaction.objectStore('sessions').delete(id);
      // Delete all photos for this session
      const photoStore = transaction.objectStore('photos');
      const range = IDBKeyRange.bound(id + '/', id + '/\uffff');
      const req = photoStore.openCursor(range);
      req.onsuccess = e => {
        const cursor = e.target.result;
        if (cursor) { cursor.delete(); cursor.continue(); }
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    }));
  },

  // Photos stored as { key: 'sessionId/photoKey', dataUrl, name }
  savePhoto(sessionId, photoKey, photoData) {
    if (!photoData) return Promise.resolve();
    return tx('photos', 'readwrite', s => s.put({
      key: `${sessionId}/${photoKey}`,
      ...photoData
    }));
  },
  getPhoto(sessionId, photoKey) {
    return tx('photos', 'readonly', s => s.get(`${sessionId}/${photoKey}`));
  },
  deletePhoto(sessionId, photoKey) {
    return tx('photos', 'readwrite', s => s.delete(`${sessionId}/${photoKey}`));
  }
};

// Strip photo dataUrls from session before storing (stored separately)
function stripPhotos(session) {
  const s = JSON.parse(JSON.stringify(session));
  if (s.gallery) s.gallery.photo = s.gallery.photo ? '__ref__' : null;
  (s.cases || []).forEach(c => {
    c.photo = c.photo ? '__ref__' : null;
    (c.objects || []).forEach(o => {
      o.photo = o.photo ? '__ref__' : null;
      o.labelPhoto = o.labelPhoto ? '__ref__' : null;
    });
  });
  return s;
}
