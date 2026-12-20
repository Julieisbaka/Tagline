import PATHS from './iconPaths.json' with { type: 'json' };

export default function Icon({ name, size = 16, className = '' }) {
  const d = PATHS[name] || PATHS.file;
  return (
    <svg
      className={`icon ${className}`}
      width={size}
      height={size}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth='2'
      strokeLinecap='round'
      strokeLinejoin='round'
      aria-hidden='true'
    >
      {d.split(' M').map((seg, i) => (
        <path key={i} d={i === 0 ? seg : 'M' + seg} />
      ))}
    </svg>
  );
}
