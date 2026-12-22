// Only carry a public jobs path through sign-in and email confirmation.
export function verificationState(from) {
  if (typeof from === 'string' && /^\/jobs(?:\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})?$/i.test(from)) {
    return { from };
  }
}

// Allow only known internal destinations compatible with this profile.
export function destination(profile, from) {
  if (from === '/account') return from;
  if (profile.is_reviewer && typeof from === 'string' && /^\/admin(?:\/(recruiters|jobs|reports|history))?$/.test(from)) return from;
  if (from === '/review' && profile.is_reviewer) return '/admin';
  if (profile.role === 'seeker' && !profile.is_reviewer && profile.email_verified === false) return '/verify-email';
  if (profile.role === 'recruiter' && !profile.is_reviewer && profile.email_verified === false) return '/recruiter/onboarding';
  if (verificationState(from)) return from;
  if (profile.role === 'recruiter') {
    if (typeof from === 'string' && /^\/(post-job|recruiter\/(onboarding|jobs|reports|candidates|jobs\/[a-f\d-]{36}\/applicants))$/i.test(from)) return from;
    return '/recruiter/dashboard';
  }
  return '/dashboard';
}
