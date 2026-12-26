const { listPage, invalidPage } = require('./listPage');
const pool = require('../db/pool');
const { writeReceipt, insertOnce, replay } = require('../services/writeReceipt');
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

const featured = ['Bengaluru', 'Pune', 'Mumbai', 'Hyderabad', 'Delhi', 'Chennai', 'Kolkata', 'Remote'];

// Both counts and search use one predicate. Every SQL fragment here is a
// constant or a parameter index, never a location supplied by the caller.
function placePredicate(index) {
  const terms = '$' + index + '::text[]';
  return `(EXISTS (SELECT FROM unnest(${terms}) AS names(term) WHERE strpos(lower(location), term) > 0)
           OR ('remote' = ANY(${terms}) AND type = 'remote'))`;
}

exports.locations = async (req, res) => {
  if (Object.keys(req.query).length) return failure(res, 400, 'Location totals do not take filters.');
  // Aggregate only public records, in one snapshot and one scan. A job can
  // appear in more than one city or in both a city and Remote.
  const fields = featured.map((_, i) =>
    `count(*) FILTER (WHERE ${placePredicate(i + 1)})::integer AS c${i}`);
  const { rows: [totals] } = await pool.query(
    'SELECT ' + fields.join(', ') + ' FROM public_jobs',
    featured.map(locationTerms),
  );
  const counts = Object.fromEntries(featured.map((name, i) => [name, totals['c' + i]]));
  for (const job of req.app.locals.employerJobs?.({}, null) || []) {
    if (Object.hasOwn(counts, job.location)) counts[job.location]++;
  }
  res.json({ success: true, counts });
};

exports.list = (req, res) => list(req, res, null);
exports.shortlist = (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return list(req, res, req.user.id);
};

// Validate each raw parameter exactly once, before coercion or defaults.
// Duplicate parameters arrive as arrays and are invalid for every filter.
const publicFilters = {
  page: value => /^[1-9]\d{0,6}$/.test(value),
  limit: value => /^[1-9]\d?$/.test(value) && Number(value) <= 50,
  search: value => isText(value, 160, { optional: true }),
  location: value => isText(value, 100, { optional: true }),
  minSalary: value => /^[1-9]\d{0,9}$/.test(value) && validSalary(Number(value)),
  sort: value => ['newest', 'salary'].includes(value),
  directory: value => value === 'pages',
  match: value => ['phrase', 'all'].includes(value),
  role: value => !value || Object.hasOwn(roles, value),
  types: value => !value || (value.length <= 60 && value.split(',').every(type => jobTypes.includes(type))),
};
const seekerFilters = { ...publicFilters, view: value => ['all', 'saved'].includes(value) };

// URLs describe the advertised position only. Build a fresh set of listing
// filters, separate from the account ID supplied by the authenticated route.
function parseFilters(input, rules) {
  const filters = Object.create(null);
  for (const [name, value] of Object.entries(input)) {
    if (!Object.hasOwn(rules, name) || typeof value !== 'string' || !rules[name](value)) return null;
    filters[name] = value;
  }
  return filters;
}

function listingValues(query, seekerId) {
  const { search = '', location = '', types, role, minSalary, limit = 10, page = 1 } = query;
  const text = search.trim();
  const terms = query.match === 'all' ? [...new Set(text.split(/\s+/u).filter(Boolean))] : text;
  const values = [
    terms, roles[role] || '', locationTerms(location), types ? types.split(',') : null,
    minSalary ? Number(minSalary) : null, Number(limit), (Number(page) - 1) * Number(limit),
  ];
  if (seekerId) values.push(seekerId);
  return values;
}

async function list(req, res, seekerId) {
  const query = parseFilters(req.query, seekerId ? seekerFilters : publicFilters);
  if (!query) {
    return failure(res, 400, 'Invalid job filters or page size.');
  }
  const { sort, view, match } = query;
  // A pay band matches when its advertised upper end reaches the target.
  // For a "from" salary, only use the amount the employer actually disclosed.
  // Reuse the same fixed ordering for pagination and the returned array.
  const order = sort === 'salary'
    ? 'coalesce(salary_max, salary_min) DESC NULLS LAST, created_at DESC, id'
    : 'created_at DESC, id';
  // Keep public responses identical for existing clients. Only a private,
  // role-checked route may join bookmarks or return personal counts.
  const marker = seekerId ? ', EXISTS (SELECT FROM saved_jobs s WHERE s.seeker_id = $8 AND s.job_id = j.id) AS saved' : '';
  const totals = seekerId ? `(SELECT count(*)::int FROM matches) AS open_total,
            (SELECT count(*)::int FROM matches WHERE saved) AS saved_total,` : '';
  const subset = view === 'saved' ? 'WHERE saved' : '';
  // The Summit search can match words across multiple fields. Keep phrase
  // semantics by default, with all user text bound as literal parameters.
  const predicate = match === 'all'
    ? `NOT EXISTS (SELECT FROM unnest($1::text[]) word
        WHERE strpos(lower(concat_ws(' ', title, company, location, type,
                     array_to_string(skills_required, ' '))), lower(word)) = 0)`
    : `($1 = '' OR strpos(lower(title), lower($1)) > 0
         OR strpos(lower(company), lower($1)) > 0 OR strpos(lower(location), lower($1)) > 0
         OR EXISTS (SELECT FROM unnest(skills_required) skill WHERE strpos(lower(skill), lower($1)) > 0))`;
  const { rows: [result] } = await pool.query(
    `WITH matches AS (
       SELECT id, title, company, location, type, salary_min, salary_max, created_at ${marker}
       FROM public_jobs j
       WHERE ${predicate}
         AND ($2 = '' OR title ~* $2)
         AND ($3::text[] IS NULL OR ${placePredicate(3)})
         AND ($4::text[] IS NULL OR type = ANY($4))
         AND ($5::integer IS NULL OR coalesce(salary_max, salary_min) >= $5)
     ), page AS (
       SELECT * FROM matches ${subset} ORDER BY ${order} LIMIT $6 OFFSET $7
     )
     SELECT ${totals} (SELECT count(*)::int FROM matches ${subset}) AS total,
            coalesce(json_agg(page ORDER BY ${order}), '[]') AS jobs FROM page`,
    listingValues(query, seekerId)
  );
  // Only the public launcher supplies a reviewed, read-only directory.
  // Keep it out of the native result set and out of saved applications.
  if (req.app.locals.employerJobs) {
    const external = req.app.locals.employerJobs(query, locationTerms(query.location || ''));
    result.employer_total = external.length;
    const limit = Number(query.limit || 10);
    const offset = (Number(query.page || 1) - 1) * limit;
    result.employer_jobs = view === 'saved' || (offset && query.directory !== 'pages')
      ? [] : external.slice(offset, offset + limit);
  }
  res.json({ success: true, ...result });
}

exports.getOne = async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM public_jobs WHERE id = $1', [req.params.id]);
  if (!rows.length) return failure(res, 404, 'Job not found.');
  res.json({ success: true, job: rows[0] });
};

exports.mine = async (req, res) => {
  const page = listPage(req);
  if (!page) return failure(res, invalidPage.status, invalidPage.error);
  const { rows } = await pool.query(
    `WITH owned AS MATERIALIZED (
       SELECT ${ownerColumns} FROM jobs WHERE recruiter_id = $1
       ORDER BY created_at DESC, id LIMIT $2 OFFSET $3
     ), counts AS (
       SELECT a.job_id, count(*)::int AS submissions
       FROM applications a JOIN owned j ON j.id=a.job_id GROUP BY a.job_id
     )
     SELECT j.*, r.company_verified,
       (j.review_status IN ('rejected','revoked') AND r.company_verified AND
         c.job_id IS NULL) AS can_resubmit,
       CASE WHEN r.company_verified AND j.review_status = 'approved'
         THEN coalesce(c.submissions, 0) ELSE 0 END AS application_count
     FROM owned j JOIN recruitment_links r USING (recruiter_id, company)
     LEFT JOIN counts c ON c.job_id=j.id ORDER BY j.created_at DESC, j.id`,
    [req.user.id, ...page.params]
  );
  res.json({ success: true, ...page.result('jobs', rows) });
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
  const receipt = req.params.id ? null : writeReceipt(req, 'job', values);
  const existing = () => replay(receipt, req, res,
    `SELECT ${ownerColumns} FROM jobs WHERE id=$1 AND recruiter_id=$2`, 'job');
  if (await existing()) return;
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
      : await insertOnce(create, values, receipt);
    if (!rows.length) {
      return failure(res, 409, 'This listing cannot be resubmitted. Create a new job if it has applications.');
    }
    res.json({ success: true, job: rows[0] });
  } catch (error) {
    if (error.code === '23505' && await existing()) return;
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
  const page = listPage(req);
  if (!page) return failure(res, invalidPage.status, invalidPage.error);
  // One snapshot for ownership, verification and applicant data. A left join
  // keeps an authorized job with no applications distinguishable from a 404.
  const { rows } = await pool.query(
    `SELECT json_build_object('id', j.id, 'title', j.title, 'company', j.company) AS job,
            a.id, a.job_id, a.status, a.applied_at,
            json_build_object('full_name', p.full_name, 'email', u.email) AS profiles
     FROM approved_jobs j
     LEFT JOIN (
       SELECT id, job_id, seeker_id, status, applied_at FROM applications
       WHERE job_id=$1 ORDER BY applied_at DESC, id LIMIT $3 OFFSET $4
     ) a ON a.job_id = j.id
     LEFT JOIN profiles p ON p.id = a.seeker_id
     LEFT JOIN users u ON u.id = p.id
     WHERE j.id = $1 AND j.recruiter_id = $2
     ORDER BY a.applied_at DESC, a.id`,
    [req.params.id, req.user.id, ...page.params]
  );
  if (!rows.length) return failure(res, 404, 'Job unavailable.');
  // Adding a column to the query must not silently expand the recruiter response.
  const applicants = rows.filter(row => row.id).map(({ id, job_id, status, applied_at, profiles }) =>
    ({ id, job_id, status, applied_at, profiles }));
  res.json({ success: true, job: rows[0].job, ...page.result('applicants', applicants) });
};
