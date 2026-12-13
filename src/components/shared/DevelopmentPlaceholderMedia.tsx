import { Building2, FlaskConical, ShieldCheck, UserRound } from 'lucide-react';

interface DevelopmentPlaceholderMediaProps {
  kind: 'facility' | 'practitioner' | 'laboratory' | 'reviews';
  label: string;
  caption: string;
  className?: string;
}

export function DevelopmentPlaceholderMedia({
  kind,
  label,
  caption,
  className = '',
}: DevelopmentPlaceholderMediaProps) {
  const Icon =
    kind === 'laboratory'
      ? FlaskConical
      : kind === 'practitioner'
        ? UserRound
        : kind === 'reviews'
          ? ShieldCheck
          : Building2;

  return (
    <figure
      className={`relative overflow-hidden rounded-xl border border-[#D8D0BE] bg-[#F3EFE4] text-[#082447] flex flex-col justify-between p-5 ${className}`}
      aria-label={`${label}: ${caption}`}
    >
      <svg
        className="absolute inset-0 w-full h-full opacity-20 pointer-events-none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          <pattern
            id={`grid-${kind}`}
            width="24"
            height="24"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M 24 0 L 0 0 0 24"
              fill="none"
              stroke="#082447"
              strokeWidth="0.6"
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#grid-${kind})`} />
      </svg>

      <div className="relative flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#7A5912]">
          <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Development Placeholder</span>
        </span>
        <span className="text-[11px] font-mono tabular-nums text-[#4A5D75]">
          Asset Pending Verification
        </span>
      </div>

      <div className="relative my-6 flex items-center justify-center">
        <div className="w-16 h-16 rounded-2xl border border-[#C99A38]/60 bg-white flex items-center justify-center shadow-[0_1px_3px_rgba(8,36,71,0.08)]">
          <Icon className="w-7 h-7 text-[#082447]" aria-hidden="true" />
        </div>
      </div>

      <figcaption className="relative border-t border-[#D8D0BE] pt-3">
        <div className="text-sm font-semibold text-[#082447]">{label}</div>
        <p className="mt-1 text-xs text-[#334E68] leading-relaxed">{caption}</p>
      </figcaption>
    </figure>
  );
}
