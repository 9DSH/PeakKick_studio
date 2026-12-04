const DB_NAME = 'peakkick-sound-samples';
const SAMPLE_STORE = 'samples';
const SETTINGS_STORE = 'settings';
let soundDirectory = null;
let storageMode = null;

function openDb() {
  if (!globalThis.indexedDB) return Promise.reject(new Error('IndexedDB is unavailable.'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SAMPLE_STORE)) db.createObjectStore(SAMPLE_STORE);
      if (!db.objectStoreNames.contains(SETTINGS_STORE)) db.createObjectStore(SETTINGS_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open sound storage.'));
  });
}

async function getSavedRoot() {
  if (soundDirectory) return soundDirectory;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(SETTINGS_STORE, 'readonly')
      .objectStore(SETTINGS_STORE).get('projectRoot');
    request.onsuccess = () => {
      soundDirectory = request.result || null;
      resolve(soundDirectory);
    };
    request.onerror = () => reject(request.error || new Error('Could not read the selected project folder.'));
  });
}

async function saveRoot(handle) {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(SETTINGS_STORE, 'readwrite');
    tx.objectStore(SETTINGS_STORE).put(handle, 'projectRoot');
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error || new Error('Could not remember the selected project folder.'));
  });
  soundDirectory = handle;
}

async function getStorageMode() {
  if (storageMode) return storageMode;
  const db = await openDb();
  storageMode = await new Promise((resolve, reject) => {
    const request = db.transaction(SETTINGS_STORE, 'readonly')
      .objectStore(SETTINGS_STORE).get('storageMode');
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error('Could not read sound storage settings.'));
  });
  return storageMode;
}

async function saveStorageMode(mode) {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(SETTINGS_STORE, 'readwrite');
    tx.objectStore(SETTINGS_STORE).put(mode, 'storageMode');
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error || new Error('Could not remember sound storage settings.'));
  });
  storageMode = mode;
}

async function serverRequest(fileName, method = 'GET', body = null) {
  const response = await fetch(`/__peakkick_sound/${encodeURIComponent(fileName)}`, {
    method,
    body,
    headers: body ? { 'Content-Type': body.type || 'application/octet-stream' } : undefined
  });
  if (!response.ok) {
    let detail = `Sound storage request failed (${response.status}).`;
    try {
      detail = (await response.json()).error || detail;
    } catch {
      // Keep the HTTP status message when the server response isn't JSON.
    }
    throw new Error(detail);
  }
  return response;
}

async function chooseLocalServerStorage() {
  const response = await fetch('/__peakkick_sound/status');
  if (!response.ok) throw new Error('Project-folder storage is unavailable. Restart this project with `npm run dev`, then retry.');
  const status = await response.json();
  await saveStorageMode('vite-local');
  await migrateLegacySamples();
  return status;
}

async function legacyEntries() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SAMPLE_STORE, 'readonly');
    const store = tx.objectStore(SAMPLE_STORE);
    const keysRequest = store.getAllKeys();
    const itemsRequest = store.getAll();
    tx.oncomplete = () => resolve(keysRequest.result.map((key, index) => [key, itemsRequest.result[index]]));
    tx.onerror = () => reject(tx.error || new Error('Could not read legacy uploaded sounds.'));
  });
}

async function deleteLegacySample(id) {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(SAMPLE_STORE, 'readwrite');
    tx.objectStore(SAMPLE_STORE).delete(id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error || new Error('Could not remove legacy sound data.'));
  });
}

async function getLegacySample(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(SAMPLE_STORE, 'readonly').objectStore(SAMPLE_STORE).get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error('Could not read legacy sound data.'));
  });
}

async function migrateLegacySamples() {
  for (const [id, blob] of await legacyEntries()) {
    if (!(blob instanceof Blob)) continue;
    await putSample(String(id), blob);
    await deleteLegacySample(id);
  }
}

async function grantedSoundDirectory(root, request = false) {
  const permission = { mode: 'readwrite' };
  let state = await root.queryPermission(permission);
  if (state !== 'granted' && request) state = await root.requestPermission(permission);
  if (state !== 'granted') return null;
  return root.getDirectoryHandle('sound', { create: request });
}

export async function chooseSoundDirectory() {
  if (typeof window.showDirectoryPicker !== 'function') {
    return chooseLocalServerStorage();
  }
  let root;
  try {
    root = await window.showDirectoryPicker({ mode: 'readwrite' });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    return chooseLocalServerStorage();
  }
  const sound = await grantedSoundDirectory(root, true);
  if (!sound) throw new Error('Write permission for the selected project folder was not granted.');
  await saveRoot(root);
  await saveStorageMode('filesystem');
  await migrateLegacySamples();
  return { projectName: root.name, soundName: sound.name };
}

export async function getSoundDirectoryStatus() {
  try {
    const mode = await getStorageMode();
    if (mode === 'vite-local') {
      const response = await fetch('/__peakkick_sound/status');
      if (!response.ok) return { projectName: null, soundName: null, permission: 'unavailable' };
      return response.json();
    }
    const root = await getSavedRoot();
    if (!root) return { projectName: null, soundName: null, permission: 'missing' };
    const sound = await grantedSoundDirectory(root);
    if (!sound) return { projectName: root.name, soundName: null, permission: 'needs-permission' };
    return { projectName: root.name, soundName: sound.name, permission: 'granted' };
  } catch {
    return { projectName: null, soundName: null, permission: 'unavailable' };
  }
}

function safeFileName(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9._-]+$/.test(id) || id === '.' || id === '..') {
    throw new Error('Invalid sound sample filename.');
  }
  return id;
}

async function fileFor(id, create = false) {
  const root = await getSavedRoot();
  if (!root) throw new Error('Choose the project folder before adding custom sounds.');
  const directory = await grantedSoundDirectory(root, false);
  if (!directory) throw new Error('Project folder permission has expired. Select the project folder again.');
  try {
    return await directory.getFileHandle(safeFileName(id), { create });
  } catch (error) {
    if (!create && error.name === 'NotFoundError') return null;
    throw error;
  }
}

export async function putSample(id, blob) {
  if (await getStorageMode() === 'vite-local') {
    await serverRequest(safeFileName(id), 'POST', blob);
    return;
  }
  const fileHandle = await fileFor(id, true);
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();
}

export async function getSample(id) {
  if (await getStorageMode().catch(() => null) === 'vite-local') {
    try {
      const response = await serverRequest(safeFileName(id));
      return await response.blob();
    } catch {
      return null;
    }
  }
  try {
    const fileHandle = await fileFor(id, false);
    if (fileHandle) return await fileHandle.getFile();
  } catch {
    // Legacy samples remain readable until the project folder is selected.
  }
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const request = db.transaction(SAMPLE_STORE, 'readonly').objectStore(SAMPLE_STORE).get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error('Could not read the sound sample.'));
    });
  } catch {
    return null;
  }
}

export async function deleteSample(id) {
  if (await getStorageMode() === 'vite-local') {
    await serverRequest(safeFileName(id), 'DELETE');
    await deleteLegacySample(id);
    return;
  }
  let fileHandle = null;
  try {
    fileHandle = await fileFor(id, false);
  } catch (error) {
    try {
      if (await getLegacySample(id)) {
        await deleteLegacySample(id);
        return;
      }
    } catch {
      // Re-throw the original permission or folder error below.
    }
    throw error;
  }
  if (fileHandle) {
    const root = await getSavedRoot();
    const directory = await grantedSoundDirectory(root, false);
    await directory.removeEntry(safeFileName(id));
  }
  await deleteLegacySample(id);
}
