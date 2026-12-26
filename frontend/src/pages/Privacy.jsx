import '../styles/auth.css';
import { Link, useLocation } from 'react-router-dom';
import { supportMailbox } from '../lib/supportMailbox';

const staging = import.meta.env.VITE_STAGING_ACCESS === 'true';

const contact = staging ? null : supportMailbox(import.meta.env.VITE_SUPPORT_EMAIL);

const sections = [
  ...(!staging ? [['Creating an account',
    'We send a code to the email address you enter. We create your account only after you confirm the code and submit your name and password. The code lasts ten minutes.',
    'While you sign up, we keep a coded reference to the address, a code digest, send times and an attempt counter. We remove that record during the next cleanup once an hour has passed since the last request. Daily email totals contain no addresses.']] : []),
  ['Accounts',
    'HireOnyx stores your name, email address, account role and a password hash. We use these details to sign you in and check which records you can access. We count sign-in attempts and limit them to ten per account in five minutes. A successful sign-in, password change or reset clears the count.'],
  ['Email and account recovery',
    'Our email provider, such as Resend, processes the recipient address and message to deliver verification codes, password resets and application updates. We store a digest of each code and track requests and attempts. Resetting your password signs you out everywhere. Never share a code with a recruiter or administrator.',
    staging && 'Messages for the invited recruiter and candidate accounts go to the staging owner’s inbox.'],
  ['Recruiter verification',
    'Administrators review the recruiter’s name, work email, position, company, website and evidence of hiring authority. We record admin access, decisions and reasons. Company approval lasts up to 180 days. When it expires, the recruiter loses access to applicants for that company and must reapply. Each job needs a new review.',
    staging ? 'Use fictional evidence only. Never include IDs, private documents or access codes.' : 'Leave IDs, private documents and access codes out of your evidence.'],
  ['Job listings',
    'Administrators review each job separately. Anyone can see an open, approved listing. Keep personal details and contact information out of public listings.',
    !staging && 'Links marked “Apply on employer site” open an outside job board. HireOnyx does not send your account details or Resume with the link. That employer handles your application under its own privacy policy.'],
  ['Resume files',
    'When you apply, HireOnyx turns your Resume into an image-only PDF. We encrypt that copy, store it privately and discard the original file. The copy shows everything visible on each page. It has no clickable links, selectable text or original file metadata.',
    'For optional skill matching, HireOnyx reads a text-based PDF in memory, returns the detected skills and discards the file. This step does not submit an application.'],
  ['Skills and matching',
    'For a keyword comparison, your browser sends skill names and job IDs to HireOnyx. Recruiters do not receive your scores.',
    staging
      ? 'External AI comparisons are disabled on staging.'
      : 'If AI comparison is available and you choose it, HireOnyx may send recognized skill names from both lists to OpenRouter and its model provider. Their data policies apply. The request excludes your name, account ID, Resume text and job description. HireOnyx can reuse the score for up to ten minutes.'],
  ['Applications',
    'You and the recruiter who posted the job can download your Resume. The recruiter needs current company and job approval to access your application. They can see your name, email address and optional cover letter and update your status. Older submissions may show previously submitted text.',
    'To remove a submission, open My Applications, choose View submission and select Withdraw application. Confirming permanently removes the application, cover letter and stored notification records. It ends access to the Resume and queues the private PDF for deletion. We retry if storage is unavailable. Backups, recruiter downloads and emails already sent may remain.'],
  ['Recovery copies',
    'We schedule a daily recovery copy of the database and private files in Neon. These copies can include account details, applications and encrypted Resume files. Each scheduled copy is set to expire after 72 hours.',
    'Withdrawing an application ends access through HireOnyx immediately. An earlier copy may still contain it until that copy expires. Recruiters cannot browse recovery copies.'],
  ['Application emails',
    staging
      ? 'Application receipts and status updates go to the staging owner’s inbox. They can include the submission date and decision status. They exclude Resumes and cover letters. Check My Applications for the latest status.'
      : 'Confirm your email before applying or reporting a listing. We send a receipt and status updates to your verified address. These messages can include the submission date and decision status. They exclude Resumes and cover letters. Check My Applications for the latest status.'],
  ['Safety reports',
    'We store your account ID, the listing, report category, optional description and review decision. The admin queue omits your contact details. Recruiters may see the reason for removing a listing. They do not receive the report itself. Leave identifying details out of your description.'],
  ['Retention',
    staging
      ? 'Staging uses manual deletion. You can withdraw your application even after a job closes.'
      : 'We count selected or rejected applications for retention review once more than 180 days have passed since the decision. This count does not delete your application or Resume. We exclude active and reopened applications and decisions without a recorded date. You can withdraw your application even after a job closes.',
    'Signing out leaves your records in place. HireOnyx has no automatic deletion schedule for accounts, company evidence, reports or review records.'],
  ...(contact ? [['Support and privacy requests',
    <>For help with sign-in, access to your records, corrections or deletion requests, email{' '}
      <a className="auth-link" style={{ overflowWrap: 'anywhere' }} href={'mailto:' + contact}>{contact}</a>.
      {' '}Write from your account address if you can. We may need to verify your identity before making changes.</>,
    'Describe the issue briefly. Do not include passwords, verification codes, identity documents or Resume files.']] : []),
  ['Browser sessions',
    'A secure, HttpOnly cookie and a random reference in this tab let HireOnyx check your sign-in after a refresh. Reloading does not extend the one-hour session. It clears unsaved drafts and locks the admin panel. Signing out asks the server to revoke all your sessions. HireOnyx saves your light or dark theme preference in browser storage.'],
  ['Processing and retries',
    'When a separate processing worker is enabled, encrypted copies of the upload and result pass through a private queue. The queue expires inputs after 30 seconds and results after 10 seconds.',
    'To prevent duplicate submissions, we keep a coded fingerprint and the job or application ID. Cleanup starts after 24 hours. This record can survive withdrawal and contains no readable Resume or cover letter.',
    'We log request timing, route templates, status codes and random request IDs to monitor reliability. Performance traces omit your form contents and uploaded files.'],
];

export default function Privacy() {
  const { pathname, search, state } = useLocation();
  return (
    <article className="auth-privacy">
      <header>
        <h1 className="auth-title">{staging ? 'How the demo uses data' : 'How HireOnyx uses your data'}</h1>
        <p className="auth-description">{staging
          ? 'Use fictional details only. Keep real Resumes and personal information out of this demo.'
          : 'See who can read your application, how we handle your Resume and what happens when you withdraw.'}</p>
      </header>
      <nav aria-label="Privacy topics">
        {sections.map(([title], i) => {
          const hash = `#topic-${i + 1}`;
          return <Link key={title} to={{ pathname, search, hash }} replace={state?.sectionHash === hash}>{title}</Link>;
        })}
      </nav>
      <div className="auth-topics">
        {sections.map(([title, ...paragraphs], i) => (
          <section key={title} id={`topic-${i + 1}`} tabIndex={-1}>
            <h2 className="auth-subtitle">{title}</h2>
            {paragraphs.map((text, index) => text && <p key={index}>{text}</p>)}
          </section>
        ))}
        <Link to="/" className="auth-link">Back to HireOnyx</Link>
      </div>
    </article>
  );
}
