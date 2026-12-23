const STORE = 'videos';

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('peakkick-videos', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run(mode, action) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = action(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const putVideo = (id, blob) => run('readwrite', (s) => s.put(blob, id));
export const getVideo = (id) => run('readonly', (s) => s.get(id));
export const deleteVideo = (id) => run('readwrite', (s) => s.delete(id));
