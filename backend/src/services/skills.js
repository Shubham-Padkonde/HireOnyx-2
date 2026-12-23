// Only literals in this vocabulary may be sent outside the server.
const SKILLS = [
  'JavaScript', 'TypeScript', 'Python', 'Java', 'Go', 'Rust', 'C++', 'C#', 'Ruby', 'PHP', 'Swift', 'Kotlin',
  'React', 'Vue', 'Angular', 'Next.js', 'Nuxt', 'Svelte', 'Remix',
  'Node.js', 'Express', 'Fastify', 'Django', 'FastAPI', 'Flask', 'Spring', 'Laravel',
  'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'SQLite', 'DynamoDB', 'Firebase',
  'GraphQL', 'REST', 'gRPC', 'WebSockets',
  'Docker', 'Kubernetes', 'AWS', 'GCP', 'Azure', 'Vercel', 'Railway', 'Netlify',
  'Git', 'GitHub', 'GitLab', 'CI/CD', 'Jenkins', 'GitHub Actions',
  'Tailwind', 'CSS', 'SASS', 'SCSS', 'Styled Components',
  'Redux', 'Zustand', 'MobX', 'React Query', 'SWR',
  'Jest', 'Vitest', 'Cypress', 'Playwright', 'Testing Library',
  'Figma', 'Photoshop', 'UI/UX', 'Design Systems',
  'SQL', 'NoSQL', 'Prisma', 'Sequelize', 'TypeORM', 'Mongoose',
  'Machine Learning', 'TensorFlow', 'PyTorch', 'Scikit-learn', 'NLP',
  'Linux', 'Bash', 'Shell', 'Nginx', 'Apache',
  'Supabase', 'PlanetScale', 'Neon', 'Hasura',
];

const known = new Map(SKILLS.map(name => [name.toLowerCase(), name]));

function extractKeywords(text) {
  return SKILLS.filter(name => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Unlike \b, these boundaries work for C++, C# and adjacent Unicode letters.
    return new RegExp(`(?<![\\p{L}\\p{N}_+#])${escaped}(?![\\p{L}\\p{N}_+#])`, 'iu').test(text);
  });
}

function canonicalSkills(skills) {
  if (!Array.isArray(skills) || !skills.every(skill => typeof skill === 'string')) return null;
  const names = skills.map(skill => known.get(skill.trim().toLowerCase()));
  // Don't silently score a truncated subset or forward free-form tags.
  if (!names.length || names.includes(undefined)) return null;
  return [...new Set(names)].sort();
}

module.exports = { canonicalSkills, extractKeywords };
