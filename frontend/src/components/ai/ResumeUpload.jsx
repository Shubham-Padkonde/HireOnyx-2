import { useContext } from 'react';
import { MatchingContext } from './matchingContext';
import PdfImport from './PdfImport';

export default function ResumeUpload({ onClear }) {
  const { skills, setSkills } = useContext(MatchingContext);

  return (
    <section className="rounded-xl border border-border-default bg-surface-card p-4 text-body-sm text-text-secondary">
      <div className="flex items-center justify-between gap-3 mb-2">
        <h2 className="text-body-base font-semibold text-text-primary">
          {skills ? `Matching with ${skills.length} detected skill${skills.length === 1 ? '' : 's'}` : 'Compare your skills with open roles'}
        </h2>
        {skills && <button type="button" onClick={() => { setSkills(null); onClear?.(); }} className="text-primary hover:underline">Clear skills</button>}
      </div>
      {skills ? (
        <>
          <p className="text-text-primary mb-2">{skills.join(' · ')}</p>
          <p>
            Keyword match shows the percentage of required skills found in this list.
            Scores are for your reference only. You can clear your skills or sign out to remove them.
          </p>
        </>
      ) : (
        <>
          <p className="mb-2">
            Optional. This tab keeps only detected skills until you sign out or refresh.
            HireOnyx compares them with each page of jobs. No résumé is submitted to recruiters.
            A separate choice on a job page lets you send skill names to OpenRouter and its AI provider.
          </p>
          <PdfImport label="Upload a PDF for keyword matching"
            hint="You can still apply with pasted text."
            onParsed={({ skills }) => {
              if (!skills?.length) throw new Error('No supported skills detected.');
              setSkills(skills);
            }} />
        </>
      )}
    </section>
  );
}
