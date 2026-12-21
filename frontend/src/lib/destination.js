// Allow only known internal destinations compatible with this profile.
export function destination(profile, from) {
  if (from === '/account') return from;
  if (profile.is_reviewer && typeof from === 'string' && /^\/admin(?:\/(recruiters|jobs|reports|history))?$/.test(from)) return from;
  if (from === '/review' && profile.is_reviewer) return '/admin';
  if (typeof from === 'string' && /^\/jobs(?:\/[a-f\d-]{36})?$/i.test(from)) return from;
  if (profile.role === 'recruiter') {
    if (!profile.is_reviewer && profile.email_verified === false) return '/recruiter/onboarding';
    if (typeof from === 'string' && /^\/(post-job|recruiter\/(onboarding|jobs|reports|candidates|jobs\/[a-f\d-]{36}\/applicants))$/i.test(from)) return from;
    return '/recruiter/dashboard';
  }
  return '/dashboard';
}
