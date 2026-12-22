import { useState } from 'react';
import { ChakraProvider, createSystem, defaultBaseConfig, IconButton } from '@chakra-ui/react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight, Bookmark, Check, ChevronDown, History, Menu, Moon, Plus, Search, SlidersHorizontal, Sun, X } from 'lucide-react';
import { Action } from '../Action';
import { navs } from '../navigation';
import form from '../media/forma.webp';
import './Forma.css';

const system=createSystem(defaultBaseConfig,{preflight:false,disableLayers:true});
const code=i=>String(i).padStart(2,'0');
function Icon({label,children,...props}){
  return <IconButton unstyled aria-label={label} title={label} className="fm-icon" {...props}>{children}</IconButton>
}
function Nav({m}){
 return <header className="fm-nav">
  <button className="fm-logo" onClick={()=>m.go('jobs')}>
    <svg viewBox="0 0 40 40" aria-hidden="true" width="38" height="38"><path fill="currentColor" d="M0 0h10v19h10v11H10v10H0zM30 0h10v40H30V21H20V10h10z"/></svg>HireOnyx
  </button>
  <nav>{navs.map(([key,label])=><button key={key} onClick={()=>m.go(key)} aria-current={key===(m.page==='detail'?'jobs':m.page)?'page':undefined}>{label}</button>)}</nav>
  <div className="fm-tools"><Icon label={m.dark?'Light mode':'Dark mode'} onClick={m.toggle}>{m.dark?<Sun size={20}/>:<Moon size={19}/>}</Icon>
   <Action variant="outline" onClick={()=>{m.clear();m.setOnlySaved(true);m.go('jobs')}}><Bookmark size={16}/>Saved ({m.saved.length})</Action>
   <button className="fm-burger" aria-label="Open menu" onClick={m.menu}><Menu/></button></div>
 </header>
}
function Cover({m}){
 return <div className="fm-cover">
  <div className="fm-poster">
    <p><span></span> Careers across India</p>
    <h1>The work<br/><i>index.</i></h1>
  </div>
  <figure><img src={form} width="1254" height="1254" alt=""/></figure>
  <aside>
    <span>Browse by discipline</span>
    {['Design','Engineering','Product','Data'].map(t=><button key={t} data-active={m.query===t} onClick={()=>{m.clear();if(m.query!==t)m.setQuery(t);document.querySelector('.fm-find').scrollIntoView({block:'start'})}}>{t}
      {m.query===t?<X size={17}/>:<ArrowUpRight size={18}/>}</button>)}
  </aside>
 </div>
}
function Listing({m}){
 const [expanded,setExpanded]=useState(null);
 const scroll=()=>document.querySelector('.fm-index').scrollIntoView({behavior:'smooth'});
 return <>
 <Cover m={m}/>
 <form className="fm-find" onSubmit={e=>{e.preventDefault();scroll()}}>
    <label><Search size={22}/><input type="search" placeholder="Search by role, company or skill" value={m.query} onChange={e=>m.setQuery(e.target.value)} aria-label="Job search"/></label>
    <label><select value={m.city} onChange={e=>m.setCity(e.target.value)} aria-label="Job location"><option value="">All locations</option>{m.cities.map(city=><option key={city}>{city}</option>)}</select><ChevronDown size={17}/></label>
    <Action type="submit">Find jobs <ArrowRight size={19}/></Action>
 </form>
 <section className="fm-index">
  <div className="fm-sub"><h2>{m.onlySaved?'Saved jobs':'Open positions'} <sup>{code(m.results.length)}</sup></h2>
    <div>{(m.query||m.city||m.onlySaved||m.minSalary>0)&&<button onClick={m.clear}>Reset</button>}
      <button onClick={()=>m.setSort(m.sort==='salary'?'newest':'salary')}>{m.sort==='salary'?'Highest pay':'Newest'}<ArrowDown size={15}/></button>
      <button onClick={m.filter}><SlidersHorizontal size={16}/>Filters</button></div>
  </div>
  {m.results.map((j,i)=><article key={j.id} className="fm-listing">
    <div className="fm-line">
      <small>{code(i+1)}</small>
      <button className="fm-job" onClick={()=>m.open(j)}><span>{j.logo}</span><strong><bdi>{j.title}</bdi><em>{j.company}</em></strong></button>
      <span>{j.city}</span><span>{j.type}</span><b>{j.salary}<em>per month</em></b>
      <Icon label={'Save '+j.title} aria-pressed={m.saved.includes(j.id)} onClick={()=>m.save(j)}><Bookmark size={18} fill={m.saved.includes(j.id)?'currentColor':'none'}/></Icon>
      <Icon label={'Preview '+j.title} aria-expanded={expanded===j.id} onClick={()=>setExpanded(expanded===j.id?null:j.id)}>{expanded===j.id?<X size={21}/>:<Plus size={22}/>}</Icon>
    </div>
    {expanded===j.id&&<div className="fm-preview"><p>{j.description}</p><Action onClick={()=>m.open(j)}>View job <ArrowRight size={15}/></Action></div>}
  </article>)}
  {!m.results.length&&<div className="fm-preview">No jobs match these filters.<Action onClick={m.clear}>Reset search</Action></div>}
 </section>
 </>
}
function Detail({m}){
 const j=m.selected;
 return <div className="fm-detail">
   <aside><button onClick={m.back}><ArrowLeft size={16}/>Back</button><span>{j.logo}</span><h2>{j.company}</h2>
    <p>{j.city} / {j.type}</p><p>{j.salary} per month</p></aside>
   <article>
     <p>{j.team} / {j.mode}</p>
     <h1>{j.title}</h1>
     <div className="fm-pair"><Action onClick={()=>m.apply(j)}>{m.applied(j)?'Track application':'Apply now'}<ArrowUpRight size={17}/></Action>
      <Action variant="outline" onClick={()=>m.save(j)}><Bookmark size={16}/>{m.saved.includes(j.id)?'Saved':'Save job'}</Action></div>
     {[['The role',j.description],['Requirements',j.requirements],['Skills',j.skills.join('  /  ')]].filter(([,v])=>v).map(([title,value],i)=><section key={title}><h3>{code(i+1)} / {title}</h3><p>{value}</p></section>)}
   </article>
 </div>
}
function Records({m}){
 const [stat,choose]=useState('');
 const admin=m.page==='admin',candidate=m.page==='applications';
 const items=(admin?m.queue:candidate?m.applications:m.hiring).map((x,i)=>({row:x, title:candidate?x.job.title:x.title,
  label:admin?x.company:candidate?x.job.company:x.city, state:admin?x.kind:x.status,extra:x.date||x.applicants+' candidates',number:code(i+1)}));
 const counts=[...new Set(items.map(x=>x.state))];
 const active=counts.includes(stat)?stat:'';
 const visible=items.filter(x=>!active||x.state===active);
 const open=x=>admin?m.review(x):candidate?m.open(x.job):m.manage(x);
 return <div className="fm-records">
  <header><div><p>{admin?'Trust and safety':candidate?'Candidate workspace':'Studio North'}</p>
    <h1>{admin?'Review desk':candidate?'Applications':'Hiring desk'}<i>.</i></h1></div>
   {admin?<Action onClick={m.activity}><History size={17}/>History</Action>:candidate?<Action onClick={()=>m.go('jobs')}>Search jobs<ArrowRight size={17}/></Action>:<Action onClick={m.post}>New listing<Plus size={17}/></Action>}
  </header>
  <div className="fm-overview">
    {['',...counts].map(x=><button aria-pressed={x===active} onClick={()=>choose(x)} key={x}><span>{x||'All entries'}</span><strong>{code(items.filter(entry=>!x||entry.state===x).length)}</strong></button>)}
  </div>
  <div className="fm-recordlist">
   {visible.map(({row,title,label,state,extra,number})=><button key={row.id} onClick={()=>open(row)}>
     <small>{number}</small><strong><bdi>{title}</bdi><em>{label}</em></strong><span>{state}</span><span>{extra}</span><ArrowUpRight/>
   </button>)}
   {!visible.length&&<p><Check/> All items reviewed.</p>}
  </div>
 </div>
}
export default function Forma({m}){
 return <ChakraProvider value={system}><main className={'fm'+(m.dark?' fm-dark':'')}>
    <div className="fm-wrap"><Nav m={m}/>{m.page==='jobs'?<Listing m={m}/>:m.page==='detail'?<Detail m={m}/>:<Records key={m.page} m={m}/>}</div>
 </main></ChakraProvider>
}
