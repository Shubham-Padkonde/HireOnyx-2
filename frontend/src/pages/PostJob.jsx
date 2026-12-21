import { useState } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import toast from 'react-hot-toast';
import { approvedCompanies, onboarding } from './recruiter/onboarding';
import useResource from './recruiter/useResource';
import LoadState from './recruiter/LoadState';

function Field({ id, label, required, hint, children }) {
  return (
    <div>
      <label htmlFor={id} className="block font-mono text-[11px] font-semibold text-text-muted uppercase tracking-[0.08em] mb-1.5">
        {label}{required && <span className="text-primary ml-0.5" aria-hidden="true">*</span>}
      </label>
      {children}
      {hint && <p className="text-[11px] text-text-muted mt-1">{hint}</p>}
    </div>
  );
}

const inputCls = "w-full h-input-height px-3 bg-surface-container-low border border-border-default rounded-lg text-body-base text-text-primary placeholder:text-text-muted focus:outline-none focus:border-primary-container focus:ring-2 focus:ring-primary-container/10 transition-all";
const textareaCls = "w-full px-3 py-2.5 bg-surface-container-low border border-border-default rounded-lg text-body-base text-text-primary placeholder:text-text-muted focus:outline-none focus:border-primary-container focus:ring-2 focus:ring-primary-container/10 transition-all resize-none leading-relaxed";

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

function SectionDivider({ label }) {
  return (
    <div className="flex items-center gap-4 py-2">
      <div className="flex-1 h-px bg-border-default" />
      <span className="font-mono text-[11px] font-semibold text-text-muted uppercase tracking-[0.08em]">{label}</span>
      <div className="flex-1 h-px bg-border-default" />
    </div>
  );
}

async function loadOptions(jobId) {
  const [access, listings] = await Promise.all([
    onboarding.load(),
    jobId ? api.jobs.mine() : null,
  ]);
  const companies = approvedCompanies(access);
  const job = listings?.jobs.find(item => item.id === jobId);
  return { companies, job };
}

export default function PostJob() {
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
      <div className="max-w-xl mx-auto px-4 py-12 text-text-primary">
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
      <div className="max-w-xl mx-auto px-4 py-12 text-text-primary">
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
      if (job) await onboarding.resubmitJob(job.id, payload);
      else await api.jobs.create(payload);
      toast.success('Submitted for review. You can track approval in My jobs.');
      navigate('/recruiter/jobs');
    } catch (error) {
      toast.error(error.message || 'Could not submit this job.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-[720px] mx-auto px-4 md:px-margin-page py-8 md:py-12">
      {/* Page header */}
      <div className="mb-8">
        <div className="flex items-center gap-2 mb-4 text-body-sm">
          <Link to="/recruiter/dashboard" className="text-text-secondary hover:text-primary transition-colors">Dashboard</Link>
          <span className="material-symbols-outlined text-[14px] text-text-muted">chevron_right</span>
          <span className="text-text-primary font-medium">{job ? 'Edit listing' : 'Post a role'}</span>
        </div>
        <h1 className="font-bold text-[28px] text-text-primary mb-2">{job ? 'Edit and resubmit' : 'Post a new role'}</h1>
        <p className="text-body-base text-text-secondary">
          Only approved companies are available here. Each submission stays private until an administrator approves this listing.
          Use fictional job details for this demo.
        </p>
        {job?.review_reason && <p className="mt-4 text-body-base whitespace-pre-wrap [overflow-wrap:anywhere]"><strong>Reviewer feedback</strong><br />{job.review_reason}</p>}
        <Link to="/recruiter/onboarding" className="inline-block text-body-sm text-primary hover:underline mt-3">Manage company access</Link>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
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
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
              placeholder="Remote, Bangalore"
              required
              className={inputCls}
            />
          </Field>
        </div>

        {/* Type + Salary — 2 col */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
          <div className="grid grid-cols-2 gap-3">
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

        <SectionDivider label="Job Content" />

        {/* Description */}
        <Field id="description" label="Job description" required>
          <textarea
            id="description" maxLength={10000}
            value={fields.description}
            onChange={e => set('description', e.target.value)}
            rows={6}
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

        <SectionDivider label="Required Skills" />

        {/* Skills tag input */}
        <Field id="skills" label="Skills" hint="Press Enter or comma to add a skill. Up to 50 skills, 80 characters each.">
          <div className={`min-h-input-height px-3 py-2 bg-surface-container-low border border-border-default rounded-lg flex flex-wrap gap-2 focus-within:border-primary-container focus-within:ring-2 focus-within:ring-primary-container/10 transition-all`}>
            {skills.map(s => (
              <span key={s} className="inline-flex items-center [overflow-wrap:anywhere] min-w-0 gap-1.5 px-2.5 py-1 bg-accent-light text-primary border border-primary/20 rounded-full font-mono text-[12px]">
                {s}
                <button type="button" aria-label={`Remove ${s}`} onClick={() => setSkills(prev => prev.filter(x => x !== s))}
                  className="text-primary/60 hover:text-primary leading-none w-4 h-4 flex items-center justify-center">
                  <span className="material-symbols-outlined text-[14px]">close</span>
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
        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 pt-4 border-t border-border-default">
          <Link to="/recruiter/dashboard"
            className="h-10 px-5 border border-border-default text-text-primary font-medium text-[14px] rounded-lg hover:bg-surface-container-low transition-colors text-center flex items-center justify-center">
            Cancel
          </Link>
          <button type="submit" disabled={loading}
            className="w-full sm:w-auto flex items-center justify-center gap-2 h-10 px-6 bg-primary-container text-white font-semibold text-[14px] rounded-lg hover:opacity-90 active:scale-[0.98] transition-all disabled:opacity-50">
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">send</span>
            {loading ? 'Submitting…' : job ? 'Resubmit for review' : 'Submit for review'}
          </button>
        </div>
      </form>
    </div>
  );
}
