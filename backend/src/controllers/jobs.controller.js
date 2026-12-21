const pool = require('../db/pool');
const { onlyFields, isText, failure } = require('./review.validation');

const jobFields = [
  'title', 'company', 'location', 'type', 'description', 'requirements',
  'skills_required', 'salary_min', 'salary_max',
];
const ownerColumns = 'id, recruiter_id, created_at, is_active, review_status, review_reason, reviewed_at, revision, ' + jobFields.join(', ');
const jobTypes = ['full-time', 'part-time', 'remote', 'internship', 'contract'];

// Search terms are literal text. Only server-defined role groups use regexes.
const roles = { engineer: 'engineer|developer', design: 'design', product: 'product', data: 'data|machine learning|\\mml\\M' };

// Public job links use the featured place name, even when a recruiter
// supplied another spelling. Preserve the original text in the result.
const places = [
  ['bengaluru', 'bangalore'], ['delhi', 'new delhi'], ['mumbai', 'bombay'],
  ['chennai', 'madras'], ['kolkata', 'calcutta'], ['remote', 'work from home'],
];

function locationTerms(value) {
  const name = value.trim().toLowerCase();
  if (!name) return null;
  const city = name.split(',', 1)[0].trim();
  const aliases = places.find(names => names.includes(city));
  return aliases ? aliases.map(alias => alias + name.slice(city.length)) : [name];
}

exports.list = async (req, res) => {
  const { page = '1', limit = '10', search = '', role = '', location = '', types = '' } = req.query;
  if (!onlyFields(req.query, ['page', 'limit', 'search', 'role', 'location', 'types']) ||
      !Object.values(req.query).every(value => typeof value === 'string') ||
      !/^[1-9]\d{0,6}$/.test(page) || !/^[1-9]\d?$/.test(limit) || Number(limit) > 50 ||
      !isText(search, 160, { optional: true }) || !isText(location, 100, { optional: true }) ||
      (role && !Object.hasOwn(roles, role)) ||
      (types && (types.length > 60 || !types.split(',').every(type => jobTypes.includes(type))))) {
    return failure(res, 400, 'Invalid job filters or page size.');
  }
  const { rows: [result] } = await pool.query(
    `WITH matches AS (
       SELECT id, title, company, location, type, salary_min, salary_max, created_at FROM public_jobs
       WHERE ($1 = '' OR strpos(lower(title), lower($1)) > 0
         OR strpos(lower(company), lower($1)) > 0 OR strpos(lower(location), lower($1)) > 0
         OR EXISTS (SELECT FROM unnest(skills_required) skill WHERE strpos(lower(skill), lower($1)) > 0))
         AND ($2 = '' OR title ~* $2)
         AND ($3::text[] IS NULL OR EXISTS (
           SELECT FROM unnest($3::text[]) AS names(term) WHERE strpos(lower(location), term) > 0
         ) OR ('remote' = ANY($3) AND type = 'remote'))
         AND ($4::text[] IS NULL OR type = ANY($4))
     ), page AS (
       SELECT * FROM matches ORDER BY created_at DESC, id LIMIT $5 OFFSET $6
     )
     SELECT (SELECT count(*)::int FROM matches) AS total,
            coalesce(json_agg(page ORDER BY created_at DESC, id), '[]') AS jobs FROM page`,
    [search.trim(), roles[role] || '', locationTerms(location),
      types ? types.split(',') : null, Number(limit), (Number(page) - 1) * Number(limit)]
  );
  res.json({ success: true, ...result });
};

exports.getOne = async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM public_jobs WHERE id = $1', [req.params.id]);
  if (!rows.length) return failure(res, 404, 'Job not found.');
  res.json({ success: true, job: rows[0] });
};

exports.mine = async (req, res) => {
  const { rows } = await pool.query(
    `SELECT j.*, r.company_verified,
       (j.review_status IN ('rejected','revoked') AND r.company_verified AND
         NOT EXISTS (SELECT FROM applications a WHERE a.job_id=j.id)) AS can_resubmit,
       CASE WHEN r.company_verified AND j.review_status = 'approved'
         THEN (SELECT count(*)::int FROM applications a WHERE a.job_id = j.id)
         ELSE 0 END AS application_count
     FROM (SELECT ${ownerColumns} FROM jobs WHERE recruiter_id = $1) j
     JOIN recruitment_links r USING (recruiter_id, company)
     ORDER BY j.created_at DESC, j.id`,
    [req.user.id]
  );
  res.json({ success: true, jobs: rows });
};

function validSalary(value) {
  return value === null || (Number.isInteger(value) && value >= 0 && value <= 2147483647);
}

exports.create = async (req, res) => {
  if (!onlyFields(req.body, jobFields)) return failure(res, 400, 'Invalid job fields.');
  const {
    title, company, location, type, description, requirements,
    skills_required: skills = [], salary_min: min = null, salary_max: max = null,
  } = req.body;

  if (![title, company, location].every(value => isText(value, 160)) || !jobTypes.includes(type)) {
    return failure(res, 400, 'Provide a valid role title, company, location and employment type.');
  }
  if (![description, requirements].every(value => isText(value, 10000, { multiline: true }))) {
    return failure(res, 400, 'Description and requirements must each contain 1–10,000 characters.');
  }
  if (!Array.isArray(skills) || skills.length > 50 || !skills.every(skill => isText(skill, 80))) {
    return failure(res, 400, 'Add up to 50 skills with 1–80 characters each.');
  }
  if (!validSalary(min) || !validSalary(max) || (min !== null && max !== null && min > max)) {
    return failure(res, 400, 'Enter whole, non-negative salaries with the minimum no higher than the maximum.');
  }

  const values = [
    title.trim(), company.trim(), location.trim(), type, description.trim(), requirements.trim(),
    [...new Set(skills.map(skill => skill.trim()))], min, max, req.user.id,
  ];
  const create = `INSERT INTO jobs (title, company, location, type, description, requirements,
                                    skills_required, salary_min, salary_max, recruiter_id)
                  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ${ownerColumns}`;
  // Preserve applicant consent. A recruiter cannot move existing applications
  // to a revised listing or to another company by resubmitting.
  const resubmit = `UPDATE jobs j SET title=$1, location=$3, type=$4, description=$5,
                      requirements=$6, skills_required=$7, salary_min=$8, salary_max=$9
                    WHERE j.id=$11 AND j.company=$2 AND j.recruiter_id=$10
                      AND j.review_status IN ('rejected','revoked')
                      AND NOT EXISTS (SELECT FROM applications a WHERE a.job_id=j.id)
                    RETURNING ${ownerColumns}`;
  try {
    // queue_job_review locks and verifies the current account and exact
    // company on both paths. Successful submissions always start pending.
    const { rows } = req.params.id
      ? await pool.query(resubmit, [...values, req.params.id])
      : await pool.query(create, values);
    if (!rows.length) {
      return failure(res, 409, 'This listing cannot be resubmitted. Create a new job if it has applications.');
    }
    res.json({ success: true, job: rows[0] });
  } catch (error) {
    if (error.code === 'HX003') return failure(res, 403, 'Verify your work email and obtain approval for this company first.');
    throw error;
  }
};

exports.update = async (req, res) => {
  if (!onlyFields(req.body, ['is_active']) || typeof req.body.is_active !== 'boolean') {
    return failure(res, 400, 'Only the pause switch can be changed here.');
  }
  const { rows } = await pool.query(
    `UPDATE jobs SET is_active = $1 WHERE id = $2 AND recruiter_id = $3 RETURNING ${ownerColumns}`,
    [req.body.is_active, req.params.id, req.user.id]
  );
  if (!rows.length) return failure(res, 404, 'Job not found.');
  res.json({ success: true, job: rows[0] });
};

exports.applicants = async (req, res) => {
  // One snapshot for ownership, verification and applicant data. A left join
  // keeps an authorized job with no applications distinguishable from a 404.
  const { rows } = await pool.query(
    `SELECT json_build_object('id', j.id, 'title', j.title, 'company', j.company) AS job,
            a.id, a.job_id, a.status, a.applied_at,
            json_build_object('full_name', p.full_name, 'email', u.email) AS profiles
     FROM approved_jobs j
     LEFT JOIN applications a ON a.job_id = j.id
     LEFT JOIN profiles p ON p.id = a.seeker_id
     LEFT JOIN users u ON u.id = p.id
     WHERE j.id = $1 AND j.recruiter_id = $2
     ORDER BY a.applied_at DESC`,
    [req.params.id, req.user.id]
  );
  if (!rows.length) return failure(res, 404, 'Job unavailable.');
  const applicants = rows.filter(row => row.id).map(({ job, ...applicant }) => applicant);
  res.json({ success: true, job: rows[0].job, applicants });
};
