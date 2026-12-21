// Allow only known internal destinations compatible with this profile.
export function destination(profile, from) {
  if (from === '/review' && profile.is_reviewer) return from;
  if (typeof from === 'string' && /^\/jobs(?:\/[a-f\d-]{36})?$/i.test(from)) return from;
  if (profile.role === 'recruiter') {
    if (typeof from === 'string' && /^\/(post-job|recruiter\/(jobs|reports|candidates|jobs\/[a-f\d-]{36}\/applicants))$/i.test(from)) return from;
    return '/recruiter/dashboard';
  }
  return '/dashboard';
}
