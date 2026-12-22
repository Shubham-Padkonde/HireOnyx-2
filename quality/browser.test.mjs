// Test the compiled SPA in an isolated browser. No live DNS, API, signup or mail.
// Run after building with the fictitious https://careers.company.org origin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import axe from 'axe-core';

const dist = join(import.meta.dirname, '../frontend/dist');
const site = 'https://careers.company.org';
const chrome = process.env.CHROME_PATH ||
  ['/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
const listing = {
  id: 'opening', title: 'Frontend Engineer — Transit Maps', company: 'Example Studio',
  location: 'Bengaluru', type: 'full-time', salary_min: 45000, salary_max: 65000,
  description: 'Build public transport maps with the journey planning team.',
  requirements: 'Experience with accessible forms and mobile browsers.',
  skills_required: ['React', 'TypeScript'], revision: 1, created_at: '2026-12-18T18:35:00.000Z',
};

function populatedDashboards() {
  const titles = [listing.title, 'Product Designer', 'Data Analyst', 'UX Researcher', 'Mobile Engineer', 'Platform Engineer'];
  const jobs = titles.map((title, i) => ({
    ...listing, title, id: 'job-' + i, company_verified: true, is_active: true,
    location: ['Bengaluru', 'Remote', 'Pune', 'Bengaluru', 'Hyderabad', 'Mumbai'][i],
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

for (const [width, height, dark] of [[360,800,false],[768,1024,true],[1440,960,false]]) {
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
        if (req.method() === 'GET' && Object.hasOwn(fixtures,pathname)) return reply(fixtures[pathname]);
      }
      if (origin !== site || req.method() !== 'GET') {
        errors.push('Unexpected external request or write');
        return route.abort();
      }
      if (pathname === '/api/jobs') {
        const jobs = searchParams.get('location') === 'Bengaluru' ? [listing] : [];
        return route.fulfill({json:{success:true, jobs, total:jobs.length}});
      }
      if (pathname === '/api/jobs/opening') return route.fulfill({json:{success:true, job:listing}});
      if (req.isNavigationRequest()) return route.fulfill({path:join(dist, 'index.html')});
      if (/^\/(assets|images)\/[\w-]+\.(js|css|woff2|webp)$/.test(pathname) || pathname === '/favicon.svg') {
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
    await page.addScriptTag({content:axe.source});
    if (dark) await button('Switch to dark mode').click();
    await page.getByText(/No open listings yet/).waitFor();
    await check('home');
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
      await check(populated ? identity + '-active' : identity);
    }
    const routes = [['seeker','/dashboard'], ['recruiter','/recruiter/dashboard'], ['admin','/admin']];
    for (const populated of [false, true]) {
      if (populated) Object.assign(fixtures, populatedDashboards());
      for (const [identity, path] of routes) await dashboard(identity, path, populated);
    }
    assert.deepEqual(errors,[]);
  });
}
