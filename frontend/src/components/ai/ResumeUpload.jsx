import { useContext, useId, useState } from 'react';
import { ChevronDown, FileText } from 'lucide-react';
import { MatchingContext } from './matchingContext';
import PdfImport from './PdfImport';
import '../../styles/application.css';

export default function ResumeUpload({ onClear, compact = false }) {
  const [expanded, setExpanded] = useState(false);
  const panel = useId();
  const { skills, setSkills } = useContext(MatchingContext);

  return (
    <section className="ap-skills" aria-label="Skill comparison">
      {compact && !skills && (
        <button className="summit-compare" type="button" aria-controls={panel} aria-expanded={expanded}
          onClick={() => setExpanded(value => !value)}>
          <FileText size={17} aria-hidden="true" />
          Upload a PDF to compare skills
          <ChevronDown size={17} aria-hidden="true" />
        </button>
      )}
      {skills ? (
        <div className="ap-detected">
          <div className="ap-skill-heading">
            <h2>{skills.length} skill{skills.length === 1 ? '' : 's'} detected</h2>
            <button type="button" onClick={() => { setSkills(null); onClear?.(); }} className="ap-clear">
              Clear skills
            </button>
          </div>
          <ul className="ap-skills-list">
            {skills.map(skill => <li key={skill}>{skill}</li>)}
          </ul>
          <p>
            Each keyword score shows the share of required skills in this list. Only you can see your score.
            Clear skills, refresh this tab or sign out to remove the list.
          </p>
        </div>
      ) : (
        <div id={panel} hidden={compact && !expanded}>
          <div className="ap-compare">
            <div>
              <h2>Compare your skills</h2>
              <p>See how your Resume matches the requirements for each open role. Recruiters won’t see this comparison.</p>
            </div>
            <PdfImport label={compact ? 'Choose a Resume PDF' : 'Upload a PDF for keyword matching'}
              hint="You can still apply with a PDF without comparing skills."
              onParsed={({ skills }) => {
                if (!skills?.length) throw new Error('No supported skills detected.');
                setSkills(skills);
              }} />
            <details>
              <summary>How matching works</summary>
              <p>
                This optional check keeps only detected skill names in this tab until you sign out or refresh.
                We compare them with each page of jobs. Your Resume isn’t sent to recruiters.
                A separate choice on each job page lets you share skill names with OpenRouter and its AI provider.
              </p>
            </details>
          </div>
        </div>
      )}
    </section>
  );
}
