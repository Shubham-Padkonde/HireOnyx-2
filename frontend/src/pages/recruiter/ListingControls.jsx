import { Link } from 'react-router-dom';
import { Glyph } from './Workspace';

export function ListingAction({ job, saving, toggle, children }) {
  if (job.can_resubmit) {
    return (
      <Link to={'/post-job?resubmit=' + encodeURIComponent(job.id)} className="hr-btn hr-small">
        Edit and resubmit
      </Link>
    );
  }
  if (['rejected', 'revoked'].includes(job.review_status)) return children ?? null;
  return (
    <button type="button" onClick={() => toggle(job)} disabled={saving} className="hr-btn hr-small hr-pause">
      <Glyph>{job.is_active ? 'pause' : 'play_arrow'}</Glyph>
      {job.is_active ? 'Pause' : 'Resume'}
    </button>
  );
}

export function ListingFeedback({ job }) {
  return (
    <>
      {job.company_verified && !job.can_resubmit && ['rejected', 'revoked'].includes(job.review_status) && (
        <p className="hr-note">Submit revisions as a new listing to preserve existing applications.</p>
      )}
      {job.review_reason && (
        <p className="hr-feedback"><strong>Reviewer feedback</strong><br /><bdi>{job.review_reason}</bdi></p>
      )}
    </>
  );
}
