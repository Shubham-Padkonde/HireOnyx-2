import '../../styles/application.css';

const stages = {
  applied:   { icon: 'radio_button_unchecked', label: 'Applied' },
  reviewing: { icon: 'timelapse', label: 'Reviewing' },
  selected:  { icon: 'check_circle', label: 'Selected' },
  rejected:  { icon: 'cancel', label: 'Rejected' },
};

export default function StatusBadge({ status }) {
  if (!Object.hasOwn(stages, status)) return <span className="ap-status">Status unavailable</span>;
  const { icon, label } = stages[status];
  return (
    <span className={'ap-status ap-status-' + status}>
      <span className="material-symbols-outlined" aria-hidden="true">{icon}</span>
      {label}
    </span>
  );
}
