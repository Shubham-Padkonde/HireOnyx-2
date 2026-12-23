import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { returnPath } from '../../lib/destination';

function Spinner() {
  return (
    <div className="flex items-center justify-center min-h-[70dvh] bg-page-bg" role="status">
      <span className="sr-only">Opening your workspace…</span>
      <div className="size-8 border-2 border-border-default border-t-primary rounded-full animate-spin" />
    </div>
  );
}

export default function ProtectedRoute({ children, requiredRole, reviewer }) {
  const location = useLocation();
  const { user, profile, loading } = useAuth();

  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" state={{ from: returnPath(location) }} replace />;
  if (!profile) return <Spinner />;

  if ((reviewer && !profile.is_reviewer) || (requiredRole && profile.role !== requiredRole)) {
    const dest = profile.role === 'recruiter' ? '/recruiter/dashboard' : '/dashboard';
    return <Navigate to={dest} replace />;
  }

  return children;
}
