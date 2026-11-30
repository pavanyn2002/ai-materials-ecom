// Shown on Payload's sign-in screen: editors sign in as staff through Identity (C6).
export function StaffSignIn() {
  return (
    <div style={{ marginBottom: '1.5rem' }}>
      <a className="btn btn--style-primary" href="/auth/start">
        Sign in with your company account
      </a>
    </div>
  );
}
