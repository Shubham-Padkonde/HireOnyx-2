import '../styles/auth.css';
import { Link } from 'react-router-dom';

const sections = [
  ['Accounts', 'Use a fictional name, a test inbox you control and a unique password. The server stores your profile and a password hash. We count sign-in attempts and limit them to ten per account in five minutes. Signing in successfully, changing your password or resetting it clears the count.'],
  ['Email and account recovery', 'HireOnyx uses an email provider such as Resend to deliver verification and password reset codes. The provider processes the recipient address and message. HireOnyx stores a digest of each code and tracks requests and attempts. Password reset signs you out everywhere. Never share a code with a recruiter or administrator.'],
  ['Recruiter verification', 'Administrators can review the recruiter’s name, email, position, company, website and supporting text. Use fictional evidence. Never include IDs, private documents or access codes. We record access to the admin panel, decisions and reasons. Company approval lasts up to 180 days. When it expires, recruiters lose access to applicants for that company and must reapply. Previously approved jobs need individual review again.'],
  ['Job listings', 'Administrators check company access and each submitted job separately. Anyone can read the details of open, approved jobs. Keep contact and personal details out of listings.'],
  ['Resume files', 'When you apply, HireOnyx converts your uploaded pages into an image-only PDF, encrypts the copy and discards the original. The copy preserves the visible page content. It has no clickable links, selectable text or original file metadata. Optional skill matching is separate. It processes a text-based PDF in memory, returns detected skills and discards the file.'],
  ['Skills and matching', 'For keyword matches, your browser sends skill names and job IDs to HireOnyx. If you choose an AI comparison, HireOnyx may send recognized skill names from both lists to OpenRouter and its model provider. Their own data policies apply. The model request excludes your name, account ID, Resume text and job description. The server can reuse the numeric result for up to ten minutes. Recruiters do not receive these scores.'],
  ['Applications', 'You and the authorized recruiter for that role can download your Resume. Older applications may display previously submitted text instead. The recruiter can see your name, email and optional cover letter, and can update the application status. In My Applications you can view and permanently withdraw a submission. Withdrawal immediately removes the application and cover letter and ends access to the Resume. We queue the encrypted file for deletion from private storage and retry if storage is unavailable. Backups and copies already seen or saved by a recruiter may remain.'],
  ['Application emails', 'Confirm your email before applying or reporting a listing. We send a receipt and status updates to your verified address. These messages can include the date and decision status. They exclude Resumes and cover letters. The latest status is always available under My Applications. Withdrawing cannot recall email that has already been sent.'],
  ['Safety reports', 'HireOnyx stores your account ID, the listing, category, optional description and review decision. The admin queue excludes your contact details, and recruiters do not receive the report. A removal reason may be shared with the recruiter. Leave identifying details out of the report.'],
  ['Retention', 'Signing out does not erase submitted data. Staging uses manual deletion. You can withdraw an application at any time. If an operator enables scheduled cleanup, a selected or rejected application may be deleted after a configured period from the final decision. Cleanup skips applications still under review. It removes the application, cover letter and stored notifications and queues the private PDF for deletion. Backups, downloaded copies and delivered emails may remain. This demo has no automatic deletion schedule for accounts, company evidence, reports or review records.'],
  ['Browser sessions', 'Your session lasts up to one hour. Refreshing or leaving HireOnyx in this tab clears your sign-in and unsaved drafts. Signing out asks the server to revoke all your sessions. Only your light or dark theme preference is saved in browser storage.'],
];

export default function Privacy() {
  return (
    <article className="auth-privacy">
      <header>
        <h1 className="auth-title">How the demo uses data</h1>
        <p className="auth-description">Use fictional details only. Keep real Resumes and personal information out of this demo.</p>
      </header>
      <nav aria-label="Privacy topics">
        {sections.map(([title], i) => <a key={title} href={`#topic-${i + 1}`}>{title}</a>)}
      </nav>
      <div className="auth-topics">
        {sections.map(([title, text], i) => (
          <section key={title} id={`topic-${i + 1}`} tabIndex={-1}>
            <h2 className="auth-subtitle">{title}</h2>
            <p>{text}</p>
          </section>
        ))}
        <Link to="/" className="auth-link">Back to HireOnyx</Link>
      </div>
    </article>
  );
}
