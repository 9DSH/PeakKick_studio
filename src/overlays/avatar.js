const imageCache = new Map();

export function drawAvatar(ctx, player, teamColor, x, y, radius) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#17232a';
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);

  const src = player?.photo?.src || player?.photo;
  if (typeof src === 'string' && src) {
    let image = imageCache.get(src);
    if (!image) {
      image = new Image();
      image.src = src;
      imageCache.set(src, image);
    }
    if (image.complete && image.naturalWidth) {
      const zoom = Number(player?.photo?.zoom ?? player?.zoom ?? 1);
      const shiftX = Number(player?.photo?.x ?? player?.x ?? 0);
      const shiftY = Number(player?.photo?.y ?? player?.y ?? 0);
      const side = Math.min(image.naturalWidth, image.naturalHeight) / zoom;
      const sx = (image.naturalWidth - side) / 2 - shiftX;
      const sy = (image.naturalHeight - side) / 2 - shiftY;
      ctx.drawImage(image, sx, sy, side, side, x - radius, y - radius, radius * 2, radius * 2);
      ctx.restore();
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = teamColor || '#ffffff';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
      return;
    }
  }

  ctx.strokeStyle = teamColor || '#ffffff';
  ctx.fillStyle = teamColor || '#dce8ec';
  ctx.lineWidth = Math.max(2, radius * 0.08);
  ctx.beginPath();
  ctx.arc(x, y - radius * 0.35, radius * 0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x - radius * 0.42, y + radius * 0.55);
  ctx.quadraticCurveTo(x - radius * 0.38, y - radius * 0.05, x, y - radius * 0.05);
  ctx.quadraticCurveTo(x + radius * 0.38, y - radius * 0.05, x + radius * 0.42, y + radius * 0.55);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.strokeStyle = teamColor || '#ffffff';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
}
