const { pool, verifyMailbox } = require('./helpers');

// SQL fixture for tests outside the recruiter workflow. The onboarding tests
// exercise the live API, including manual verification and MFA.
async function seedCompany(owner, reviewer, company) {
  await verifyMailbox(owner);
  const result = await pool.query(
    `INSERT INTO company_memberships (recruiter_id,company,position,website,evidence,
        review_status,verified_email,verified_by,verified_at,reviewed_at)
     VALUES ($1,$2,'Hiring lead','https://studio.example.test','Fictional evidence',
        'approved',$3,$4,now(),now()) RETURNING id`,
    [owner.profile.id, company, owner.profile.email, reviewer.profile.id]
  );
  return result.rows[0].id;
}

module.exports = { seedCompany };
