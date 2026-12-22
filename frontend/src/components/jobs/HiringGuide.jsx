import { useId, useState } from 'react';
import './HiringGuide.css';

const chapters = [
  ['How jobs get listed', 'A recruiter confirms their work email. An admin then checks their authority to hire for the company and reviews each job separately before publishing it.'],
  ['Compare your skills', 'Only you see the keyword comparison. It counts listed skills found in your Resume. The hiring team makes the decision.'],
  ['Track your application', 'Open My applications to see the latest status and your submitted Resume. A recruiter can select or decline an application without marking it as under review first.'],
];
const exampleSkills = ['React', 'CSS'];

function MatchExample() {
  const staging = import.meta.env.VITE_STAGING_ACCESS === 'true';
  const [skills, setSkills] = useState(['React']);
  const percent = Math.round(100 * skills.length / exampleSkills.length);

  return (
    <div className="hg-example">
      <div className="hg-between">
        <span>{staging ? 'Interactive example' : 'Try a skill match'}</span>
        <strong aria-live="polite"><span className="sr-only">Keyword match </span>{percent}%</strong>
      </div>
      <p>{staging
        ? 'This sample frontend job requires React and CSS. Pick the skills on a fictional Resume.'
        : 'A role requires React and CSS. Select the skills on your Resume to see the match.'}</p>
      <div className="hg-options">
        {exampleSkills.map(skill => (
          <button key={skill} type="button" aria-pressed={skills.includes(skill)}
            onClick={() => setSkills(list => list.includes(skill) ? list.filter(x => x !== skill) : [...list, skill])}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d={skills.includes(skill) ? 'm2 8 4 4 8-9' : 'M2 8h12M8 2v12'} fill="none" stroke="currentColor" strokeWidth="1.6" />
            </svg>
            {skill}
          </button>
        ))}
      </div>
      <div className="hg-meter" aria-hidden="true"><div style={{ transform: 'scaleX(' + percent / 100 + ')' }} /></div>
    </div>
  );
}

function BookPrint({ chapter }) {
  return (
    <svg className="hg-print" viewBox="0 0 240 160" fill="none" stroke="currentColor" strokeWidth="3.2">
      {Array.from({ length: 16 }, (_, i) => {
        const n = i * 6;
        if (chapter === 0) {
          return <path key={i} d={`M${15 + n} 16V79Q${15 + n} 144 ${80 + n} 144T${145 + n} 79V16`} />;
        }
        if (chapter === 1) {
          return <ellipse key={i} cx={75 + n} cy="80" rx="49" ry="72" transform={`rotate(${i * 6 - 45} ${75 + n} 80)`} />;
        }
        return <path key={i} d={`M${8 + n} 147V95H${76 + n}V43H${143 + n}V9`} />;
      })}
    </svg>
  );
}

function tilt(event) {
  if (event.pointerType !== 'mouse' || !window.matchMedia('(prefers-reduced-motion: no-preference)').matches) return;
  const area = event.currentTarget;
  const bounds = area.getBoundingClientRect();
  area.style.setProperty('--hg-pitch', (0.5 - (event.clientY - bounds.top) / bounds.height) * 14 + 'deg');
  area.style.setProperty('--hg-yaw', ((event.clientX - bounds.left) / bounds.width - 0.5) * 24 + 'deg');
}

function resetTilt(event) {
  event.currentTarget.style.removeProperty('--hg-pitch');
  event.currentTarget.style.removeProperty('--hg-yaw');
}

function Handbook({ chapter, onNext }) {
  return (
    <button className="hg-stage" type="button" aria-label={'Show next chapter, ' + chapters[(chapter + 1) % chapters.length][0]}
      onClick={onNext} onPointerMove={tilt} onPointerLeave={resetTilt} onPointerCancel={resetTilt}>
      <span className="hg-book" aria-hidden="true" data-chapter={chapter}>
        <span className="hg-back" />
        <span className="hg-spine">HireOnyx</span>
        <span className="hg-pages" />
        <span className="hg-front">
          <span className="hg-between"><span>HireOnyx</span><span>№ 0{chapter + 1}</span></span>
          <span className="hg-title">The hiring<br />handbook</span>
          <BookPrint chapter={chapter} />
          <span className="hg-chapter">{chapters[chapter][0]}</span>
        </span>
      </span>
      <span className="hg-next" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M2 10H18M11 3l7 7-7 7" />
        </svg>
      </span>
    </button>
  );
}

export default function HiringGuide() {
  const id = useId();
  const [open, setOpen] = useState(1);
  const chapter = open < 0 ? 0 : open;
  return (
    <section id="how-it-works" aria-labelledby={id} className="hg-section">
      <div className="hx-wrap hg-layout">
        <Handbook chapter={chapter} onNext={() => setOpen((chapter + 1) % chapters.length)} />
        <div className="hg-details">
          <h2 id={id}>How hiring works</h2>
          {chapters.map(([title, copy], i) => (
            <div className="hg-row" key={title}>
              <h3>
                <button type="button" id={id + '-trigger-' + i} aria-controls={id + '-body-' + i}
                  aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)}>
                  <span aria-hidden="true">0{i + 1}</span>{title}
                  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.6">
                    <path d={open === i ? 'M2 10H18' : 'M2 10H18M10 2V18'} />
                  </svg>
                </button>
              </h3>
              <div className="hg-body" id={id + '-body-' + i} hidden={open !== i}>
                <p>{copy}</p>
                {i === 1 && <MatchExample />}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
