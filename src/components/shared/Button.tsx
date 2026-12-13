import { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'gold' | 'outline' | 'subtle';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[#082447] text-white border border-[#082447] hover:bg-[#0D3466] shadow-[0_1px_3px_rgba(8,36,71,0.16)]',
  gold:
    'bg-[#C99A38] text-[#082447] border border-[#B5882B] hover:bg-[#D5A746] font-semibold shadow-[0_1px_3px_rgba(8,36,71,0.12)]',
  outline:
    'bg-white text-[#082447] border border-[#082447]/30 hover:bg-[#F3EFE4] hover:border-[#082447]',
  subtle:
    'bg-[#F3EFE4] text-[#082447] border border-[#E2DDD0] hover:bg-[#EAE3D2]',
};

export function Button({
  variant = 'primary',
  type = 'button',
  className = '',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold max-w-full whitespace-normal break-words transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#082447] disabled:opacity-50 disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
