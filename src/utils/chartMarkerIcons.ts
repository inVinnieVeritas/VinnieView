export interface ChartMarkerIconDefinition {
  /** Canonical saved marker ID (preserves existing saved annotations and recent IDs) */
  id: string;
  /** Human-readable accessible name */
  label: string;
  /** Inner SVG markup authored on a uniform 36x36 viewBox */
  body: string;
}

const SVG_VIEWBOX = '0 0 36 36';
const CANVAS_RASTER_SIZE = 144;

const ICON_DEFINITIONS: readonly ChartMarkerIconDefinition[] = [
  // ── Symbols & Flags ────────────────────────────────────────────────────────
  {
    id: '🏁',
    label: 'Checkered Flag',
    body: `
      <defs>
        <linearGradient id="cm-flag-pole" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#e2e8f0"/>
          <stop offset="55%" stop-color="#94a3b8"/>
          <stop offset="100%" stop-color="#64748b"/>
        </linearGradient>
        <clipPath id="cm-flag-clip">
          <path d="M11 6.5 C15.2 4.3, 19.6 8.3, 24.4 6.5 C27 5.5, 29.4 6.1, 31 7.1 L31 20.6 C29.2 19.6, 26.8 19.2, 24.2 20.2 C19.5 22, 15.2 18, 11 20.2 Z"/>
        </clipPath>
      </defs>
      <rect x="6.5" y="4.5" width="3.2" height="27.5" rx="1.6" fill="url(#cm-flag-pole)" stroke="#1e293b" stroke-width="0.6"/>
      <circle cx="8.1" cy="4.8" r="2.2" fill="#f8fafc" stroke="#475569" stroke-width="0.8"/>
      <g clip-path="url(#cm-flag-clip)">
        <rect x="10.5" y="4.5" width="21" height="18" fill="#f8fafc"/>
        <rect x="11" y="5.5" width="5" height="5" fill="#1e293b"/>
        <rect x="21" y="5.5" width="5" height="5" fill="#1e293b"/>
        <rect x="16" y="10.5" width="5" height="5" fill="#1e293b"/>
        <rect x="26" y="10.5" width="5.5" height="5" fill="#1e293b"/>
        <rect x="11" y="15.5" width="5" height="5.5" fill="#1e293b"/>
        <rect x="21" y="15.5" width="5" height="5.5" fill="#1e293b"/>
        <path d="M11 6.5 C15.2 4.3, 19.6 8.3, 24.4 6.5 C27 5.5, 29.4 6.1, 31 7.1 L31 20.6 C29.2 19.6, 26.8 19.2, 24.2 20.2 C19.5 22, 15.2 18, 11 20.2 Z" fill="rgba(255,255,255,0.08)"/>
      </g>
      <path d="M11 6.5 C15.2 4.3, 19.6 8.3, 24.4 6.5 C27 5.5, 29.4 6.1, 31 7.1 L31 20.6 C29.2 19.6, 26.8 19.2, 24.2 20.2 C19.5 22, 15.2 18, 11 20.2 Z" fill="none" stroke="#cbd5e1" stroke-width="1.2" stroke-linejoin="round"/>
    `,
  },
  {
    id: '✅',
    label: 'Checkmark',
    body: `
      <defs>
        <linearGradient id="cm-check-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#34d399"/>
          <stop offset="55%" stop-color="#10b981"/>
          <stop offset="100%" stop-color="#047857"/>
        </linearGradient>
      </defs>
      <rect x="3.5" y="3.5" width="29" height="29" rx="7.5" fill="url(#cm-check-bg)" stroke="#6ee7b7" stroke-opacity="0.55" stroke-width="1.1"/>
      <path d="M10.5 18.6 L15.6 23.8 L26 12.6" fill="none" stroke="#ffffff" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>
    `,
  },
  {
    id: '❌',
    label: 'Cross Mark',
    body: `
      <defs>
        <linearGradient id="cm-cross-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fb7185"/>
          <stop offset="55%" stop-color="#f43f5e"/>
          <stop offset="100%" stop-color="#be123c"/>
        </linearGradient>
      </defs>
      <rect x="3.5" y="3.5" width="29" height="29" rx="7.5" fill="url(#cm-cross-bg)" stroke="#fda4af" stroke-opacity="0.55" stroke-width="1.1"/>
      <path d="M12.2 12.2 L23.8 23.8 M23.8 12.2 L12.2 23.8" fill="none" stroke="#ffffff" stroke-width="3.6" stroke-linecap="round"/>
    `,
  },
  {
    id: '✈️',
    label: 'Airplane',
    body: `
      <defs>
        <linearGradient id="cm-plane-body" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#f8fafc"/>
          <stop offset="60%" stop-color="#cbd5e1"/>
          <stop offset="100%" stop-color="#94a3b8"/>
        </linearGradient>
        <linearGradient id="cm-plane-wing" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#60a5fa"/>
          <stop offset="100%" stop-color="#2563eb"/>
        </linearGradient>
      </defs>
      <path d="M18.2 14.2 L5.2 10.2 C4.1 9.9, 3.8 11.2, 4.7 12 L13.8 18.2 Z" fill="url(#cm-plane-wing)"/>
      <path d="M21.8 17.8 L25.8 30.8 C26.1 31.9, 24.8 32.2, 24 31.3 L17.8 22.2 Z" fill="url(#cm-plane-wing)"/>
      <path d="M10.4 23 L5.4 22.8 L7.4 25.8 L10.2 28.6 L13.2 30.6 L13 25.6 Z" fill="#3b82f6"/>
      <path d="M31.2 4.8 C32.6 6.2, 31.4 10.6, 26.8 15.2 L13.8 28.2 C12.4 29.6, 10.3 29.8, 9.2 28.7 L7.3 26.8 C6.2 25.7, 6.4 23.6, 7.8 22.2 L20.8 9.2 C25.4 4.6, 29.8 3.4, 31.2 4.8 Z" fill="url(#cm-plane-body)" stroke="#475569" stroke-width="0.7"/>
      <path d="M26.5 7.2 C27.8 6.8, 28.9 7.6, 28.8 9.2 L25.8 11.4 C24.9 10.4, 25.3 8.1, 26.5 7.2 Z" fill="#0ea5e9"/>
      <path d="M14.2 19.6 L21.4 12.4" stroke="#ffffff" stroke-opacity="0.75" stroke-width="1.3" stroke-linecap="round"/>
    `,
  },
  {
    id: '🚀',
    label: 'Rocket',
    body: `
      <defs>
        <linearGradient id="cm-rocket-body" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#f8fafc"/>
          <stop offset="65%" stop-color="#cbd5e1"/>
          <stop offset="100%" stop-color="#94a3b8"/>
        </linearGradient>
        <linearGradient id="cm-rocket-red" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#fb7185"/>
          <stop offset="100%" stop-color="#dc2626"/>
        </linearGradient>
        <linearGradient id="cm-rocket-flame" x1="1" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fef08a"/>
          <stop offset="48%" stop-color="#f97316"/>
          <stop offset="100%" stop-color="#ef4444"/>
        </linearGradient>
      </defs>
      <path d="M11.6 24.4 C7.2 25.5, 4.4 28.2, 4 32 C7.8 31.6, 10.5 28.8, 11.6 24.4 Z" fill="url(#cm-rocket-flame)"/>
      <path d="M11.1 24.9 C8.5 25.7, 7 27.3, 6.7 29.3 C8.7 29, 10.3 27.5, 11.1 24.9 Z" fill="#fef9c3"/>
      <path d="M13.5 14.5 L6.5 16.5 L9.8 21.8 L15.4 19.2 Z" fill="url(#cm-rocket-red)"/>
      <path d="M21.5 22.5 L19.5 29.5 L14.2 26.2 L16.8 20.6 Z" fill="url(#cm-rocket-red)"/>
      <path d="M31.5 4.5 C25.2 4.7, 19.3 7.6, 14.5 12.6 L10.3 18.2 L17.8 25.7 L23.4 21.5 C28.4 16.7, 31.3 10.8, 31.5 4.5 Z" fill="url(#cm-rocket-body)" stroke="#475569" stroke-width="0.7" stroke-linejoin="round"/>
      <path d="M31.5 4.5 C28 4.6, 24.9 5.5, 22.3 7 L29 13.7 C30.5 11.1, 31.4 8, 31.5 4.5 Z" fill="url(#cm-rocket-red)"/>
      <path d="M10.1 19.6 L16.4 25.9 L14.1 27.6 L8.4 21.9 Z" fill="#475569"/>
      <circle cx="21.2" cy="14.8" r="3.4" fill="#38bdf8" stroke="#1e3a8a" stroke-width="1.4"/>
      <circle cx="20.2" cy="13.8" r="1" fill="#e0f2fe"/>
    `,
  },
  {
    id: '🎯',
    label: 'Bullseye Target',
    body: `
      <defs>
        <linearGradient id="cm-target-red" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fb7185"/>
          <stop offset="100%" stop-color="#dc2626"/>
        </linearGradient>
      </defs>
      <circle cx="17" cy="19" r="13.5" fill="url(#cm-target-red)" stroke="#fda4af" stroke-opacity="0.45" stroke-width="0.9"/>
      <circle cx="17" cy="19" r="9.6" fill="#f8fafc"/>
      <circle cx="17" cy="19" r="6" fill="url(#cm-target-red)"/>
      <circle cx="17" cy="19" r="2.7" fill="#fef08a"/>
      <line x1="17.2" y1="18.8" x2="29.5" y2="6.5" stroke="#0f172a" stroke-width="3.2" stroke-linecap="round"/>
      <line x1="17.2" y1="18.8" x2="29.5" y2="6.5" stroke="#38bdf8" stroke-width="1.9" stroke-linecap="round"/>
      <path d="M26.5 9.5 L25.2 4.3 L29.2 3.2 L30.2 6.8 Z" fill="#22d3ee"/>
      <path d="M26.5 9.5 L31.7 10.8 L32.8 6.8 L29.2 5.8 Z" fill="#0284c7"/>
    `,
  },
  {
    id: '⚠️',
    label: 'Warning',
    body: `
      <defs>
        <linearGradient id="cm-warn-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fde047"/>
          <stop offset="60%" stop-color="#f59e0b"/>
          <stop offset="100%" stop-color="#d97706"/>
        </linearGradient>
      </defs>
      <path d="M16.1 5.2 C16.9 3.7, 19.1 3.7, 19.9 5.2 L32.2 28.4 C33 29.9, 31.9 31.8, 30.2 31.8 L5.8 31.8 C4.1 31.8, 3 29.9, 3.8 28.4 Z" fill="url(#cm-warn-bg)" stroke="#fef08a" stroke-opacity="0.7" stroke-width="1.1" stroke-linejoin="round"/>
      <rect x="16.3" y="12.2" width="3.4" height="10.2" rx="1.7" fill="#18181b"/>
      <circle cx="18" cy="26.4" r="2" fill="#18181b"/>
    `,
  },
  {
    id: '❓',
    label: 'Question Mark',
    body: `
      <defs>
        <linearGradient id="cm-q-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fb7185"/>
          <stop offset="55%" stop-color="#f43f5e"/>
          <stop offset="100%" stop-color="#be123c"/>
        </linearGradient>
      </defs>
      <path d="M11.6 12.6 C11.6 8.3, 14.5 5.4, 18.6 5.4 C22.8 5.4, 25.7 8.1, 25.7 11.9 C25.7 15.1, 23.7 16.9, 21.3 18.5 C19.9 19.5, 19.4 20.5, 19.4 22.2" fill="none" stroke="url(#cm-q-fill)" stroke-width="5.2" stroke-linecap="round"/>
      <path d="M11.6 12.6 C11.6 8.3, 14.5 5.4, 18.6 5.4 C22.8 5.4, 25.7 8.1, 25.7 11.9 C25.7 15.1, 23.7 16.9, 21.3 18.5 C19.9 19.5, 19.4 20.5, 19.4 22.2" fill="none" stroke="#ffe4e6" stroke-opacity="0.45" stroke-width="1.2" stroke-linecap="round"/>
      <circle cx="19.2" cy="28.8" r="3" fill="url(#cm-q-fill)" stroke="#fda4af" stroke-opacity="0.55" stroke-width="0.9"/>
    `,
  },
  {
    id: '❗',
    label: 'Exclamation Mark',
    body: `
      <defs>
        <linearGradient id="cm-excl-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fb7185"/>
          <stop offset="55%" stop-color="#ef4444"/>
          <stop offset="100%" stop-color="#b91c1c"/>
        </linearGradient>
      </defs>
      <rect x="14.9" y="4.8" width="6.2" height="17.8" rx="3.1" fill="url(#cm-excl-fill)" stroke="#fecaca" stroke-opacity="0.5" stroke-width="1"/>
      <rect x="16.3" y="6.8" width="1.6" height="9" rx="0.8" fill="#ffe4e6" fill-opacity="0.45"/>
      <circle cx="18" cy="28.6" r="3.2" fill="url(#cm-excl-fill)" stroke="#fecaca" stroke-opacity="0.5" stroke-width="1"/>
    `,
  },
  {
    id: '⭐',
    label: 'Star',
    body: `
      <defs>
        <linearGradient id="cm-star-gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#fef08a"/>
          <stop offset="50%" stop-color="#fbbf24"/>
          <stop offset="100%" stop-color="#d97706"/>
        </linearGradient>
      </defs>
      <path d="M18 3.6 L22.2 12.1 L31.6 13.5 L24.8 20.1 L26.4 29.5 L18 25.1 L9.6 29.5 L11.2 20.1 L4.4 13.5 L13.8 12.1 Z" fill="url(#cm-star-gold)" stroke="#fef9c3" stroke-opacity="0.65" stroke-width="1" stroke-linejoin="round"/>
      <path d="M18 5.2 L21.1 12.7 L18 18 Z" fill="#ffffff" fill-opacity="0.28"/>
    `,
  },
  {
    id: '🔥',
    label: 'Fire',
    body: `
      <defs>
        <linearGradient id="cm-fire-outer" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fb923c"/>
          <stop offset="55%" stop-color="#f97316"/>
          <stop offset="100%" stop-color="#dc2626"/>
        </linearGradient>
        <linearGradient id="cm-fire-inner" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fef9c3"/>
          <stop offset="55%" stop-color="#fde047"/>
          <stop offset="100%" stop-color="#f59e0b"/>
        </linearGradient>
      </defs>
      <path d="M19.3 3.4 C20.4 8.6, 16.5 11.4, 15.2 13.6 C14.5 11.6, 14.3 9.7, 13.3 8.1 C9.2 11.2, 6.8 16.4, 7.2 21.5 C7.7 27.6, 12.5 32.4, 18.4 32.4 C24.5 32.4, 29.1 27.5, 29.1 21.4 C29.1 14.3, 24.4 7.7, 19.3 3.4 Z" fill="url(#cm-fire-outer)" stroke="#fed7aa" stroke-opacity="0.45" stroke-width="0.9"/>
      <path d="M18.6 15.3 C16.6 18.2, 13.6 20.5, 13.6 24.6 C13.6 28.2, 15.9 30.7, 18.7 30.7 C21.8 30.7, 24.1 28.1, 24.1 24.7 C24.1 21.1, 21.1 18.3, 18.6 15.3 Z" fill="url(#cm-fire-inner)"/>
      <path d="M18.5 22.1 C17.3 23.8, 16.3 25.1, 16.3 26.8 C16.3 28.4, 17.3 29.5, 18.6 29.5 C20 29.5, 21 28.3, 21 26.8 C21 25, 19.7 23.7, 18.5 22.1 Z" fill="#fffbeb"/>
    `,
  },
  {
    id: '📍',
    label: 'Location Pin',
    body: `
      <defs>
        <linearGradient id="cm-pin-head" x1="0.2" y1="0.1" x2="0.8" y2="0.9">
          <stop offset="0%" stop-color="#fb7185"/>
          <stop offset="55%" stop-color="#ef4444"/>
          <stop offset="100%" stop-color="#991b1b"/>
        </linearGradient>
        <linearGradient id="cm-pin-needle" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#f1f5f9"/>
          <stop offset="100%" stop-color="#64748b"/>
        </linearGradient>
      </defs>
      <path d="M16.8 18.4 L19.2 20.8 L7.2 31.8 C6.4 32.5, 5.4 31.5, 6.1 30.7 Z" fill="url(#cm-pin-needle)" stroke="#334155" stroke-width="0.6"/>
      <circle cx="21.5" cy="13.5" r="8.8" fill="url(#cm-pin-head)" stroke="#fecaca" stroke-opacity="0.5" stroke-width="1"/>
      <ellipse cx="18.6" cy="10.4" rx="3" ry="1.9" transform="rotate(-35 18.6 10.4)" fill="#ffffff" fill-opacity="0.5"/>
    `,
  },
  {
    id: '🔒',
    label: 'Padlock',
    body: `
      <defs>
        <linearGradient id="cm-lock-body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fde047"/>
          <stop offset="55%" stop-color="#f59e0b"/>
          <stop offset="100%" stop-color="#b45309"/>
        </linearGradient>
        <linearGradient id="cm-lock-shackle" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#e2e8f0"/>
          <stop offset="50%" stop-color="#cbd5e1"/>
          <stop offset="100%" stop-color="#94a3b8"/>
        </linearGradient>
      </defs>
      <path d="M11.6 16.5 L11.6 11.4 C11.6 7.4, 14.4 4.6, 18 4.6 C21.6 4.6, 24.4 7.4, 24.4 11.4 L24.4 16.5" fill="none" stroke="url(#cm-lock-shackle)" stroke-width="3.6" stroke-linecap="round"/>
      <rect x="6.5" y="15.2" width="23" height="16.8" rx="4" fill="url(#cm-lock-body)" stroke="#fef08a" stroke-opacity="0.55" stroke-width="1"/>
      <circle cx="18" cy="22.1" r="2.3" fill="#451a03"/>
      <path d="M16.9 23.4 L16.4 27.6 L19.6 27.6 L19.1 23.4 Z" fill="#451a03"/>
    `,
  },
  {
    id: '⬆️',
    label: 'Up Arrow',
    body: `
      <defs>
        <linearGradient id="cm-up-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#34d399"/>
          <stop offset="55%" stop-color="#10b981"/>
          <stop offset="100%" stop-color="#047857"/>
        </linearGradient>
      </defs>
      <rect x="3.5" y="3.5" width="29" height="29" rx="7.5" fill="url(#cm-up-bg)" stroke="#6ee7b7" stroke-opacity="0.55" stroke-width="1.1"/>
      <path d="M18 9.2 L26.2 17.8 L21.2 17.8 L21.2 26.6 L14.8 26.6 L14.8 17.8 L9.8 17.8 Z" fill="#ffffff"/>
    `,
  },
  {
    id: '⬇️',
    label: 'Down Arrow',
    body: `
      <defs>
        <linearGradient id="cm-down-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fb7185"/>
          <stop offset="55%" stop-color="#f43f5e"/>
          <stop offset="100%" stop-color="#be123c"/>
        </linearGradient>
      </defs>
      <rect x="3.5" y="3.5" width="29" height="29" rx="7.5" fill="url(#cm-down-bg)" stroke="#fda4af" stroke-opacity="0.55" stroke-width="1.1"/>
      <path d="M18 26.8 L26.2 18.2 L21.2 18.2 L21.2 9.4 L14.8 9.4 L14.8 18.2 L9.8 18.2 Z" fill="#ffffff"/>
    `,
  },
  {
    id: '➡️',
    label: 'Right Arrow',
    body: `
      <defs>
        <linearGradient id="cm-right-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#60a5fa"/>
          <stop offset="55%" stop-color="#3b82f6"/>
          <stop offset="100%" stop-color="#1d4ed8"/>
        </linearGradient>
      </defs>
      <rect x="3.5" y="3.5" width="29" height="29" rx="7.5" fill="url(#cm-right-bg)" stroke="#93c5fd" stroke-opacity="0.55" stroke-width="1.1"/>
      <path d="M26.8 18 L18.2 9.8 L18.2 14.8 L9.4 14.8 L9.4 21.2 L18.2 21.2 L18.2 26.2 Z" fill="#ffffff"/>
    `,
  },
  {
    id: '⬅️',
    label: 'Left Arrow',
    body: `
      <defs>
        <linearGradient id="cm-left-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#60a5fa"/>
          <stop offset="55%" stop-color="#3b82f6"/>
          <stop offset="100%" stop-color="#1d4ed8"/>
        </linearGradient>
      </defs>
      <rect x="3.5" y="3.5" width="29" height="29" rx="7.5" fill="url(#cm-left-bg)" stroke="#93c5fd" stroke-opacity="0.55" stroke-width="1.1"/>
      <path d="M9.2 18 L17.8 9.8 L17.8 14.8 L26.6 14.8 L26.6 21.2 L17.8 21.2 L17.8 26.2 Z" fill="#ffffff"/>
    `,
  },

  // ── Gestures & Smileys ─────────────────────────────────────────────────────
  {
    id: '👍',
    label: 'Thumbs Up',
    body: `
      <defs>
        <linearGradient id="cm-tup-skin" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#fde047"/>
          <stop offset="65%" stop-color="#fbbf24"/>
          <stop offset="100%" stop-color="#d97706"/>
        </linearGradient>
      </defs>
      <rect x="4" y="16.5" width="6.2" height="14" rx="2.2" fill="#3b82f6" stroke="#93c5fd" stroke-opacity="0.5" stroke-width="0.9"/>
      <path d="M11.6 17.2 L16.2 8.2 C17 6.5, 19.6 6.6, 20.3 8.4 C20.8 9.7, 20.1 12.1, 19.5 14.2 L27.6 14.2 C29.8 14.2, 31.1 16, 30.7 18 C31.4 19, 31.2 21.1, 29.8 22.1 C30.4 23.4, 29.7 25.4, 28.2 26 C28.5 27.6, 27.2 29.6, 25 29.6 L13.4 29.6 C12.4 29.6, 11.6 28.8, 11.6 27.8 Z" fill="url(#cm-tup-skin)" stroke="#92400e" stroke-opacity="0.5" stroke-width="0.85" stroke-linejoin="round"/>
      <path d="M23.5 18.2 L29.2 18.2 M23.2 22.1 L28.4 22.1 M22.8 25.9 L27.2 25.9" stroke="#b45309" stroke-opacity="0.55" stroke-width="1.1" stroke-linecap="round"/>
    `,
  },
  {
    id: '👎',
    label: 'Thumbs Down',
    body: `
      <defs>
        <linearGradient id="cm-tdn-skin" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#fde047"/>
          <stop offset="65%" stop-color="#fbbf24"/>
          <stop offset="100%" stop-color="#d97706"/>
        </linearGradient>
      </defs>
      <rect x="4" y="5.5" width="6.2" height="14" rx="2.2" fill="#3b82f6" stroke="#93c5fd" stroke-opacity="0.5" stroke-width="0.9"/>
      <path d="M11.6 18.8 L16.2 27.8 C17 29.5, 19.6 29.4, 20.3 27.6 C20.8 26.3, 20.1 23.9, 19.5 21.8 L27.6 21.8 C29.8 21.8, 31.1 20, 30.7 18 C31.4 17, 31.2 14.9, 29.8 13.9 C30.4 12.6, 29.7 10.6, 28.2 10 C28.5 8.4, 27.2 6.4, 25 6.4 L13.4 6.4 C12.4 6.4, 11.6 7.2, 11.6 8.2 Z" fill="url(#cm-tdn-skin)" stroke="#92400e" stroke-opacity="0.5" stroke-width="0.85" stroke-linejoin="round"/>
      <path d="M23.5 17.8 L29.2 17.8 M23.2 13.9 L28.4 13.9 M22.8 10.1 L27.2 10.1" stroke="#b45309" stroke-opacity="0.55" stroke-width="1.1" stroke-linecap="round"/>
    `,
  },
  {
    id: '👀',
    label: 'Eyes',
    body: `
      <ellipse cx="11" cy="18" rx="6.8" ry="10.2" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.2"/>
      <ellipse cx="25" cy="18" rx="6.8" ry="10.2" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.2"/>
      <circle cx="13.2" cy="18.2" r="4.1" fill="#0f172a"/>
      <circle cx="27.2" cy="18.2" r="4.1" fill="#0f172a"/>
      <circle cx="12.1" cy="16.4" r="1.4" fill="#ffffff"/>
      <circle cx="26.1" cy="16.4" r="1.4" fill="#ffffff"/>
    `,
  },
  {
    id: '💀',
    label: 'Skull',
    body: `
      <defs>
        <linearGradient id="cm-skull-bone" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#ffffff"/>
          <stop offset="70%" stop-color="#e2e8f0"/>
          <stop offset="100%" stop-color="#cbd5e1"/>
        </linearGradient>
      </defs>
      <path d="M18 4 C10.4 4, 5.2 9.4, 5.2 16.5 C5.2 20.6, 7.2 23.7, 10.2 25.6 L10.2 29.8 C10.2 31.1, 11.3 32, 12.6 32 L23.4 32 C24.7 32, 25.8 31.1, 25.8 29.8 L25.8 25.6 C28.8 23.7, 30.8 20.6, 30.8 16.5 C30.8 9.4, 25.6 4, 18 4 Z" fill="url(#cm-skull-bone)" stroke="#64748b" stroke-width="1"/>
      <ellipse cx="12.7" cy="17.2" rx="3.4" ry="3.8" fill="#1e293b"/>
      <ellipse cx="23.3" cy="17.2" rx="3.4" ry="3.8" fill="#1e293b"/>
      <path d="M18 20.8 L16.2 24.4 L19.8 24.4 Z" fill="#1e293b"/>
      <line x1="14.2" y1="27.5" x2="14.2" y2="31.5" stroke="#475569" stroke-width="1.6" stroke-linecap="round"/>
      <line x1="18" y1="27.5" x2="18" y2="31.5" stroke="#475569" stroke-width="1.6" stroke-linecap="round"/>
      <line x1="21.8" y1="27.5" x2="21.8" y2="31.5" stroke="#475569" stroke-width="1.6" stroke-linecap="round"/>
    `,
  },
  {
    id: '🤡',
    label: 'Clown Face',
    body: `
      <circle cx="6.2" cy="13.5" r="4.2" fill="#ef4444"/>
      <circle cx="8.2" cy="9.2" r="3.4" fill="#dc2626"/>
      <circle cx="29.8" cy="13.5" r="4.2" fill="#ef4444"/>
      <circle cx="27.8" cy="9.2" r="3.4" fill="#dc2626"/>
      <circle cx="18" cy="18.6" r="13" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1"/>
      <circle cx="10.4" cy="20.6" r="2.6" fill="#fda4af" fill-opacity="0.75"/>
      <circle cx="25.6" cy="20.6" r="2.6" fill="#fda4af" fill-opacity="0.75"/>
      <path d="M10.4 11.6 Q13.2 9.4 15.6 11.6" fill="none" stroke="#2563eb" stroke-width="1.7" stroke-linecap="round"/>
      <path d="M20.4 11.6 Q22.8 9.4 25.6 11.6" fill="none" stroke="#2563eb" stroke-width="1.7" stroke-linecap="round"/>
      <circle cx="13.1" cy="15.2" r="1.9" fill="#0f172a"/>
      <circle cx="22.9" cy="15.2" r="1.9" fill="#0f172a"/>
      <circle cx="18" cy="19.2" r="3.1" fill="#ef4444"/>
      <circle cx="17" cy="18.2" r="0.9" fill="#fecaca"/>
      <path d="M11.8 24 C13.5 27.6, 22.5 27.6, 24.2 24" fill="none" stroke="#dc2626" stroke-width="2.6" stroke-linecap="round"/>
    `,
  },
  {
    id: '😎',
    label: 'Cool Sunglasses',
    body: `
      <defs>
        <linearGradient id="cm-cool-face" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fef08a"/>
          <stop offset="55%" stop-color="#fbbf24"/>
          <stop offset="100%" stop-color="#d97706"/>
        </linearGradient>
      </defs>
      <circle cx="18" cy="18" r="14.2" fill="url(#cm-cool-face)" stroke="#fde68a" stroke-opacity="0.55" stroke-width="1"/>
      <path d="M4.5 13.4 L31.5 13.4 L30.6 16 L29.4 16 C28.9 19.4, 26.7 21.4, 23.7 21.4 C20.7 21.4, 19.1 19.6, 18.7 16.4 L17.3 16.4 C16.9 19.6, 15.3 21.4, 12.3 21.4 C9.3 21.4, 7.1 19.4, 6.6 16 L5.4 16 Z" fill="#0f172a" stroke="#475569" stroke-width="0.9"/>
      <path d="M8.6 15.2 L12 15.2 L9.7 19.2 L7.8 19.2 Z" fill="#38bdf8" fill-opacity="0.45"/>
      <path d="M20.6 15.2 L24 15.2 L21.7 19.2 L19.8 19.2 Z" fill="#38bdf8" fill-opacity="0.45"/>
      <path d="M12.5 24.4 C14.5 27.1, 21.5 27.1, 23.5 24.4" fill="none" stroke="#78350f" stroke-width="2.2" stroke-linecap="round"/>
    `,
  },
  {
    id: '🤑',
    label: 'Money-Mouth Face',
    body: `
      <defs>
        <linearGradient id="cm-money-face" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fef08a"/>
          <stop offset="55%" stop-color="#fbbf24"/>
          <stop offset="100%" stop-color="#d97706"/>
        </linearGradient>
      </defs>
      <circle cx="18" cy="18" r="14.2" fill="url(#cm-money-face)" stroke="#fde68a" stroke-opacity="0.55" stroke-width="1"/>
      <text x="12.2" y="17.8" text-anchor="middle" font-family="Arial, sans-serif" font-weight="900" font-size="11.5" fill="#15803d">$</text>
      <text x="23.8" y="17.8" text-anchor="middle" font-family="Arial, sans-serif" font-weight="900" font-size="11.5" fill="#15803d">$</text>
      <path d="M11 22.2 C13 26.8, 23 26.8, 25 22.2 Z" fill="#78350f"/>
      <path d="M14.3 23.6 L21.7 23.6 L21.7 29.8 C21.7 31.8, 19.9 33, 18 33 C16.1 33, 14.3 31.8, 14.3 29.8 Z" fill="#22c55e" stroke="#14532d" stroke-width="0.9"/>
      <text x="18" y="30.4" text-anchor="middle" font-family="Arial, sans-serif" font-weight="900" font-size="7.2" fill="#f0fdf4">$</text>
    `,
  },
  {
    id: '😱',
    label: 'Shocked Face',
    body: `
      <defs>
        <linearGradient id="cm-shock-face" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#60a5fa"/>
          <stop offset="46%" stop-color="#bfdbfe"/>
          <stop offset="68%" stop-color="#fde047"/>
          <stop offset="100%" stop-color="#f59e0b"/>
        </linearGradient>
      </defs>
      <circle cx="18" cy="17.6" r="13.8" fill="url(#cm-shock-face)" stroke="#bae6fd" stroke-opacity="0.5" stroke-width="1"/>
      <ellipse cx="12.6" cy="14.8" rx="2.6" ry="3.4" fill="#ffffff" stroke="#1e3a8a" stroke-width="0.9"/>
      <ellipse cx="23.4" cy="14.8" rx="2.6" ry="3.4" fill="#ffffff" stroke="#1e3a8a" stroke-width="0.9"/>
      <circle cx="12.6" cy="15.1" r="1.2" fill="#0f172a"/>
      <circle cx="23.4" cy="15.1" r="1.2" fill="#0f172a"/>
      <ellipse cx="18" cy="24.5" rx="3.9" ry="5.2" fill="#451a03"/>
      <path d="M5.4 20.5 C3.7 21.8, 4.1 26.8, 7.6 30.2 C9 31.5, 11.4 30.6, 11 28.5 L9.8 22.8 C9.4 21, 7 19.3, 5.4 20.5 Z" fill="#fbbf24" stroke="#b45309" stroke-width="0.9"/>
      <path d="M30.6 20.5 C32.3 21.8, 31.9 26.8, 28.4 30.2 C27 31.5, 24.6 30.6, 25 28.5 L26.2 22.8 C26.6 21, 29 19.3, 30.6 20.5 Z" fill="#fbbf24" stroke="#b45309" stroke-width="0.9"/>
    `,
  },

  // ── Currency & Finance ─────────────────────────────────────────────────────
  {
    id: '💰',
    label: 'Money Bag',
    body: `
      <defs>
        <linearGradient id="cm-bag-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fde68a"/>
          <stop offset="50%" stop-color="#f59e0b"/>
          <stop offset="100%" stop-color="#b45309"/>
        </linearGradient>
      </defs>
      <path d="M13.5 5.4 C15.2 4.4, 16.7 6.3, 18 6.3 C19.3 6.3, 20.8 4.4, 22.5 5.4 L24.5 9.8 L11.5 9.8 Z" fill="#fbbf24" stroke="#92400e" stroke-width="0.8" stroke-linejoin="round"/>
      <path d="M12.5 11.2 C7.4 14.4, 5.4 19.6, 6.2 25.1 C6.9 29.6, 11.1 32.2, 18 32.2 C24.9 32.2, 29.1 29.6, 29.8 25.1 C30.6 19.6, 28.6 14.4, 23.5 11.2 Z" fill="url(#cm-bag-fill)" stroke="#fef3c7" stroke-opacity="0.5" stroke-width="0.9"/>
      <rect x="11.5" y="9.4" width="13" height="2.8" rx="1.4" fill="#ef4444" stroke="#991b1b" stroke-width="0.6"/>
      <text x="18" y="26.5" text-anchor="middle" font-family="Arial, sans-serif" font-weight="900" font-size="14.5" fill="#14532d">$</text>
    `,
  },
  {
    id: '💵',
    label: 'Dollar Banknote',
    body: `
      <defs>
        <linearGradient id="cm-bill-green" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#4ade80"/>
          <stop offset="55%" stop-color="#22c55e"/>
          <stop offset="100%" stop-color="#15803d"/>
        </linearGradient>
      </defs>
      <rect x="3.2" y="10.8" width="29.6" height="17.8" rx="2.8" fill="#166534" stroke="#4ade80" stroke-opacity="0.35" stroke-width="0.8"/>
      <rect x="3.2" y="7.8" width="29.6" height="17.8" rx="2.8" fill="url(#cm-bill-green)" stroke="#bbf7d0" stroke-opacity="0.65" stroke-width="1"/>
      <rect x="6" y="10.4" width="24" height="12.6" rx="1.4" fill="none" stroke="#dcfce7" stroke-opacity="0.7" stroke-width="1"/>
      <rect x="14.2" y="7.8" width="7.6" height="20.8" rx="1" fill="#fde047" stroke="#ca8a04" stroke-width="0.8"/>
      <text x="18" y="20.8" text-anchor="middle" font-family="Arial, sans-serif" font-weight="900" font-size="11.5" fill="#14532d">$</text>
    `,
  },
  {
    id: '🪙',
    label: 'Gold Coin',
    body: `
      <defs>
        <linearGradient id="cm-coin-outer" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#fef08a"/>
          <stop offset="50%" stop-color="#f59e0b"/>
          <stop offset="100%" stop-color="#b45309"/>
        </linearGradient>
        <linearGradient id="cm-coin-inner" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#fde047"/>
          <stop offset="100%" stop-color="#d97706"/>
        </linearGradient>
      </defs>
      <circle cx="18" cy="18" r="14" fill="url(#cm-coin-outer)" stroke="#fef9c3" stroke-opacity="0.75" stroke-width="1.1"/>
      <circle cx="18" cy="18" r="10.4" fill="url(#cm-coin-inner)" stroke="#92400e" stroke-opacity="0.45" stroke-width="1.1"/>
      <path d="M10.8 11.4 L15.2 7.8 L22.5 25.8 L18.1 28.6 Z" fill="#ffffff" fill-opacity="0.16"/>
      <text x="18" y="23.2" text-anchor="middle" font-family="Arial, sans-serif" font-weight="900" font-size="15.5" fill="#78350f">$</text>
    `,
  },
  {
    id: '📈',
    label: 'Chart Increasing',
    body: `
      <defs>
        <linearGradient id="cm-chart-up-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#10b981" stop-opacity="0.45"/>
          <stop offset="100%" stop-color="#10b981" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      <rect x="3.5" y="4.5" width="29" height="27" rx="4.5" fill="#1e293b" stroke="#64748b" stroke-width="1.2"/>
      <path d="M9.5 6 L9.5 30 M16 6 L16 30 M22.5 6 L22.5 30 M29 6 L29 30 M5 12.5 L31 12.5 M5 19 L31 19 M5 25.5 L31 25.5" stroke="#334155" stroke-width="0.7"/>
      <path d="M7.5 26.5 L14.5 19.5 L19.5 22.8 L28.2 11.2 L28.2 29 L7.5 29 Z" fill="url(#cm-chart-up-area)"/>
      <path d="M7.5 26.5 L14.5 19.5 L19.5 22.8 L28.2 11.2" fill="none" stroke="#34d399" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M23.6 10.6 L28.8 10.4 L28.5 15.6" fill="none" stroke="#34d399" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
    `,
  },
  {
    id: '📉',
    label: 'Chart Decreasing',
    body: `
      <defs>
        <linearGradient id="cm-chart-dn-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#f43f5e" stop-opacity="0.45"/>
          <stop offset="100%" stop-color="#f43f5e" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      <rect x="3.5" y="4.5" width="29" height="27" rx="4.5" fill="#1e293b" stroke="#64748b" stroke-width="1.2"/>
      <path d="M9.5 6 L9.5 30 M16 6 L16 30 M22.5 6 L22.5 30 M29 6 L29 30 M5 12.5 L31 12.5 M5 19 L31 19 M5 25.5 L31 25.5" stroke="#334155" stroke-width="0.7"/>
      <path d="M7.5 10.8 L14.5 18.2 L19.5 14.5 L28.2 25.5 L28.2 29 L7.5 29 Z" fill="url(#cm-chart-dn-area)"/>
      <path d="M7.5 10.8 L14.5 18.2 L19.5 14.5 L28.2 25.5" fill="none" stroke="#fb7185" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M23.6 26 L28.8 26.2 L28.5 21" fill="none" stroke="#fb7185" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
    `,
  },
  {
    id: '💎',
    label: 'Diamond',
    body: `
      <polygon points="10,6.5 26,6.5 32.5,14.5 18,31 3.5,14.5" fill="#38bdf8" stroke="#bae6fd" stroke-width="1" stroke-linejoin="round"/>
      <polygon points="10,6.5 18,6.5 14,14.5 3.5,14.5" fill="#bae6fd"/>
      <polygon points="18,6.5 26,6.5 32.5,14.5 22,14.5" fill="#7dd3fc"/>
      <polygon points="14,14.5 22,14.5 18,6.5" fill="#e0f2fe"/>
      <polygon points="14,14.5 22,14.5 18,31" fill="#0ea5e9"/>
      <polygon points="3.5,14.5 14,14.5 18,31" fill="#38bdf8"/>
      <polygon points="22,14.5 32.5,14.5 18,31" fill="#0284c7"/>
    `,
  },
  {
    id: '🐻',
    label: 'Bear',
    body: `
      <defs>
        <linearGradient id="cm-bear-fur" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#c27849"/>
          <stop offset="60%" stop-color="#9a552c"/>
          <stop offset="100%" stop-color="#6b3419"/>
        </linearGradient>
      </defs>
      <circle cx="8.6" cy="9.4" r="5" fill="#9a552c" stroke="#e2b48d" stroke-opacity="0.55" stroke-width="0.9"/>
      <circle cx="8.6" cy="9.4" r="2.5" fill="#f3cfa7"/>
      <circle cx="27.4" cy="9.4" r="5" fill="#9a552c" stroke="#e2b48d" stroke-opacity="0.55" stroke-width="0.9"/>
      <circle cx="27.4" cy="9.4" r="2.5" fill="#f3cfa7"/>
      <circle cx="18" cy="19.2" r="12.6" fill="url(#cm-bear-fur)" stroke="#e2b48d" stroke-opacity="0.55" stroke-width="1"/>
      <ellipse cx="18" cy="23.4" rx="5.8" ry="4.5" fill="#f3cfa7"/>
      <circle cx="12.7" cy="16.4" r="1.8" fill="#1c1917"/>
      <circle cx="12.2" cy="15.8" r="0.55" fill="#ffffff"/>
      <circle cx="23.3" cy="16.4" r="1.8" fill="#1c1917"/>
      <circle cx="22.8" cy="15.8" r="0.55" fill="#ffffff"/>
      <ellipse cx="18" cy="21.4" rx="2.6" ry="1.8" fill="#1c1917"/>
      <path d="M18 23.2 L18 25.1 M15.6 25.4 C16.6 26.2, 17.4 25.9, 18 25.1 C18.6 25.9, 19.4 26.2, 20.4 25.4" fill="none" stroke="#451a03" stroke-width="1.3" stroke-linecap="round"/>
    `,
  },
  {
    id: '🐂',
    label: 'Bull',
    body: `
      <defs>
        <linearGradient id="cm-bull-head" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#34d399"/>
          <stop offset="55%" stop-color="#10b981"/>
          <stop offset="100%" stop-color="#047857"/>
        </linearGradient>
        <linearGradient id="cm-bull-horn" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fef9c3"/>
          <stop offset="100%" stop-color="#d4d4d8"/>
        </linearGradient>
      </defs>
      <path d="M11 12.2 C6.4 11.4, 3.6 7.8, 4.6 4.2 C6.5 6.8, 9.2 8.2, 13.5 8.8 Z" fill="url(#cm-bull-horn)" stroke="#64748b" stroke-width="0.7" stroke-linejoin="round"/>
      <path d="M25 12.2 C29.6 11.4, 32.4 7.8, 31.4 4.2 C29.5 6.8, 26.8 8.2, 22.5 8.8 Z" fill="url(#cm-bull-horn)" stroke="#64748b" stroke-width="0.7" stroke-linejoin="round"/>
      <path d="M7.8 14.2 L11.4 13 L10.8 17.6 Z" fill="#059669"/>
      <path d="M28.2 14.2 L24.6 13 L25.2 17.6 Z" fill="#059669"/>
      <path d="M11 9.8 C13.5 8.3, 22.5 8.3, 25 9.8 L27.6 19.6 C27.8 21.8, 25.4 25.8, 22.6 27.6 L13.4 27.6 C10.6 25.8, 8.2 21.8, 8.4 19.6 Z" fill="url(#cm-bull-head)" stroke="#6ee7b7" stroke-opacity="0.55" stroke-width="1" stroke-linejoin="round"/>
      <ellipse cx="18" cy="24.5" rx="6.2" ry="4.4" fill="#a7f3d0" stroke="#047857" stroke-width="0.8"/>
      <circle cx="13.2" cy="16.8" r="1.7" fill="#0f172a"/>
      <circle cx="22.8" cy="16.8" r="1.7" fill="#0f172a"/>
      <circle cx="15.7" cy="24.2" r="1.2" fill="#064e3b"/>
      <circle cx="20.3" cy="24.2" r="1.2" fill="#064e3b"/>
      <path d="M15.4 27.2 A2.8 2.8 0 1 0 20.6 27.2" fill="none" stroke="#fbbf24" stroke-width="2" stroke-linecap="round"/>
    `,
  },
];

/** Maps variation-selector-stripped legacy strings to canonical marker IDs */
const SYMBOL_ALIASES = new Map<string, string>();
const ICON_BY_ID = new Map<string, ChartMarkerIconDefinition>();

for (const def of ICON_DEFINITIONS) {
  ICON_BY_ID.set(def.id, def);
  const stripped = def.id.replace(/\uFE0F/g, '');
  if (stripped !== def.id) {
    SYMBOL_ALIASES.set(stripped, def.id);
  }
}

export function normalizeChartMarkerSymbol(symbol: string): string {
  const trimmed = typeof symbol === 'string' ? symbol.trim() : '';
  if (!trimmed) return '';
  if (ICON_BY_ID.has(trimmed)) return trimmed;
  const alias = SYMBOL_ALIASES.get(trimmed.replace(/\uFE0F/g, ''));
  return alias ?? trimmed;
}

export function getChartMarkerIconDefinition(symbol: string): ChartMarkerIconDefinition | null {
  const canonical = normalizeChartMarkerSymbol(symbol);
  return ICON_BY_ID.get(canonical) ?? null;
}

export function getChartMarkerLabel(symbol: string): string {
  const def = getChartMarkerIconDefinition(symbol);
  if (def) return def.label;
  return symbol.trim() || 'Chart Marker';
}

export function getChartMarkerSvgString(
  symbol: string,
  size: number = CANVAS_RASTER_SIZE
): string | null {
  const def = getChartMarkerIconDefinition(symbol);
  if (!def) return null;
  const safeSize = Math.max(16, Math.round(size));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${SVG_VIEWBOX}" width="${safeSize}" height="${safeSize}">${def.body.trim()}</svg>`;
}

const dataUriCache = new Map<string, string>();

export function getChartMarkerDataUri(symbol: string): string | null {
  const canonical = normalizeChartMarkerSymbol(symbol);
  if (!canonical) return null;
  const cached = dataUriCache.get(canonical);
  if (cached) return cached;

  const svg = getChartMarkerSvgString(canonical, CANVAS_RASTER_SIZE);
  if (!svg) return null;

  const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  dataUriCache.set(canonical, uri);
  return uri;
}

interface CachedCanvasImage {
  image: HTMLImageElement;
  loaded: boolean;
  failed: boolean;
  listeners: Set<() => void>;
}

const canvasImageCache = new Map<string, CachedCanvasImage>();

export function getChartMarkerCanvasImage(
  symbol: string,
  onLoad?: () => void
): HTMLImageElement | null {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return null;
  }

  const canonical = normalizeChartMarkerSymbol(symbol);
  if (!canonical) return null;

  const existing = canvasImageCache.get(canonical);
  if (existing) {
    if (existing.loaded && !existing.failed) {
      return existing.image;
    }
    if (!existing.failed && onLoad) {
      existing.listeners.add(onLoad);
    }
    return null;
  }

  const uri = getChartMarkerDataUri(canonical);
  if (!uri) return null;

  const img = new Image();
  img.decoding = 'async';
  const entry: CachedCanvasImage = {
    image: img,
    loaded: false,
    failed: false,
    listeners: new Set(),
  };
  if (onLoad) {
    entry.listeners.add(onLoad);
  }
  canvasImageCache.set(canonical, entry);

  img.onload = () => {
    entry.loaded = true;
    const callbacks = Array.from(entry.listeners);
    entry.listeners.clear();
    for (const cb of callbacks) {
      try {
        cb();
      } catch {
        // Ignore stale redraw listeners
      }
    }
  };
  img.onerror = () => {
    entry.failed = true;
    entry.listeners.clear();
  };
  img.src = uri;

  if (img.complete && img.naturalWidth > 0) {
    entry.loaded = true;
    entry.listeners.clear();
    return img;
  }

  return null;
}

let preloaded = false;

export function preloadChartMarkerImages(): void {
  if (preloaded || typeof window === 'undefined' || typeof Image === 'undefined') return;
  preloaded = true;
  for (const def of ICON_DEFINITIONS) {
    getChartMarkerCanvasImage(def.id);
  }
}

export const ALL_CHART_MARKER_IDS: readonly string[] = ICON_DEFINITIONS.map((def) => def.id);
