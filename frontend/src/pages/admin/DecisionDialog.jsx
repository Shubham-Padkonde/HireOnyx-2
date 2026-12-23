import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import ListingDetails from '../recruiter/ListingDetails';
import ReverificationDate from '../../components/auth/ReverificationDate';
import { companyStatus } from '../recruiter/onboarding';
import { recordDecision } from './adminApi';
import Icon from './Icon';

const field = 'ops-field';
const secondary = 'ops-btn';
const labels = {
  company: {
    approved: ['Approve recruiter', 'Recruiter approved.'],
    rejected: ['Reject request', 'Company request rejected.'],
    revoked: ['Revoke company access', 'Company access revoked.'],
  },
  job: {
    approved: ['Approve job', 'Job approved.'],
    rejected: ['Reject job', 'Job rejected.'],
    revoked: ['Revoke job approval', 'Job approval revoked.'],
  },
  report: {
    dismissed: ['Dismiss report', 'Report dismissed.'],
    revoked: ['Revoke job approval', 'Job approval revoked.'],
  },
  account: {
    disabled: ['Disable account', 'Account disabled.'],
    enabled: ['Restore account', 'Account restored.'],
  },
};
const options = { approved: 'Approve', rejected: 'Reject', dismissed: 'Dismiss', revoked: 'Remove listing' };

function decisionChoices({ type, item, recruiter }) {
  if (type === 'account') return [recruiter.disabled_at ? 'enabled' : 'disabled'];
  if (type === 'report') {
    if (item.status !== 'pending' || item.can_review !== true) return [];
    return item.can_revoke === true ? ['dismissed', 'revoked'] : ['dismissed'];
  }
  if (item.review_status === 'approved') return ['revoked'];
  if (item.review_status !== 'pending') return [];
  const canApprove = type === 'company'
    ? recruiter.email_verified && !recruiter.disabled_at
    : item.company_verified && !item.disabled_at;
  return canApprove ? ['approved', 'rejected'] : ['rejected'];
}

function ApprovalFields({ selection, workEmail, setWorkEmail }) {
  const staging = import.meta.env.VITE_STAGING_ACCESS === 'true';
  if (selection.type === 'job') {
    return (
      <>
        <p>{selection.item.is_active ? 'Approving this open job makes it public.' : 'This listing stays hidden until the recruiter resumes it.'}</p>
        <label className="ops-check">
          <input type="checkbox" className="mt-1" required />
          {staging
            ? 'I reviewed the full listing and confirmed this fictional role matches the approved staging company.'
            : 'I reviewed the full listing and confirmed the role belongs to this company.'}
        </label>
      </>
    );
  }
  return (
    <>
      <p>{staging
        ? 'This invited account uses a shared inbox. Check the recruiter and company against the planned exercise. This approval applies only to fictional data.'
        : 'The account holder confirmed this mailbox. Verify the hiring authorization using a source independent of the submitted information.'}</p>
      <label className="block">
        Confirm work email
        <input type="email" required maxLength={254} value={workEmail} autoComplete="off"
          onChange={event => setWorkEmail(event.target.value)} className={field} />
      </label>
      <label className="ops-check">
        <input type="checkbox" className="mt-1" required />
        {staging
          ? 'I checked this invited recruiter’s role and authority for the fictional company in this exercise.'
          : 'I independently confirmed this recruiter’s hiring authority for this company.'}
      </label>
      <p className="text-text-secondary text-body-sm">Approval lasts up to 180 days. Each listing needs separate review, including jobs returned for approval after renewal.</p>
    </>
  );
}

function ReasonFields({ type, status, reason, setReason }) {
  const account = type === 'account';
  const warnings = {
    disabled: 'This ends active sign-ins, revokes employer approvals, hides the recruiter’s public listings and closes pending reports on them.',
    enabled: 'This restores sign-in. The recruiter must verify their email and obtain fresh approval before posting.',
    revoked: type === 'company'
      ? 'This hides all affected jobs, closes pending reports and removes access to their applicants.'
      : 'This hides the job, stops new applications, removes recruiter access to its applicants and closes all pending reports for this listing.',
    dismissed: 'This closes only this report. The listing and any other reports stay unchanged.',
    rejected: 'Explain what needs to change for approval.',
  };
  const visibility = account ? 'Admin log only. Use 10–500 characters.'
    : status === 'dismissed' ? 'Admin log only.' : 'The recruiter sees this reason.';
  return (
    <>
      <p>{warnings[status]}</p>
      <label className="block">
        Decision reason
        <textarea rows={3} required minLength={account ? 10 : 1} maxLength={account ? 500 : 1000} value={reason}
          onChange={event => setReason(event.target.value)} className={field} />
      </label>
      <p className="text-text-secondary text-body-sm">
        {visibility} Omit personal or confidential details. {type === 'report' && 'Do not quote or identify the reporter.'}
      </p>
    </>
  );
}

export default function DecisionDialog({ selection, refresh, onClose, fallbackFocus }) {
  const { type, item, recruiter } = selection;
  const [trigger] = useState(() => document.activeElement);
  const choices = decisionChoices(selection);
  const [status, setStatus] = useState(choices[0]);
  const [reason, setReason] = useState('');
  const [workEmail, setWorkEmail] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [action, notice] = labels[type][status] || [];
  const job = type === 'report' ? item.job : type === 'job' ? item : null;
  const name = type === 'job' ? item.recruiter_name : recruiter?.full_name;
  const email = type === 'job' ? item.recruiter_email : recruiter?.email;
  const title = job?.title || item?.company || action;

  async function submit(event) {
    event.preventDefault();
    if (saving || stale || !action) return;
    const address = workEmail.trim().toLowerCase();
    if (status === 'approved' && type === 'company' && address !== email.toLowerCase()) {
      setError('The address must match the recruiter’s confirmed email.');
      return;
    }
    if (status !== 'approved' && [...reason.trim()].length < (type === 'account' ? 10 : 1)) {
      setError(type === 'account' ? 'Enter a reason of at least 10 characters.' : 'Enter a reason.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      await recordDecision(selection, status, reason.trim(), address);
      refresh(notice);
    } catch (err) {
      setStale(err.status === 409);
      setError(err.message || 'Could not save your decision.');
      setSaving(false);
    }
  }

  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !saving) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="ops-overlay" />
        <Dialog.Content onCloseAutoFocus={event => {
          event.preventDefault();
          // Refreshing after a decision may have removed the original button.
          (trigger?.isConnected && trigger !== document.body ? trigger : fallbackFocus.current)?.focus();
        }} className="ops-inspector">
          <header className="ops-inspector-bar">
            <Icon name={{ job: 'work_outline', company: 'domain', report: 'flag', account: 'person' }[type]} />
            {{ job: 'Job review', company: 'Company verification', report: 'Safety report', account: 'Account access' }[type]}
            <Dialog.Close disabled={saving} aria-label="Close review" className="ops-quiet">
              <Icon name="close" />
            </Dialog.Close>
          </header>
          <Dialog.Title className="ops-inspector-title"><bdi>{title}</bdi></Dialog.Title>
          <Dialog.Description className="ops-inspector-summary">
            {job && <><bdi>{job.company}</bdi> · </>}
            {type === 'report' ? selection.category : <><bdi>{name}</bdi> · <bdi>{email}</bdi></>}
          </Dialog.Description>

          {type === 'company' && (
            <div className="ops-evidence">
              <ReverificationDate membership={item} />
              {companyStatus(item) === 'inactive' && <p>Hiring access is inactive. The recruiter must reapply before you can approve this company again.</p>}
              <p><strong>Position</strong> · <bdi>{item.position || 'Unspecified'}</bdi></p>
              <p><strong>Submitted website</strong> · <bdi>{item.website || 'Unspecified'}</bdi></p>
              <p className="whitespace-pre-wrap"><strong>Recruiter statement</strong> · <bdi>{item.evidence || 'No statement provided'}</bdi></p>
            </div>
          )}
          {type === 'report' && (
            <div className="ops-evidence">
              <h3 className="font-semibold">Report details</h3>
              <p className="whitespace-pre-wrap"><bdi>{item.details || 'No additional details provided.'}</bdi></p>
              <p className="text-text-secondary text-body-sm">Report ID · {item.id}</p>
              {item.status === 'pending' && item.can_revoke !== true && (
                <p>The listing or its approval may have changed since the report. Review the current version in Jobs before taking action on it. You can only dismiss this report here.</p>
              )}
              {item.reason && <p>Decision reason · <bdi>{item.reason}</bdi></p>}
            </div>
          )}
          {job && (
            <div className="ops-evidence">
              {type === 'report' && (
                <div className="mb-3">
                  <h3 className="font-semibold">Listing when reported</h3>
                  <p className="text-text-secondary text-body-sm">Job ID · {job.id}</p>
                  <p className="text-text-secondary text-body-sm">Current status · {job.review_status}{!job.is_active && ' · Paused'}</p>
                </div>
              )}
              <ListingDetails job={job} />
            </div>
          )}
          {item?.review_reason && <p className="mt-4">Last reason · <bdi>{item.review_reason}</bdi></p>}

          {!!action && (
            <form onSubmit={submit} className="ops-decision" autoComplete="off">
              {choices.length === 2 && (
                <fieldset className="ops-choice" disabled={saving || stale}>
                  <legend className="ops-legend">Decision</legend>
                  {choices.map(value => (
                    <label key={value} className="ops-radio">
                      <input type="radio" name="decision" checked={status === value}
                        onChange={() => { setStatus(value); setReason(''); setError(''); }} />
                      {options[value]}
                    </label>
                  ))}
                </fieldset>
              )}
              {choices[0] === 'rejected' && <p className="text-error">Approval requires an active account with a confirmed email and the applicable company checks.</p>}
              <fieldset className="space-y-3" disabled={saving || stale}>
                {status === 'approved'
                  ? <ApprovalFields selection={selection} workEmail={workEmail} setWorkEmail={setWorkEmail} />
                  : <ReasonFields type={type} status={status} reason={reason} setReason={setReason} />}
              </fieldset>
              {error && <p role="alert" className="text-error">{error}</p>}
              <div className="ops-footer">
                <Dialog.Close type="button" disabled={saving} className={secondary}>Cancel</Dialog.Close>
                {stale ? (
                  <button type="button" className={secondary} onClick={() => refresh()}>Reload records</button>
                ) : (
                  <button type="submit" disabled={saving} className={'ops-btn ' + (['approved', 'enabled', 'dismissed'].includes(status) ? 'ops-primary' : 'ops-danger')}>
                    {saving ? 'Saving…' : action}
                  </button>
                )}
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
