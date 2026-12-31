import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

interface TacticalFrameProps extends HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  className?: string;
  elevated?: boolean;
}

export function TacticalFrame({
  children,
  className,
  elevated = false,
  ...rest
}: TacticalFrameProps) {
  return (
    <div
      {...rest}
      className={cn('sd-chamfer border p-5', className)}
      style={{
        backgroundColor: elevated ? 'var(--sd-surface-alt)' : 'var(--sd-surface)',
        borderColor: 'var(--sd-border)',
        color: 'var(--sd-text)',
        ...rest.style,
      }}
    >
      {children}
    </div>
  );
}
