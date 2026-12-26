// Test the compiled SPA in an isolated browser. No live DNS, API, signup or mail.
// Run after building with the reserved https://careers.hireonyx.example origin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import axe from 'axe-core';

const dist = join(import.meta.dirname, '../frontend/dist');
const site = 'https://careers.hireonyx.example';
const chrome = process.env.CHROME_PATH ||
  ['/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
const edge = process.env.QA_EDGE === '1';
const listing = {
  id: 'opening', title: 'Frontend Engineer — Transit Maps', company: 'Example Studio',
  location: 'Bengaluru', type: 'full-time', salary_min: 45000, salary_max: 65000,
  description: 'Build public transport maps with the journey planning team.',
  requirements: 'Experience with accessible forms and mobile browsers.',
  skills_required: ['React', 'TypeScript'], revision: 1, created_at: '2026-12-18T18:35:00.000Z',
  ...(edge && {
    title: 'Senior Frontend Engineer — Regional Transport Planning and Accessible Navigation',
    company: 'Bengaluru Metropolitan Transport Infrastructure and Research Centre',
    location: 'Bengaluru, Whitefield International Technology Park, Karnataka',
  }),
};

function populatedDashboards() {
  const titles = [listing.title, 'Product Designer', 'Data Analyst', 'UX Researcher', 'Mobile Engineer', 'Platform Engineer'];
  const jobs = titles.map((title, i) => ({
    ...listing, title, id: 'job-' + i, company_verified: true, is_active: i !== 4,
    location: [listing.location, 'Remote', 'Pune', 'Bengaluru', 'Hyderabad', 'Mumbai'][i],
    review_status: i === 5 ? 'pending' : 'approved',
    application_count: [8, 5, 4, 3, 2, 0][i],
  }));
  const now = Date.now();
  const hoursAgo = hours => new Date(now - hours * 3600000).toISOString();
  const applications = jobs.slice(0, 5).map((job, i) => ({
    id: 'app-' + i, job_id: job.id, applied_at: hoursAgo(2 + 18 * i),
    status: ['applied', 'reviewing', 'selected', 'reviewing', 'rejected'][i],
    jobs: { ...job, available: true, company: [listing.company, 'South Mill', 'Pinecone Labs', 'Open Hill', 'Red Parcel'][i] },
  }));
  const hours = [.5, 1, 2, 2.5, 4, 6, 7, 11, 12, 13, 15, 18, 19, 20, 20.5, 21, 25, 27, 31, 35, 38, 41];
  const history = hours.map((h, i) => ({
    id: 'history-' + i, applied_at: hoursAgo(h),
    status: i < 10 ? 'applied' : i < 18 ? 'reviewing' : i < 21 ? 'selected' : 'rejected',
  }));
  return {
    '/api/applications/mine': { applications },
    '/api/applications/recruiter': { applications: history },
    '/api/jobs/mine': { jobs },
    '/api/onboarding': {
      email_verified: true,
      memberships: [{ membership_id: 'm', company: listing.company, company_verified: true, review_status: 'approved' }],
    },
    '/api/review/overview': {
      pending_recruiters: 4, pending_jobs: 6, pending_reports: 2, open_jobs: 47,
      disabled_accounts: 0, recruiter_accounts: 15,
    },
  };
}

// The regular matrix exercises both saved preferences. Run the extra dark
// viewports separately so screenshots with the same width never collide.
// QA_EDGE=1 npm test --prefix quality exercises long employer records on
// narrow phones, at the filter/sidebar breakpoint and in tablet landscape.
const viewports = edge
  ? [[320,640,true],[390,844,false],[992,744,false],[1180,820,true]]
  : process.env.QA_DARK === '1'
  ? [[1440,960,true],[360,800,true]]
  : [[360,800,false],[768,1024,true],[1440,960,false]];

// A page can fit its viewport while text spills into the next grid cell.
// Measure rendered content blocks and controls, excluding hidden variants.
function clippedContent() {
  const selectors = [
    '.hx-search button', '.summit-employer', '.summit-place', '.summit-card h3',
    '.summit-card footer', '.summit-save', '.summit-tabs button', '.hx-detailHead',
    '.hx-detailHead h1', '.ap-role', '.ap-role p', 'li.ap-row', '.ap-row button',
    '.hr-board-lane > h3', '.hr-board-card', '.hr-board-card header bdi',
    '.hr-board-card h4', '.hr-board-place', '.hr-board-card footer', '.hr-board-card footer > *',
  ];
  const failures = [];
  for (const el of document.querySelectorAll(selectors.join(','))) {
    if (!el.clientWidth || !el.clientHeight) continue;
    const dx = el.scrollWidth - el.clientWidth;
    const dy = el.scrollHeight - el.clientHeight;
    if (dx > 2 || dy > 2) failures.push([el.tagName, el.className, el.innerText.slice(0,32), dx, dy]);
  }
  return failures;
}

async function checkFocus(locator, name) {
  const result = await locator.evaluate(el => {
    const box = el.getBoundingClientRect();
    const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    // The search input uses a focus-within ring on the enclosing label.
    const style = getComputedStyle(el.closest('label') ?? el);
    return {
      focused: el === document.activeElement,
      unobscured: el.contains(target),
      visibleRing: parseFloat(style.outlineWidth) > 0 && style.outlineStyle !== 'none'
        && style.outlineColor !== 'rgba(0, 0, 0, 0)',
    };
  });
  assert.deepEqual(result, { focused:true, unobscured:true, visibleRing:true }, name + ' keyboard focus');
}
for (const [width, height, dark] of viewports) {
  test('hiring pages at ' + width + 'px ' + (dark ? 'dark' : 'light'), {timeout: 180000}, async t => {
    assert.equal(readFileSync(join(dist,'.hireonyx-origin'),'utf8').trim(), site);
    assert.ok(chrome, 'Use CHROME_PATH to point at a local Chrome or Chromium binary.');
    const browser = await chromium.launch({executablePath:chrome, headless:true});
    t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width,height}, reducedMotion:'reduce', serviceWorkers:'block'});
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // These synthetic responses exercise layout only. The PostgreSQL journey
    // separately tests authentication, decisions, uploads and authorization.
    let role;
    let adminLocks = 0;
    let latest = [];
    let external = [];
    let saved = false;
    const fixtures = {
      '/api/applications/mine': {applications:[]},
      '/api/jobs/mine': {jobs:[]},
      '/api/onboarding': {memberships:[], email_verified:true},
      '/api/review/overview': {
        pending_recruiters:0, pending_jobs:0, pending_reports:0, open_jobs:0,
        disabled_accounts:0, recruiter_accounts:0,
      },
    };
    await page.route('**/*', route => {
      const req = route.request();
      const {origin, pathname, searchParams} = new URL(req.url());
      if (origin === site && role) {
        const reply = value => route.fulfill({json:{success:true, ...value}});
        if (req.method() === 'POST' && pathname === '/api/auth/login') {
          const profile = {
            id:role, role:role === 'recruiter' ? 'recruiter' : 'seeker',
            is_reviewer:role === 'admin', email_verified:true,
            full_name:'Example User', email:'example@example.test',
          };
          return reply({profile, expiresIn:600, token:'fixture'});
        }
        if (role === 'admin' && req.method() === 'POST' && pathname === '/api/admin/unlock') {
          return reply({adminToken:'fixture-admin', expiresIn:600});
        }
        if (role === 'admin' && req.method() === 'POST' && pathname === '/api/admin/lock') {
          assert.equal(req.headers().authorization, 'Bearer fixture');
          assert.equal(req.headers()['x-admin-session'], 'fixture-admin');
          adminLocks++;
          return reply({});
        }
        if (role === 'seeker' && req.method() === 'GET') {
          if (pathname === '/api/applications/check/opening') return reply({ application: null });
          if (pathname === '/api/jobs/opening/saved') return reply({ saved });
        }
        if (role === 'seeker' && pathname === '/api/jobs/shortlist' && req.method() === 'GET') {
          assert.equal(req.headers().authorization, 'Bearer fixture');
          const jobs = searchParams.get('view') === 'saved' && !saved ? [] : [{ ...listing, saved }];
          return reply({ jobs, total: jobs.length, open_total: 1, saved_total: Number(saved) });
        }
        if (role === 'seeker' && pathname === '/api/jobs/opening/saved' && ['POST','DELETE'].includes(req.method())) {
          assert.equal(req.headers().authorization, 'Bearer fixture');
          saved = req.method() === 'POST';
          return reply({ saved });
        }
        if (req.method() === 'GET' && Object.hasOwn(fixtures,pathname)) return reply(fixtures[pathname]);
      }
      if (origin !== site || req.method() !== 'GET') {
        errors.push('Unexpected external request or write');
        return route.abort();
      }
      if (pathname === '/api/jobs') {
        const jobs = searchParams.get('location') === 'Bengaluru' ? [listing] : latest;
        return route.fulfill({json:{success:true, jobs, total:jobs.length,
          employer_jobs:external, employer_total:external.length}});
      }
      if (pathname === '/api/jobs/opening') return route.fulfill({json:{success:true, job:listing}});
      if (pathname === '/api/jobs/locations') {
        return route.fulfill({json:{success:true, counts:{
          Bengaluru:1, Pune:0, Mumbai:0, Hyderabad:0, Delhi:0, Chennai:0, Kolkata:0, Remote:0,
        }}});
      }
      if (req.isNavigationRequest()) return route.fulfill({path:join(dist, 'index.html')});
      if (/^\/(assets|images)\/[\w-]+\.(js|css|woff2|webp)$/.test(pathname) || ['/favicon.svg','/appearance.js'].includes(pathname)) {
        return route.fulfill({path: join(dist,pathname)});
      }
      errors.push('Unexpected path ' + pathname);
      return route.abort();
    });
    const check = async (name, ready = page.getByRole('heading',{level:1}).first()) => {
      await ready.waitFor();
      await page.evaluate(()=>document.fonts.ready);
      const outside = await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      if (outside > 1) errors.push(name + ' overflows by ' + outside + 'px');
      if (edge) {
        const clipped = await page.evaluate(clippedContent);
        if (clipped.length) errors.push([name, 'overflow inside control or content block', clipped]);
      }
      const failures = await page.evaluate(async () => {
        const result = await window.axe.run(document, {
          runOnly: { type:'tag', values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa'] },
        });
        return result.violations.map(v => [v.id, v.nodes.slice(0,4).map(n=>n.target)]);
      });
      if (failures.length) errors.push([name,failures]);
      if (process.env.QA_SNAPSHOTS) {
        await page.screenshot({path:join(process.env.QA_SNAPSHOTS,width + '-' + name + '.png')});
      }
    };
    const link = name => page.getByRole('link',{name,exact:true});
    const button = name => page.getByRole('button',{name,exact:true});
    await page.goto(site);
    const mode = page.getByRole('switch', {name:'Dark mode'});
    assert.equal(await mode.getAttribute('aria-checked'), 'true');
    assert.equal(await page.locator('html').evaluate(node=>node.classList.contains('dark')),true);
    await mode.press('Space');
    assert.equal(await mode.getAttribute('aria-checked'), 'false');
    if (dark) await mode.click();
    await page.reload();
    assert.equal(await mode.getAttribute('aria-checked'), String(dark));
    assert.equal(await page.locator('html').evaluate(node=>node.classList.contains('dark')),dark);
    await page.addScriptTag({content:axe.source});
    await page.getByText(/No open listings yet/).waitFor();
    await check('home');
    external = [{
      company:'Example Studio', board:'example', posting:'12345', location:'Bengaluru',
      title:'Research Engineering Intern, AI Evaluations', detail:'Internship · On-site',
      summary:'Prepare datasets and measure results across languages.', reviewed:'2026-12-23',
    }];
    for (const path of ['/', '/jobs']) {
      await page.goto(site + path);
      await page.addScriptTag({content:axe.source});
      const outbound = page.getByRole('link',{name:/Apply on employer site/});
      await outbound.waitFor();
      assert.equal(await outbound.getAttribute('href'), 'https://job-boards.greenhouse.io/example/jobs/12345');
      assert.equal(await outbound.getAttribute('rel'), 'noopener noreferrer');
      assert.equal(await page.getByText(/No open listings yet|No open roles yet/).count(), 0);
      await check(path === '/' ? 'employer-home' : 'employer-jobs', outbound);
    }
    external = [];
    await page.goto(site);
    await page.addScriptTag({content:axe.source});
    await page.getByText(/No open listings yet/).waitFor();
    if (edge) {
      const search = page.getByRole('search', {name:'Search jobs'});
      await search.getByRole('searchbox').focus();
      await page.keyboard.press('Tab');
      await checkFocus(search.getByLabel('Location'), 'Location');
      await page.keyboard.press('Tab');
      await checkFocus(button('Find jobs'), 'Find jobs');
    }
    if (process.env.QA_DARK === '1') {
      const primary = page.locator('.hx-search button[type="submit"]');
      const track = mode.locator('.theme-track');
      // The release transition can outlive a change in the motion preference.
      // Wait for each phase to settle before measuring the next position.
      const settledPosition = async () => {
        await primary.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
        return primary.boundingBox();
      };
      for (const motion of ['no-preference', 'reduce']) {
        await page.emulateMedia({ reducedMotion: motion });
        await primary.hover();
        const original = await settledPosition();
        await page.mouse.down();
        const pressed = await settledPosition();
        assert.equal(pressed.y - original.y, motion === 'reduce' ? 0 : 3);
        await page.mouse.move(1, 1);
        await page.mouse.up();
        assert.equal((await settledPosition()).y, original.y);
      }
      await page.emulateMedia({ forcedColors: 'active' });
      assert.notEqual(await track.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
      await page.emulateMedia({ forcedColors: 'none' });
      latest = [
        listing,
        { ...listing, id:'design', title:'Product Designer', company:'South Mill',
          type:'remote', location:'Remote', salary_min:65000, salary_max:95000 },
        { ...listing, id:'data', title:'Data Analyst', company:'Pinecone Labs',
          location:'Pune', salary_min:40000, salary_max:60000 },
      ];
      await page.reload();
      await page.addScriptTag({ content: axe.source });
      await page.getByText('Data Analyst', {exact:true}).waitFor();
      assert.equal(await page.locator('.hx-open .hx-listing').count(), latest.length);
      await check('home-active');
      latest = [];
    }
    const rail = page.locator('#cities');
    assert.equal(await button('Previous locations').isDisabled(),true);
    await button('More locations').click();
    await page.waitForFunction(() => document.getElementById('cities').scrollLeft > 0);
    await button('Previous locations').click();
    await page.waitForFunction(() => document.getElementById('cities').scrollLeft === 0);
    assert.ok(await rail.getByRole('link',{name:'Bengaluru'}).evaluate(node =>
      Math.abs(node.getBoundingClientRect().left - node.parentElement.getBoundingClientRect().left) < 2));
    if (width < 1021) {
      await button('Open menu').click();
      await page.getByRole('navigation',{name:'Mobile'}).getByRole('link',{name:'Find jobs'}).focus();
      await page.keyboard.press('Escape');
      assert.equal(await button('Open menu').evaluate(node=>node===document.activeElement),true);
    }
    await link('All locations').click();
    await page.getByText('1 open role', {exact:true}).waitFor();
    await check('locations');
    assert.equal(await page.locator('main .hx-city').count(),8);
    for (const img of await page.locator('main .hx-city img').all()) {
      await img.scrollIntoViewIfNeeded();
      await img.evaluate(n=>n.decode());
      assert.ok(await img.evaluate(n=>n.naturalWidth>0 && n.offsetWidth>0));
    }
    await link('Bengaluru').click();
    await page.getByText(listing.title).waitFor();
    await check('results');
    if (width <= 990) {
      const trigger = button('Filters (1)');
      await trigger.click();
      const dialog = page.getByRole('dialog',{name:'Job filters'});
      await check('filters',dialog);
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
      await page.waitForFunction(() => document.activeElement?.classList.contains('hx-mobileFilter'));
      assert.equal(await trigger.evaluate(node => node === document.activeElement),true);
    }
    await page.getByText(listing.title).click();
    await page.getByText('About the role').waitFor();
    await check('details');
    await link('All jobs').click();
    await page.getByText(listing.title).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('location'),'Bengaluru');
    const input = page.getByRole('searchbox');
    await input.fill('Designer');
    await button('Clear search').click();
    assert.equal(await input.inputValue(),'');
    assert.equal(await input.evaluate(n=>n===document.activeElement),true);
    assert.equal(new URL(page.url()).searchParams.get('location'),'Bengaluru');
    await button('Remove location filter: Bengaluru').click();
    assert.equal(await input.evaluate(n=>n===document.activeElement),true);
    assert.equal(new URL(page.url()).searchParams.has('location'),false);
    await page.goto(site+'/jobs?location=Jaipur');
    await page.addScriptTag({content:axe.source});
    await page.getByText('No roles match your search.').waitFor();
    await check('unlisted-city');
    await button('Clear all filters').click();
    await page.getByText('No open roles yet',{exact:true}).waitFor();
    await check('empty');
    await page.locator('main').getByRole('link',{name:'Post a job'}).click();
    assert.equal(await button('Recruiter').getAttribute('aria-pressed'),'true');
    await check('signup');
    await link('Sign in').click();
    await check('login');
    await link('Forgot password?').click();
    await check('reset');
    async function dashboard(identity, path, populated) {
      role = identity;
      await page.goto(site+path);
      await page.addScriptTag({content:axe.source});
      await page.getByLabel('Email address').fill('example@example.test');
      await page.getByLabel('Password',{exact:true}).fill('fictional UI test value');
      await button('Sign in').click();
      if (role === 'admin') {
        await page.getByLabel('Authenticator code').fill('123456');
        await button('Unlock admin').click();
        await page.getByText(populated ? '12 pending' : 'No pending reviews').waitFor();
      } else if (role === 'recruiter') {
        await page.getByRole('region',{name:'Job listings'}).waitFor();
        if (populated) {
          await page.getByText('Candidate pipeline').waitFor();
          const search = page.getByRole('searchbox', { name: 'Search by job title or company' });
          await page.evaluate(() => document.fonts.ready);
          // Overflow checks on the page alone cannot detect clipped input text.
          const visible = await search.evaluate(input => {
            const style = getComputedStyle(input);
            const hint = getComputedStyle(input, '::placeholder');
            const context = document.createElement('canvas').getContext('2d');
            context.font = [hint.fontWeight, hint.fontSize, hint.fontFamily].join(' ');
            return context.measureText(input.placeholder).width <=
              input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          });
          assert.ok(visible, 'Recruiter search must show its full placeholder');
        }
      } else await page.getByText(populated ? 'Data Analyst' : 'No applications yet').waitFor();
      assert.equal(new URL(page.url()).pathname,path);
      assert.equal(await mode.getAttribute('aria-checked'), String(dark));
      await check(populated ? identity + '-active' : identity);
      if (identity === 'admin') {
        // Finish the lock before navigating to another identity. Chromium may
        // otherwise dispatch the old page's pagehide request after the switch.
        const previousLocks = adminLocks;
        const [locked] = await Promise.all([
          page.waitForResponse(site + '/api/admin/lock'),
          button('Lock admin').click(),
        ]);
        assert.equal(locked.status(), 200);
        await page.getByLabel('Authenticator code').waitFor();
        assert.equal(adminLocks, previousLocks + 1);
      }
      if (role === 'seeker' && populated) {
        await link('Browse jobs').click();
        await button('Save job · ' + listing.title).click();
        await button('Saved 1').click();
        await button('Remove from saved jobs · ' + listing.title).waitFor();
        await check('saved');
        const compare = button('Upload a PDF to compare skills');
        assert.equal(await compare.getAttribute('aria-expanded'), 'false');
        await compare.focus();
        await page.keyboard.press('Enter');
        await button('Choose a Resume PDF').waitFor();
        await check('comparison');
        await page.keyboard.press('Space');
        assert.equal(await compare.getAttribute('aria-expanded'), 'false');
        assert.equal(await button('Choose a Resume PDF').isVisible(), false);
        await button('Remove from saved jobs · ' + listing.title).click();
        await page.getByText('No saved jobs are open right now.').waitFor();
        await button('Open roles 1').click();
        await button('Save job · ' + listing.title).waitFor();
        assert.equal(saved, false);
        await page.getByText(listing.title, {exact:true}).click();
        await button('Apply Now').click();
        const application = page.getByRole('dialog', {name:'Apply for ' + listing.title});
        await application.getByText('example@example.test', {exact:true}).waitFor();
        assert.equal(await application.getByRole('checkbox').count(), 0);
        const exposed = await application.locator('footer button').evaluateAll(buttons =>
          buttons.map(button => {
            const box = button.getBoundingClientRect();
            return button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
          }));
        assert.deepEqual(exposed, [true, true], 'Application actions must stay above bookmark notices');
        await check('apply', application);
        await button('Close application').click();
      }
      if (role === 'recruiter' && populated) {
        for (const [stage, count] of [['Open', 4], ['Pending', 1], ['Paused', 1]]) {
          const lane = page.locator('.hr-board-lane[data-stage="' + stage + '"]');
          await lane.waitFor();
          assert.equal(await lane.locator('h3 > span').first().innerText(), String(count));
        }
        if (edge) {
          const card = page.locator('.hr-board-card').filter({hasText:listing.title});
          await card.getByRole('link',{name:'Applicants (8)'}).focus();
          await page.keyboard.press('Tab');
          const manage = card.getByRole('button',{name:/^Manage /});
          await checkFocus(manage, 'Manage listing');
          await page.keyboard.press('Enter');
          const close = card.getByRole('button',{name:/^Close /});
          await close.waitFor();
          await check('board-expanded', close);
          await page.keyboard.press('Tab');
          await checkFocus(card.getByRole('button',{name:'Pause',exact:true}), 'Pause job');
          await page.keyboard.press('Escape');
          await manage.waitFor();
          await checkFocus(manage, 'Return from listing details');
        }
      }
    }
    const routes = [['seeker','/dashboard'], ['recruiter','/recruiter/dashboard'], ['admin','/admin']];
    for (const populated of [false, true]) {
      if (populated) Object.assign(fixtures, populatedDashboards());
      for (const [identity, path] of routes) await dashboard(identity, path, populated);
    }
    assert.equal(adminLocks, 2);
    assert.deepEqual(errors,[]);
  });
}

// Force a real skeleton paint before allowing the feed and location counts
// through. Sum all unexpected shifts here (stricter than one CLS window).
if (!edge && !process.env.QA_DARK) {
  test('late discovery results preserve layout and routing respects keyboard focus and motion preferences', { timeout: 60000 }, async t => {
    const browser = await chromium.launch({ executablePath: chrome, headless: true });
    t.after(() => browser.close());
    for (const [width, height] of [[360, 800], [1440, 960]]) {
      const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'no-preference' });
      page.setDefaultTimeout(10000);
      await page.addInitScript(() => {
        const shifts = [];
        const observer = new PerformanceObserver(entries => shifts.push(...entries.getEntries()));
        observer.observe({ type: 'layout-shift', buffered: true });
        window.unexpectedShifts = () => [...shifts, ...observer.takeRecords()]
          .reduce((sum, entry) => sum + (entry.hadRecentInput ? 0 : entry.value), 0);
        const animate = Element.prototype.animate;
        window.routeAnimations = 0;
        Element.prototype.animate = function(...args) {
          if (this.id === 'main') window.routeAnimations++;
          return animate.apply(this, args);
        };
      });
      const jobs = Array.from({length:6}, (_, i) => ({...listing, id:'role-' + i, title:'Transit designer ' + i}));
      const firstFeed = Promise.withResolvers();
      const counts = Promise.withResolvers();
      await page.route('**/*', async route => {
        const req = route.request();
        const { origin, pathname } = new URL(req.url());
        if (origin !== site || req.method() !== 'GET') return route.abort();
        if (pathname === '/api/jobs') {
          await firstFeed.promise;
          return route.fulfill({json:{success:true, jobs, total:jobs.length}});
        }
        if (pathname === '/api/jobs/locations') {
          await counts.promise;
          return route.fulfill({json:{success:true, counts:{ Pune: 1, Mumbai: 4, Bengaluru: 0 }}});
        }
        if (req.isNavigationRequest()) return route.fulfill({ path:join(dist, 'index.html') });
        if (/^\/(assets|images)\/[\w-]+\.(js|css|woff2|webp)$/.test(pathname) || ['/favicon.svg','/appearance.js'].includes(pathname)) {
          return route.fulfill({path:join(dist, pathname)});
        }
        return route.abort();
      });
      const painted = () => page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      const stable = async path => {
        await painted();
        const shifts = await page.evaluate(() => window.unexpectedShifts());
        t.diagnostic(width + 'px ' + path + ' unexpected shift score ' + shifts.toFixed(4));
        assert.ok(shifts <= .1, path + ' shifted by ' + shifts);
      };
      await page.goto(site);
      await page.locator('#home-openings .summit-loading').first().waitFor();
      await painted();
      firstFeed.resolve();
      await page.getByText(jobs[0].title, {exact:true}).waitFor();
      await stable('Home');

      await page.goto(site + '/locations');
      const city = page.getByRole('link', { name: 'Pune', exact: true });
      await city.waitFor();
      await painted();
      const before = await page.locator('.hx-grid').boundingBox();
      counts.resolve();
      await page.getByText('1 open role', { exact:true }).waitFor();
      await stable('Locations');
      const after = await page.locator('.hx-grid').boundingBox();
      assert.ok(Math.abs(after.height - before.height) < 1, 'late city counts moved the grid');

      await city.press('Enter');
      await page.getByRole('heading', { name:'Jobs in Pune' }).waitFor();
      assert.equal(await page.evaluate(() => document.activeElement.id), 'main');
      assert.equal(await page.evaluate(() => window.routeAnimations), 1);
      const search = page.getByRole('searchbox');
      await search.fill('Transit');
      await page.getByText('6 roles found', { exact:true }).waitFor();
      assert.equal(await search.evaluate(el => el === document.activeElement), true);
      assert.equal(await page.evaluate(() => window.routeAnimations), 1);
      await page.emulateMedia({ reducedMotion:'reduce' });
      await page.goBack();
      await page.getByRole('heading', { name:'Explore by location' }).waitFor();
      assert.equal(await page.evaluate(() => window.routeAnimations), 1);
      await page.close();
    }
  });
}
