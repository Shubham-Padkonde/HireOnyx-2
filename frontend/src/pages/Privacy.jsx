import { Link } from 'react-router-dom';

const sections = [
  ['Accounts', 'Use a fictional name and email and a new password. The server stores your profile and a password hash. Your sign-in lasts up to one hour in this tab. Refreshing clears the tab’s session. Signing out asks the server to revoke all your sessions. Only your light or dark theme preference is saved in browser storage.'],
  ['Job listings', 'Reviewers see the contact email and name on a recruiter account to check hiring authority. Anyone can read the details of open, approved jobs. Keep contact and personal details out of listings.'],
  ['PDF imports', 'HireOnyx sends your fictional PDF to its server to extract text. The importer processes the file in memory and returns the text to your browser. No PDF attachment is saved. Check the text before submitting an application.'],
  ['Skills and matching', 'For keyword matches, your browser sends skill names and job IDs to HireOnyx. If you choose an AI comparison, HireOnyx may send recognized skill names from both lists to OpenRouter and its model provider. Their own data policies apply. The model request excludes your name, account ID, résumé text and job description. The server can reuse the numeric result for up to ten minutes. Recruiters do not receive these scores.'],
  ['Applications', 'When you submit, HireOnyx stores your résumé text, optional cover letter and application status. The authorized recruiter for that role can see the text, your name and email, and can update your status. Signing out does not delete submitted applications. This demo has no automatic deletion schedule.'],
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
