import { Link, useLocation } from 'react-router-dom';
import '../../styles/recruiter.css';

const sections = [
  ['space_dashboard', 'Dashboard', 'Overview', '/recruiter/dashboard'],
  ['domain', 'Companies', 'Companies', '/recruiter/onboarding'],
  ['work_outline', 'My jobs', 'Jobs', '/recruiter/jobs'],
  ['group', 'Candidates', 'Candidates', '/recruiter/candidates'],
  ['bar_chart', 'Reports', 'Reports', '/recruiter/reports'],
];

export default function RecruiterLayout({ children }) {
  const { pathname } = useLocation();
  return (
    <div className="hiring">
      <nav aria-label="Recruiter" className="hr-nav">
        <div className="hr-nav-inner">
          <div className="hr-nav-label">Hiring workspace</div>
          {sections.map(([icon, label, short, to]) => {
            const active = pathname === to || pathname.startsWith(to + '/') ||
              (pathname === '/post-job' && to === '/recruiter/jobs');
            return (
              <Link key={to} to={to} aria-current={active ? 'page' : undefined}>
                <span className="material-symbols-outlined" aria-hidden="true">{icon}</span>
                <span className="hr-long">{label}</span>
                <span className="hr-short">{short}</span>
              </Link>
            );
          })}
        </div>
      </nav>
      <div className="hr-body">
        <div className="hr-content">{children}</div>
      </div>
    </div>
  );
}
