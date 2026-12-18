const logoCache = new Map();

export function loadLogo(path) {
  if (!path) return null;
  const cached = logoCache.get(path);
  if (cached && cached.complete && cached.naturalWidth > 0) return cached;
  if (cached === false) logoCache.delete(path);
  const image = new Image();
  image.onload = () => logoCache.set(path, image);
  image.onerror = () => logoCache.set(path, false);
  image.src = path;
  return logoCache.has(path) ? logoCache.get(path) : null;
}
