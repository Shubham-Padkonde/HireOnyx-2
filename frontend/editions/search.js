export function search(jobs, { query,city,minSalary,sort,onlySaved,saved }) {
  const terms=query.trim().toLowerCase().split(/\s+/);
  const items = jobs.filter(job => (!onlySaved || saved.includes(job.id)) &&
    (!city || job.city===city || (city==='Remote' && job.mode==='Remote')) &&
    (!minSalary || job.pay>=minSalary) &&
    terms.every(term=>[job.title,job.company,job.team,job.mode,job.type,job.city,...job.skills]
      .join(' ').toLowerCase().includes(term)));
  return sort==='salary' ? items.sort((a,b)=>(b.pay??-1)-(a.pay??-1)) : items;
}
