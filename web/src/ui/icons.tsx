const PATHS = {
  eye: 'M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  eyeOff: 'M4 4l16 16 M9.9 5.7A10 10 0 0 1 12 5.5c6.4 0 10 6.5 10 6.5a17 17 0 0 1-3 3.7 M6.3 7.7A16.500 16.500 0 0 0 2 12s3.600 6.500 10 6.500a10 10 0 0 0 4-.8 M10 10a3 3 0 0 0 4 4',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  copy: 'M9 9h10v11H9z M15 9V4H5v11h4',
  left: 'M14.500 6l-6 6 6 6',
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
