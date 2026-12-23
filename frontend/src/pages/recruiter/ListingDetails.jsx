import { formatType, formatSalary } from '../../lib/utils';

export default function ListingDetails({ job }) {
  const pay = formatSalary(job.salary_min, job.salary_max);
  return (
    <div className="text-body-sm text-text-secondary space-y-3 [overflow-wrap:anywhere]">
      <p>{[formatType(job.type, job.location), job.location, pay].filter(Boolean).join(' · ')}</p>
      <div>
        <h3 className="font-semibold text-text-primary mb-1">Job description</h3>
        <p className="whitespace-pre-wrap">{job.description}</p>
      </div>
      <div>
        <h3 className="font-semibold text-text-primary mb-1">Requirements</h3>
        <p className="whitespace-pre-wrap">{job.requirements}</p>
      </div>
      {job.skills_required?.length > 0 && <p>Skills · {job.skills_required.join(', ')}</p>}
    </div>
  );
}
