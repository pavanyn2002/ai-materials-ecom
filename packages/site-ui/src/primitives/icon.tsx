// Icon (ADR-0025 D5): a server component that draws one lucide icon, decorative unless it is given
// a label. (The frosted Glass surface that lived here went with TB-02's re-skin: no surface blurs
// what is behind it.)
import type { LucideIcon, LucideProps } from 'lucide-react';
import { cn } from './cn';

export interface IconProps extends Omit<LucideProps, 'ref'> {
  icon: LucideIcon;
  /** The icon's meaning when nothing else on screen says it; without it the icon is hidden. */
  label?: string;
}

export function Icon({ icon: Glyph, label, className, ...props }: IconProps) {
  return (
    <Glyph
      data-ds
      {...props}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      className={cn('size-4 shrink-0', className)}
    />
  );
}
