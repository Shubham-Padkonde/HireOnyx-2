import {Mark} from './Mark';
const entries = [
  ['Figma','Senior Product Designer','Bengaluru','Design',120,180,'Hybrid','Prototyping, Design systems, Figma','Shape how designers and developers work together. You’ll lead the design of tools that help teams move from an early idea to a shipped product.','Bring a portfolio that shows your process, including the trade-offs you made with engineering. Experience shipping complex design tools is welcome.'],
  ['Linear','Frontend Engineer','Remote','Engineering',145,210,'Remote','React, TypeScript, CSS','Build a fast, keyboard-friendly issue tracker. Work on rendering performance, accessibility and interactions used by product teams every day.','Show an interface you built in React and describe how you measured its performance.'],
  ['Stripe','Product Manager, Payments','Pune','Product',110,160,'Hybrid','Payments, SQL, Analytics','Improve the checkout experience for Indian businesses. Own a roadmap that brings payments, risk and design teams together.','Experience with financial products and an ability to interpret transaction data.'],
  ['Notion','Brand Designer','Mumbai','Design',75,110,'On-site','Illustration, Art direction, Typography','Design launch campaigns, editorial graphics and physical pieces for the community team.','Share a portfolio with identity and illustration work in more than one format.'],
  ['Vercel','Developer Experience Engineer','Remote','Engineering',100,155,'Remote','Next.js, JavaScript, Node.js','Write examples and build tools that make shipping web applications more predictable.','Share a developer tool or a technical guide you have built.'],
  ['Razorpay','Data Analyst','Bengaluru','Data',65,98,'Hybrid','SQL, Python, Reporting','Study checkout funnels and help merchants understand where customers drop off.','Comfort working with transaction data, SQL and visual explanations.'],
  ['Airbnb','UX Researcher','Delhi','Research',90,145,'Hybrid','Interviews, Research, Synthesis','Study how families plan journeys across India and share findings with design partners.','Experience interviewing participants and planning qualitative studies.'],
  ['GitHub','Platform Engineer','Hyderabad','Engineering',100,185,'On-site','Go, Kubernetes, DevOps','Make development infrastructure reliable for teams collaborating across time zones.','Hands-on experience building, deploying and operating reliable services.'],
  ['Atlassian','Product Design Intern','Pune','Design',28,45,'Hybrid','Interaction, Figma, Research','Pair with a mentor to improve the onboarding experience for collaboration tools.','An example of a student or personal design project and an interest in usability.','Internship'],
  ['Swiggy','Operations Associate','Chennai','Operations',35,55,'On-site','Planning, Excel, Logistics','Work with local restaurant partners to improve pickup and delivery operations.','Experience working with operational teams and reporting data.'],
  ['Dropbox','Mobile Engineer','Kolkata','Engineering',85,135,'Hybrid','Swift, Kotlin, Mobile','Make offline file access simpler for people working across phones and laptops.','Show a feature shipped on iOS or Android and explain its impact.'],
  ['Spotify','Content Strategist','Mumbai','Marketing',55,90,'Hybrid','Writing, Editorial, Music','Develop music discovery campaigns with artists and local editorial teams.','Bring examples of memorable, audience-led campaigns.','Contract'],
];
export const jobs = entries.map(([company,title,city,team,lo,hi,mode,skills,description,requirements,type='Full-time'], i)=>({
  id:'j'+i, company,title,city,type,mode,team,skills:skills.split(', '),description,requirements,
  logo:<Mark company={company}/>, salary:'₹'+lo.toLocaleString('en-IN')+'k – ₹'+hi.toLocaleString('en-IN')+'k',
  pay:hi*1000,age:['2h','3h','5h','7h','9h','12h','16h','1d','1d','2d','3d','4d'][i]
}));
export const hiring = [0,1,2,3,5].map((i,n)=>({...jobs[i],company:'Studio North',logo:<Mark company="Studio North"/>,id:'h'+n,
  status:['Open','Open','Pending','Open','Paused'][n],applicants:[14,23,0,8,6][n]}));
export const applications = [4,6,9,11].map((i,n)=>({job:jobs[i],id:'a'+i,date:[19,16,12,4][n]+' Dec',status:['Interview','In review','Applied','Offer'][n]}));
export const queue = [
  ['Company','Recruiter verification','Drift Studio','Confirm the company registration and the authority of the hiring contact.'],
  ['Job','Product Manager, Payments','Studio North','Compare the published monthly range, duties and employer details with the company record.', 'h2'],
  ['Report','Unclear salary range','Eastbank Labs','The monthly pay in the description differs from the displayed salary band.'],
  ['Job','Visual Designer','Portfolio Works','Check that the role, working hours and application requirements are consistent.'],
  ['Company','Recruiter verification','Motion House','Review the representative’s authority to post on behalf of the studio.'],
  ['Report','External payment requested','Purple Tree','The candidate reported a request for a joining fee. Escalate before relisting.'],
].map(([kind,title,company,detail,ref],i)=>({id:'r'+i,kind,title,company,detail,ref,date:(21-i)+' Dec'}));
