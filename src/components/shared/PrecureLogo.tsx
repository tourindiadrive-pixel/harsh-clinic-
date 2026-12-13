interface PrecureLogoProps {
  size?: number;
  variant?: 'navy' | 'gold-on-navy';
  className?: string;
}

export function PrecureLogo({
  size = 36,
  variant = 'navy',
  className = '',
}: PrecureLogoProps) {
  const outerFill = variant === 'navy' ? '#082447' : '#FFFFFF';
  const accentStroke = '#C99A38';
  const crossFill = variant === 'navy' ? '#F9F7F1' : '#082447';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <rect x="2" y="2" width="36" height="36" rx="10" fill={outerFill} />
      <rect
        x="3.5"
        y="3.5"
        width="33"
        height="33"
        rx="8.5"
        stroke={accentStroke}
        strokeWidth="1.5"
      />
      <path
        d="M17.5 10.5C17.5 9.94772 17.9477 9.5 18.5 9.5H21.5C22.0523 9.5 22.5 9.94772 22.5 10.5V17.5H29.5C30.0523 17.5 30.5 17.9477 30.5 18.5V21.5C30.5 22.0523 30.0523 22.5 29.5 22.5H22.5V29.5C22.5 30.0523 22.0523 30.5 21.5 30.5H18.5C17.9477 30.5 17.5 30.0523 17.5 29.5V22.5H10.5C9.94772 22.5 9.5 22.0523 9.5 21.5V18.5C9.5 17.9477 9.94772 17.5 10.5 17.5H17.5V10.5Z"
        fill={crossFill}
      />
      <path
        d="M11 20H15.5L17.8 16.5L21 23.5L23.5 18.5L25.2 20H29"
        stroke={accentStroke}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
