const DB_NAME = 'PeakKickReplayStudio';
const STORE_NAME = 'projects';
const DB_VERSION = 1;
const CURRENT_KEY = 'current-project';
export const LEGACY_STORAGE_KEY = 'peakkick-studio-v3';

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open project storage.'));
  });
}

export async function loadProject() {
  let db;
  try {
    db = await openDatabase();
  } catch (error) {
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      try {
        return { project: JSON.parse(legacy), migrated: false, warning: error.message };
      } catch (parseError) {
        throw new Error(`Could not read legacy project: ${parseError.message}`);
      }
    }
    throw error;
  }
  try {
    const stored = await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const request = transaction.objectStore(STORE_NAME).get(CURRENT_KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not read the saved project.'));
    });
    if (stored) return { project: stored, migrated: false };
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!legacy) return { project: null, migrated: false };
    let project;
    try {
      project = JSON.parse(legacy);
    } catch (parseError) {
      throw new Error(`Could not read legacy project: ${parseError.message}`);
    }
    await saveProject(project);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    return { project, migrated: true };
  } finally {
    db.close();
  }
}

export async function saveProject(project) {
  const db = await openDatabase();
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put(structuredClone(project), CURRENT_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('Could not save the project.'));
      transaction.onabort = () => reject(transaction.error || new Error('Project save was cancelled.'));
    });
  } finally {
    db.close();
  }
}

export async function deleteProject() {
  const db = await openDatabase();
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).delete(CURRENT_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('Could not clear project storage.'));
    });
  } finally {
    db.close();
  }
  localStorage.removeItem(LEGACY_STORAGE_KEY);
}
