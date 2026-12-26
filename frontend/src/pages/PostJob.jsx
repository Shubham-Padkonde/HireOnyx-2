import { collectPages } from '../lib/listPages';
import { useRef, useState } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import toast from 'react-hot-toast';
import { approvedCompanies, onboarding } from './recruiter/onboarding';
import useResource from './recruiter/useResource';
import RecruiterLayout from '../components/layout/RecruiterLayout';
import { formatSalary, formatType } from '../lib/utils';
import { Glyph, Heading } from './recruiter/Workspace';
import LoadState from './recruiter/LoadState';

function Field({ id, label, required, hint, children }) {
  return (
    <div className="hr-field">
      <label htmlFor={id}>
        {label}{required && <span aria-hidden="true"> *</span>}
      </label>
      {children}
      {hint && <p className="hr-note">{hint}</p>}
    </div>
  );
}

const inputCls = 'hr-input';
const textareaCls = 'hr-input';

function combinedSkills(skills, input) {
  const existing = new Set(skills.map(skill => skill.toLowerCase()));
  const result = [...skills];
  for (const item of input.split(',')) {
    const skill = item.trim();
    if (!skill || existing.has(skill.toLowerCase())) continue;
    existing.add(skill.toLowerCase());
    result.push(skill);
  }
  if (result.length > 50 || result.some(skill => skill.length > 80)) {
    throw new Error('Add up to 50 skills with at most 80 characters each.');
  }
  return result;
}

function PostingSummary({ fields, skills }) {
  const typeLabel = formatType(fields.type, fields.location);
  const pay = formatSalary(fields.salary_min === '' ? null : fields.salary_min, fields.salary_max === '' ? null : fields.salary_max);
  return (
    <aside className="hr-panel hr-pad hr-preview" aria-label="Listing preview">
      <div className="hr-between">
        <h2>Listing preview</h2>
        <Glyph>visibility</Glyph>
      </div>
      <div className="hr-role">
        <h3><bdi>{fields.title.trim() || 'Your role title'}</bdi></h3>
        <p><bdi>{fields.company || 'Company'}</bdi></p>
      </div>
      <ul>
        <li><Glyph>location_on</Glyph><bdi>{fields.location.trim() || 'Location'}</bdi></li>
        {typeLabel && <li><Glyph>schedule</Glyph>{typeLabel}</li>}
        <li><Glyph>payments</Glyph>{pay || 'Salary not specified'}</li>
      </ul>
      {skills.length > 0 && (
        <div className="hr-tags">
          {skills.slice(0, 6).map(text => <span key={text}><bdi>{text}</bdi></span>)}
          {skills.length > 6 && <span>+{skills.length - 6} more</span>}
        </div>
      )}
      <p className="hr-note"><Glyph>lock</Glyph>Only approved companies can submit jobs. Each listing stays private until an administrator approves it.</p>
    </aside>
  );
}

async function loadOptions(jobId) {
  const [access, listings] = await Promise.all([
    onboarding.load(),
    jobId ? collectPages(api.jobs.mine, 'jobs') : null,
  ]);
  const companies = approvedCompanies(access);
  const job = listings?.jobs.find(item => item.id === jobId);
  return { companies, job };
}

export default function PostJob() {
  return <RecruiterLayout><PostingOptions /></RecruiterLayout>;
}

function PostingOptions() {
  const [params] = useSearchParams();
  const jobId = params.get('resubmit');
  const membershipId = params.get('membership');
  const { loading, data, error, reload } = useResource(loadOptions, jobId);
  if (loading || error) {
    return <LoadState label="approved companies" error={error} reload={reload} />;
  }

  const { companies, job } = data;
  const selected = jobId ? companies.find(item => item.company === job?.company)
    : companies.find(item => item.membership_id === membershipId);
  if (jobId && (!job?.can_resubmit || !selected)) {
    return (
      <div className="hr-panel hr-pad hr-locked">
        <h1 className="text-headline-md">This job cannot be resubmitted</h1>
        <p className="mt-2 mb-5 text-body-base text-text-secondary">
          You can only revise a rejected or revoked job with no existing applications for a company you still represent.
        </p>
        <Link className="text-primary hover:underline" to="/recruiter/jobs">Return to my jobs</Link>
      </div>
    );
  }
  if (!companies.length || (membershipId && !selected)) {
    return (
      <div className="hr-panel hr-pad hr-locked">
        <h1 className="text-headline-md">Company approval required</h1>
        <p className="mt-2 mb-5 text-body-base text-text-secondary">
          Confirm your work email and get approval to hire for this company before submitting a role.
        </p>
        <Link className="text-primary hover:underline" to="/recruiter/onboarding">Go to recruiter verification</Link>
      </div>
    );
  }
  return (
    <RoleForm key={params.toString()} job={job} companies={companies}
      initialCompany={selected?.company ?? (companies.length === 1 ? companies[0].company : '')} />
  );
}

function RoleForm({ companies, initialCompany, job }) {
  const navigate = useNavigate();
  const [fields, setFields] = useState({
    title: job?.title ?? '', company: initialCompany, location: job?.location ?? '', type: job?.type ?? 'full-time',
    description: job?.description ?? '', requirements: job?.requirements ?? '',
    salary_min: job?.salary_min ?? '', salary_max: job?.salary_max ?? '',
  });
  const [skills, setSkills] = useState(job?.skills_required ?? []);
  const [skillInput, setSkillInput] = useState('');
  const [loading, setLoading] = useState(false);
  const submission = useRef(null);

  const set = (k, v) => setFields(f => ({ ...f, [k]: v }));

  function addSkill() {
    try {
      setSkills(combinedSkills(skills, skillInput));
      setSkillInput('');
    } catch (error) {
      toast.error(error.message);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (loading) return;
    if (!companies.some(item => item.company === fields.company) || (job && job.company !== fields.company)) {
      toast.error('Select an approved company.');
      return;
    }
    if ([fields.title, fields.company, fields.location, fields.description, fields.requirements].some(value => !value.trim())) {
      toast.error('Complete all required fields.');
      return;
    }
    const min = fields.salary_min === '' ? null : Number(fields.salary_min);
    const max = fields.salary_max === '' ? null : Number(fields.salary_max);
    if (min != null && max != null && min > max) {
      toast.error('Minimum salary cannot exceed maximum salary.');
      return;
    }
    setLoading(true);
    try {
      const payload = {
        ...fields,
        skills_required: combinedSkills(skills, skillInput),
        salary_min: min,
        salary_max: max,
      };
      const draft = JSON.stringify(payload);
      if (!job && draft !== submission.current?.draft) submission.current = { draft, key: crypto.randomUUID() };
      const result = job
        ? await onboarding.resubmitJob(job.id, payload)
        : await api.jobs.create(payload, submission.current.key);
      toast.success('Submitted for review. You can track approval in My jobs.');
      navigate('/recruiter/jobs', { state: { submittedJob: result?.job?.id } });
    } catch (error) {
      toast.error(error.message || 'Could not submit this job.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Heading title={job ? 'Edit and resubmit' : 'Post a new role'}
        description={import.meta.env.VITE_STAGING_ACCESS === 'true'
          ? 'Use fictional job details. Required fields are marked with an asterisk.'
          : 'We review each listing before it goes live. Required fields are marked with an asterisk.'}>
        <Link to="/recruiter/onboarding" className="hr-link">Manage company access <Glyph>arrow_outward</Glyph></Link>
      </Heading>
      {job?.review_reason && <p className="hr-feedback"><strong>Reviewer feedback</strong><br /><bdi>{job.review_reason}</bdi></p>}
      <div className="hr-post">
        <form onSubmit={handleSubmit} className="hr-panel hr-pad hr-role-form">
          {/* Role title — full width */}
          <Field id="title" label="Role title" required>
            <input
              id="title" maxLength={160}
              value={fields.title}
              onChange={e => set('title', e.target.value)}
              placeholder="e.g. Senior Frontend Engineer"
              required
              className={inputCls}
            />
          </Field>

          {/* Company + Location — 2 col */}
          <div className="hr-fields">
            <Field id="company" label="Approved company" required>
              <select id="company" value={fields.company} disabled={!!job}
                onChange={e => set('company', e.target.value)} required className={inputCls}>
                <option value="" disabled>Select a company</option>
                {companies.map(link => (
                  <option key={link.membership_id} value={link.company}>{link.company}</option>
                ))}
              </select>
            </Field>
            <Field id="location" label="Location" required>
              <input
                id="location" maxLength={160}
                value={fields.location}
                onChange={e => set('location', e.target.value)}
                placeholder="City or remote"
                required
                className={inputCls}
              />
            </Field>
          </div>

          {/* Type + Salary — 2 col */}
          <div className="hr-fields">
            <Field id="type" label="Employment type">
              <select
                id="type"
                value={fields.type}
                onChange={e => set('type', e.target.value)}
                className={`${inputCls} cursor-pointer`}
              >
                <option value="full-time">Full-time</option>
                <option value="part-time">Part-time</option>
                <option value="contract">Contract</option>
                <option value="internship">Internship</option>
                <option value="remote">Remote</option>
              </select>
            </Field>
            <div className="hr-pay">
              <Field id="salary_min" label="Salary min (₹/mo)">
                <input
                  type="number"
                  id="salary_min" min="0" max="2147483647" step="1"
                  value={fields.salary_min}
                  onChange={e => set('salary_min', e.target.value)}
                  placeholder="40000"
                  className={inputCls}
                />
              </Field>
              <Field id="salary_max" label="Salary max (₹/mo)">
                <input
                  type="number"
                  id="salary_max" min="0" max="2147483647" step="1"
                  value={fields.salary_max}
                  onChange={e => set('salary_max', e.target.value)}
                  placeholder="70000"
                  className={inputCls}
                />
              </Field>
            </div>
          </div>

          <h2>Role details</h2>

          {/* Description */}
          <Field id="description" label="Job description" required>
            <textarea
              id="description" maxLength={10000}
              value={fields.description}
              onChange={e => set('description', e.target.value)}
              rows={5}
              placeholder="What does success look like in this role? Include day-to-day responsibilities..."
              required
              className={textareaCls}
            />
          </Field>

          {/* Requirements */}
          <Field id="requirements" label="Requirements" required>
            <textarea
              id="requirements" maxLength={10000}
              value={fields.requirements}
              onChange={e => set('requirements', e.target.value)}
              rows={4}
              placeholder="Skills, experience, and qualifications needed..."
              required
              className={textareaCls}
            />
          </Field>


          {/* Skills tag input */}
          <Field id="skills" label="Skills" hint="Press Enter or comma to add a skill. Up to 50 skills, 80 characters each.">
            <div className="hr-skill-entry">
              {skills.map(s => (
                <span key={s} className="inline-flex items-center [overflow-wrap:anywhere] min-w-0 gap-1.5 px-2.5 py-1 bg-accent-light text-primary border border-primary/20 rounded-md font-medium text-[.75rem]">
                  {s}
                  <button type="button" aria-label={`Remove ${s}`} onClick={() => setSkills(prev => prev.filter(x => x !== s))}
                    className="hr-remove">
                    <span className="material-symbols-outlined text-[.875rem]" aria-hidden="true">close</span>
                  </button>
                </span>
              ))}
              <input
                id="skills"
                value={skillInput}
                onChange={e => setSkillInput(e.target.value)}
                onKeyDown={e => {
                  if (!e.nativeEvent.isComposing && (e.key === 'Enter' || e.key === ',')) {
                    e.preventDefault();
                    addSkill();
                  }
                }}
                placeholder={skills.length === 0 ? 'TypeScript, React, Node.js…' : ''}
                className="bg-transparent border-none outline-none text-body-sm text-text-primary placeholder:text-text-muted flex-1 min-w-[120px]"
              />
              <button type="button" onClick={addSkill} disabled={!skillInput.trim()}
                className="text-body-sm text-primary font-medium disabled:opacity-50">
                Add skill
              </button>
            </div>
          </Field>

          {/* Actions */}
          <div className="hr-actions">
            <Link to="/recruiter/dashboard"
              className="hr-btn">
              Cancel
            </Link>
            <button type="submit" disabled={loading}
              className="hr-btn hr-primary">
              <span className="material-symbols-outlined text-[1rem]" aria-hidden="true">send</span>
              {loading ? 'Submitting…' : job ? 'Resubmit for review' : 'Submit for review'}
            </button>
          </div>
        </form>
        <PostingSummary fields={fields} skills={skills} />
      </div>
    </>
  );
}
