// Fictitious roles for visual comparison only. Brand pictograms from Simple Icons 13.
const files = import.meta.glob('./marks/*.svg', { eager: true, query:'?raw', import:'default' });
const ink = {'Figma':'#1b1b1e',Linear:'#625bdf', Stripe:'#635bff', Notion:'#fdfdfb', Vercel:'#141414', Razorpay:'#1267ed', Airbnb:'#ff4960',GitHub:'#1c1928',Atlassian:'#0758db',Swiggy:'#f86c00',Dropbox:'#0061ff',Spotify:'#1ed760'};
export function Mark({company}) {
  const svg = files['./marks/'+company.toLowerCase()+'.svg'] || '';
  const path = svg.match(/<path d="([^"]+)"/)?.[1];
  return <svg aria-hidden="true" width="100%" height="100%" viewBox="0 0 40 40" style={{display:'block',flexShrink:0}}>
    <rect width="40" height="40" rx="10" fill={ink[company]||'#17304e'} stroke="#8882"/>
    {company==='Figma' ? <g>
      <path fill="#f24e1e" d="M20 7H15.5a4.5 4.5 0 1 0 0 9H20z"/>
      <path fill="#ff7262" d="M20 7H24.5a4.5 4.5 0 1 1 0 9H20z"/>
      <path fill="#a259ff" d="M20 16H15.5a4.5 4.5 0 1 0 0 9H20z"/>
      <path fill="#0acf83" d="M20 25H15.5a4.5 4.5 0 1 0 4.5 4.5z"/>
      <circle cx="24.5" cy="20.5" r="4.5" fill="#1abcfe"/>
    </g> : path?<path transform="translate(8,8)" d={path} fill={['Spotify','Notion'].includes(company)?'#151516':'white'}/>:<text x="20" y="27" fill="white" textAnchor="middle" fontSize="20">{company[0]}</text>}
  </svg>
}
