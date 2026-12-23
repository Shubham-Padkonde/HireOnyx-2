import { useLocation } from 'react-router-dom';
import { WorkspaceLink } from './Navbar';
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
          <div className="hr-nav-label">Workspace</div>
          {sections.map(([icon, label, short, to]) => {
            const active = pathname === to || pathname.startsWith(to + '/') ||
              (pathname === '/post-job' && to === '/recruiter/jobs');
            return (
              <WorkspaceLink key={to} to={to} icon={icon} current={active}>
                <span className="hr-long">{label}</span>
                <span className="hr-short">{short}</span>
              </WorkspaceLink>
            );
          })}
          <div className="hr-resources">
            <div className="hr-nav-label">Resources</div>
            <WorkspaceLink to="/#how-it-works" icon="menu_book" trailing="arrow_forward">Hiring handbook</WorkspaceLink>
            <WorkspaceLink to="/privacy" icon="shield" trailing="arrow_forward">Privacy</WorkspaceLink>
          </div>
        </div>
      </nav>
      <div className="hr-body">
        <div className="hr-content">{children}</div>
      </div>
    </div>
  );
}
