/** `+919900000000` → `+91••••••0000`; `priya@example.in` → `p•••@example.in`. */
export function maskContact(kind: 'phone' | 'email', value: string): string {
  if (kind === 'email') {
    const [local = '', domain = ''] = value.split('@');
    return `${local.slice(0, 1)}•••@${domain}`;
  }
  const keep = value.startsWith('+91') ? 3 : Math.min(3, value.length);
  return `${value.slice(0, keep)}${'•'.repeat(Math.max(0, value.length - keep - 4))}${value.slice(-4)}`;
}
