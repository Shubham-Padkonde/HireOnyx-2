import { Link } from 'react-router-dom';

const sections = [
  ['Accounts', 'Use a fictional name, a test inbox you control and a unique password. The server stores your profile and a password hash. Your sign-in lasts up to one hour in this tab. Refreshing clears the tab’s session. Signing out asks the server to revoke all your sessions. Only your light or dark theme preference is saved in browser storage.'],
  ['Recruiter verification', 'Our email provider receives the recruiter’s address to deliver a short-lived code. HireOnyx stores a digest of the code and tracks attempts. Administrators can review the recruiter’s name, email, position, company, website and supporting text. Use fictional evidence. Never include IDs, private documents or access codes. We record access to the admin panel, decisions and reasons.'],
  ['Job listings', 'Administrators check company access and each submitted job separately. Anyone can read the details of open, approved jobs. Keep contact and personal details out of listings.'],
  ['PDF imports', 'HireOnyx sends your fictional PDF to its server to extract text. The importer processes the file in memory and returns the text to your browser. No PDF attachment is saved. Check the text before submitting an application.'],
  ['Skills and matching', 'For keyword matches, your browser sends skill names and job IDs to HireOnyx. If you choose an AI comparison, HireOnyx may send recognized skill names from both lists to OpenRouter and its model provider. Their own data policies apply. The model request excludes your name, account ID, résumé text and job description. The server can reuse the numeric result for up to ten minutes. Recruiters do not receive these scores.'],
  ['Applications', 'When you submit, HireOnyx stores your résumé text, optional cover letter and application status. The authorized recruiter for that role can see the text, your name and email, and can update your status. In My Applications you can view and permanently withdraw a submission. Withdrawal deletes its record and text from the active database. Backups and copies already seen or saved by a recruiter may remain.'],
  ['Safety reports', 'HireOnyx stores your account ID, the listing, category, optional description and review decision. The admin queue excludes your contact details, and recruiters do not receive the report. A removal reason may be shared with the recruiter. Leave identifying details out of the report.'],
  ['Retention', 'Signing out does not erase submitted data. This demo has no automatic deletion schedule for accounts, applications, company evidence, reports or review records.'],
];

export default function Privacy() {
  return (
    <article className="max-w-2xl mx-auto px-5 py-12 text-text-primary">
      <h1 className="text-3xl font-bold tracking-tight mb-3">How the demo uses data</h1>
      <p>Use fictional details only. Keep real résumés and personal information out of this demo.</p>
      {sections.map(([title, text]) => (
        <section key={title} className="mt-7">
          <h2 className="text-lg font-semibold mb-1">{title}</h2>
          <p className="leading-relaxed text-text-secondary">{text}</p>
        </section>
      ))}
      <Link to="/" className="inline-block mt-8 underline text-primary">Back to HireOnyx</Link>
    </article>
  );
}
