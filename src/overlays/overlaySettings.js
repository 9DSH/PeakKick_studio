import matchRules from '../rules/matchRules.js';

const clamp = (value, min, max, fallback) =>
  Number.isFinite(+value) ? Math.max(min, Math.min(max, +value)) : fallback;

export function normalizeOverlaySettings(meta) {
  const source = meta?.overlays && typeof meta.overlays === 'object' ? meta.overlays : {};
  const defaults = matchRules.overlays;
  const notifications = source.notifications && typeof source.notifications === 'object' ? source.notifications : {};
  const summary = source.summary && typeof source.summary === 'object' ? source.summary : {};
  const goalPopup = source.goalPopup && typeof source.goalPopup === 'object' ? source.goalPopup : {};
  const stinger = source.stinger && typeof source.stinger === 'object' ? source.stinger : {};
  const hex = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback; 
  return {
    channelLogo: typeof source.channelLogo === 'string' ? source.channelLogo : defaults.channelLogo,
    notifications: {
      enabled: notifications.enabled !== false,
      duration: clamp(notifications.duration, 1, 8, defaults.notifications.duration),
      width: clamp(notifications.width, 320, 1000, defaults.notifications.width),
      height: clamp(notifications.height, 60, 180, defaults.notifications.height),
      y: clamp(notifications.y, 0, 1920, defaults.notifications.y),
      accent: {
        substitution: notifications.accent?.substitution || defaults.notifications.accent.substitution,
      },
      fontSize: clamp(notifications.fontSize, 14, 36, defaults.notifications.fontSize),
      animation: ['none', 'slide', 'fade', 'slideFade'].includes(notifications.animation)
        ? notifications.animation : defaults.notifications.animation,
      fields: {
        avatar: notifications.fields?.avatar !== false,
        name: notifications.fields?.name !== false,
        number: notifications.fields?.number !== false,
        minute: notifications.fields?.minute !== false
      },
      items: Array.isArray(notifications.items) ? notifications.items.map((item) => ({
        ...item,
        duration: clamp(item.duration, 1, 8, defaults.notifications.duration),
        visible: item.visible !== false
      })) : null
    },
    summary: {
      enabled: summary.enabled !== false,
      firstHalfEnabled: summary.firstHalfEnabled !== false,
      fullTimeEnabled: summary.fullTimeEnabled !== false,
      seconds: clamp(summary.seconds, 1, 60, defaults.summary.seconds),
      firstHalfSeconds: clamp(summary.firstHalfSeconds ?? summary.seconds, 1, 60, defaults.summary.seconds),
      fullTimeSeconds: clamp(summary.fullTimeSeconds ?? summary.seconds, 1, 60, defaults.summary.seconds),
      blur: clamp(summary.blur, 0, 40, defaults.summary.blur),
      panelSize: clamp(summary.panelSize, 0.45, 1, defaults.summary.panelSize),
      logoSize: clamp(summary.logoSize, 80, 360, defaults.summary.logoSize)
    },

    stinger: {
      enabled: stinger.enabled !== false,
      duration: clamp(stinger.duration, 0.6, 4, defaults.stinger.duration),
      logoSize: clamp(stinger.logoSize, 120, 900, defaults.stinger.logoSize),
      colorA: hex(stinger.colorA, defaults.stinger.colorA),
      colorB: hex(stinger.colorB, defaults.stinger.colorB)
    },
    cardPopup: {
      enabled: source.cardPopup?.enabled !== false,
      duration: clamp(source.cardPopup?.duration, 1, 15, defaults.cardPopup.duration),
      size: clamp(source.cardPopup?.size, 0.6, 1.5, defaults.cardPopup.size)
    },
    goalPopup: {
      enabled: goalPopup.enabled !== false,
      delay: clamp(goalPopup.delay, 0, 6, defaults.goalPopup.delay),
      duration: clamp(goalPopup.duration, defaults.popup?.minSeconds ?? 1, 6, defaults.goalPopup.duration),
      cardSize: clamp(goalPopup.cardSize, 0.5, 1.5, defaults.goalPopup.cardSize),
      x: clamp(goalPopup.x, 0, 1080, defaults.goalPopup.x),
      y: clamp(goalPopup.y, 0, 1920, defaults.goalPopup.y),
      logoSize: clamp(goalPopup.logoSize, 80, 360, defaults.goalPopup.logoSize)
    }
  };
}
