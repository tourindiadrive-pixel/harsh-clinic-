import { AlertCircle, CheckCircle2, Clock, Info, ShieldAlert } from 'lucide-react';

export type StatusTone = 'success' | 'warning' | 'danger' | 'navy' | 'neutral';

interface StatusChipProps {
  tone: StatusTone;
  label: string;
  className?: string;
}

const TONE_STYLES: Record<StatusTone, { classes: string; Icon: typeof Info }> = {
  success: {
    classes: 'bg-[#ECFDF5] text-[#14532D] border-[#A7F3D0]',
    Icon: CheckCircle2,
  },
  warning: {
    classes: 'bg-[#FFFBEB] text-[#78350F] border-[#FDE68A]',
    Icon: Clock,
  },
  danger: {
    classes: 'bg-[#FEF2F2] text-[#7F1D1D] border-[#FECACA]',
    Icon: ShieldAlert,
  },
  navy: {
    classes: 'bg-[#F3EFE4] text-[#082447] border-[#D6CEBC]',
    Icon: Info,
  },
  neutral: {
    classes: 'bg-white text-[#334E68] border-[#E2DDD0]',
    Icon: AlertCircle,
  },
};

export function StatusChip({ tone, label, className = '' }: StatusChipProps) {
  const { classes, Icon } = TONE_STYLES[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium max-w-full [overflow-wrap:anywhere] ${classes} ${className}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
