// Signing out: Identity revokes the session everywhere and the cookie goes. A plain form, so it
// works before any script loads.
import { signOut } from '../app/sign-in/actions';

export function SignOut({
  className,
  buttonClassName,
}: {
  className?: string;
  buttonClassName: string;
}) {
  return (
    <form action={signOut} className={className}>
      <button type="submit" className={buttonClassName}>
        Sign out
      </button>
    </form>
  );
}
