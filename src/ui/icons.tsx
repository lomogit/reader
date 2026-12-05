/** Small line icons, drawn in the current text colour; emoji would look different on every system. */

const paths = {
  listen: 'M4 14v-2a8 8 0 0 1 16 0v2M4 14h3v6H5a1 1 0 0 1-1-1zM20 14h-3v6h2a1 1 0 0 0 1-1z',
  play: 'M7 5l12 7-12 7z',
  pause: 'M7 5h3v14H7zM14 5h3v14h-3z',
  prev: 'M18 6l-8 6 8 6zM7 6v12',
  next: 'M6 6l8 6-8 6zM17 6v12',
  stop: 'M6 6h12v12H6z',
} as const;

const FILLED = new Set<keyof typeof paths>(['play', 'pause', 'prev', 'next', 'stop']);

export function Icon({ name }: { name: keyof typeof paths }) {
  const filled = FILLED.has(name);
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 1.5 : 2}
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
