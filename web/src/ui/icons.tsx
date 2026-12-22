const PATHS = {
  eye: 'M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  eyeOff: 'M4 4l16 16 M9.9 5.7A10 10 0 0 1 12 5.5c6.4 0 10 6.5 10 6.5a17 17 0 0 1-3 3.7 M6.3 7.7A16.500 16.500 0 0 0 2 12s3.600 6.500 10 6.500a10 10 0 0 0 4-.8 M10 10a3 3 0 0 0 4 4',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  copy: 'M9 9h10v11H9z M15 9V4H5v11h4',
  left: 'M14.500 6l-6 6 6 6',
  right: 'M9.500 6l6 6-6 6',
  up: 'M12 19V5 M6 11l6-6 6 6',
  down: 'M12 5v14 M6 13l6 6 6-6',
  dots: 'M5 11.200a.8.8 0 1 0 0 1.600.8.8 0 0 0 0-1.600Z M12 11.200a.8.8 0 1 0 0 1.600.8.8 0 0 0 0-1.600Z M19 11.200a.8.8 0 1 0 0 1.600.8.8 0 0 0 0-1.600Z',
  plus: 'M12 5v14 M5 12h14',
  close: 'M6 6l12 12 M18 6L6 18',
  trash: 'M4 7h16 M9 7V4h6v3 M6.500 7l1 13h9l1-13 M10 11v5 M14 11v5',
  play: 'M8 5.500v13l10.500-6.500z',
  file: 'M6 3h8l4 4v14H6z M14 3v4h4',
  download: 'M12 4v11 M7 10.500l5 5 5-5 M5 20h14',
  image: 'M4 5h16v14H4z M4 16l4.500-4.500 4 4L15 13l5 5 M15.500 9.500h.01',
  text: 'M5 6h14 M5 12h14 M5 18h9',
  list: 'M9 6h11 M9 12h11 M9 18h11 M4.500 6h.01 M4.500 12h.01 M4.500 18h.01',
  ordered: 'M10 6h10 M10 12h10 M10 18h10 M4 4.500l1.500-.8V9 M3.800 14.500c.4-1.300 2.700-1.200 2.500.3-.1.900-1.700 1.900-2.500 3.200h2.700',
  code: 'M8 7l-5 5 5 5 M16 7l5 5-5 5',
  inlineCode: 'M9 8l-4 4 4 4 M15 8l4 4-4 4',
  link: 'M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700l-1.500 1.500 M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700l1.500-1.500',
  table: 'M4 5h16v14H4z M4 10h16 M4 14.500h16 M12 5v14',
  tip: 'M9 18h6 M10 21h4 M12 3a6 6 0 0 0-3.500 10.900c.7.5 1 1.100 1 2.100h5c0-1 .3-1.600 1-2.100A6 6 0 0 0 12 3Z',
  warning: 'M12 4L2.500 20h19z M12 10v5 M12 17.500h.01',
  settings: 'M4 7h9 M17 7h3 M4 17h3 M11 17h9 M15 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z M9 19.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z',
} as const;

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>;
}

export const Logo = () => <img className="logo" src="/icon.svg" alt="" width="40" height="40" />;

/** Знак Apollo во всю высоту: гора и солнце, к которому ведёт курс. */
export function Peak() {
  return (
    <svg className="peak" viewBox="0 0 512 512" aria-hidden="true">
      <path d="M76 470 256 60l180 410" />
      <circle cx="256" cy="352" r="62" />
    </svg>
  );
}
