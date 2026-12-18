const logoCache = new Map();

export function loadLogo(path) {
  if (!path) return null;
  if (logoCache.has(path)) return logoCache.get(path);
  const image = new Image();
  image.onload = () => logoCache.set(path, image);
  image.onerror = () => logoCache.set(path, null);
  image.src = path;
  return logoCache.has(path) ? logoCache.get(path) : null;
}
