// Editorial links only. Never create a recruiter, application, or native job ID.
// Each page was checked for its employer, location, role and active application
// form. Recheck each destination before renewing the date or changing the list.
const reviewed = '2026-12-23';
const start = Date.parse(reviewed + 'T00:00:00+05:30');
const expires = start + 7 * 86400000;
const roles = [
  {
    board: 'nice', posting: '5078898101', company: 'NICE', title: 'Software Engineer, CX',
    location: 'Pune', detail: 'Hybrid · 2–4 years', group: 'engineer',
    summary: 'Build Java and Spring Boot services for customer experience software on AWS.',
  },
  {
    board: 'karya', posting: '5469564008', company: 'Karya', title: 'Research Engineering Intern, AI Evaluations',
    location: 'Bengaluru', detail: 'Internship', group: 'engineer', type: 'internship',
    summary: 'Use Python to prepare datasets and measure how well AI models work across languages.',
  },
  {
    board: 'alphasenseindia', posting: '8355200002', company: 'AlphaSense India', title: 'Content Analyst',
    location: 'Remote', detail: 'India · 2–4 years', group: 'data', type: 'remote',
    summary: 'Research funding rounds and acquisitions, then check the accuracy of financial data.',
  },
  {
    board: 'imc', posting: '4986187101', company: 'IMC', title: 'Java Software Engineer (Strategy)',
    location: 'Mumbai', detail: '3–6 years', group: 'engineer',
    summary: 'Build and test high-performance Java systems for a trading strategy team.',
  },
  {
    board: 'starrez', posting: '5381463008', company: 'StarRez', title: 'Product Designer',
    location: 'Hyderabad', detail: '5+ years', group: 'design',
    summary: 'Design accessible student housing tools and improve the team’s shared design system.',
  },
  {
    board: 'appian', posting: '8280913', company: 'Appian', title: 'Senior Product Manager',
    location: 'Chennai', detail: 'Full-time · On-site', group: 'product', type: 'full-time',
    summary: 'Turn customer feedback into specifications and lead releases for an automation platform.',
  },
  {
    board: 'enterpret', posting: '7847134003', company: 'Enterpret', title: 'Software Engineering Intern, Backend',
    location: 'Bengaluru', detail: 'Internship · On-site', group: 'engineer', type: 'internship',
    summary: 'Develop serverless AWS components and prototype integrations for AI features.',
  },
  {
    board: 'addepar1', posting: '8972729002', company: 'Addepar', title: 'Software Engineer, Trading',
    location: 'Pune', detail: '6+ years', group: 'engineer',
    summary: 'Develop Java services and APIs for trading and portfolio rebalancing.',
  },
  {
    board: 'instawork', posting: '4706444006', company: 'Instawork', title: 'Hardware Intern, Robotics & AI',
    location: 'Bengaluru', detail: 'Internship · On-site', group: 'engineer', type: 'internship',
    summary: 'Build and test cameras, sensors and electronics for robot training equipment.',
  },
];

// Filter separately so native pagination and the candidate's saved total remain
// stable. The web app constructs the link on a fixed host from two opaque parts.
function employerJobs(query, locations, now = Date.now()) {
  // Sorting must not remove roles. Exclude undisclosed pay only for a minimum.
  if (!(now >= start && now < expires) || query.minSalary) return [];
  const search = (query.search || '').trim().toLowerCase();
  const words = query.match === 'all' ? search.split(/\s+/u) : [search];
  const types = query.types ? query.types.split(',') : [];
  return roles.filter(job => {
    if (query.role && job.group !== query.role) return false;
    if (types.length && !types.includes(job.type)) return false;
    if (locations && !locations.some(term => job.location.toLowerCase().includes(term))) return false;
    const text = [job.title, job.company, job.location, job.detail, job.summary, 'India'].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  }).map(({ board, posting, company, title, location, detail, summary }) =>
    ({ board, posting, company, title, location, detail, summary, reviewed }));
}

module.exports = { employerJobs };
