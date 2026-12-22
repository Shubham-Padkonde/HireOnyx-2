import {useState} from 'react';
import {Button} from '@heroui/button';
import * as Switch from '@radix-ui/react-switch';
import {ArrowUpRight, ArrowRight, ArrowLeft, Search, MapPin, Bookmark, Sun, Moon, Menu, ChevronDown, Plus, X, SlidersHorizontal, History, MountainSnow, Users, Check, BriefcaseBusiness, Clock, Calendar} from 'lucide-react';
import {navs} from '../navigation';
import SummitBoard from './SummitBoard';
import './Summit.css';

function Call({children,onClick,...rest}){
  return <Button disableRipple disableAnimation className="sm-call" onPress={onClick} {...rest}>{children}</Button>
}
function Logo(){
 return <svg width="40" height="32" viewBox="0 0 40 32" aria-hidden="true" fill="currentColor"><path fillRule="evenodd" d="M0 29 15 3l6 10L27 3l13 26h-6L26.6 14 18 29h-6l6-10-3-5L6 29z"/><path d="m22 29 5-9 4.5 9z"/></svg>;
}
function SummitHeader({m}){
 return <header className="sm-nav sm-width">
    <div className="sm-identity">
      <button className="sm-brand" onClick={()=>m.go('jobs')}><Logo/>HireOnyx</button>
      {m.standalone&&<span className="sm-sample">Sample data</span>}
    </div>
    <nav>{navs.map(([id,label])=><button key={id} aria-current={(m.page==='detail'?'jobs':m.page)===id?'page':undefined} onClick={()=>m.go(id)}>{label}</button>)}</nav>
    <div className="sm-user">
      <Switch.Root aria-label="Dark mode" checked={m.dark} onCheckedChange={m.toggle} className="sm-mode"><Sun size={14}/><Moon size={14}/><Switch.Thumb className="sm-knob">{m.dark?<Moon size={15}/>:<Sun size={15}/>}</Switch.Thumb></Switch.Root>
      <button className="sm-saved" aria-label="Saved jobs" onClick={()=>{m.clear();m.setOnlySaved(true);m.go('jobs')}}><Bookmark size={18}/>{m.saved.length}</button>
      <button className="sm-avatar" aria-label="My applications" onClick={()=>m.go('applications')}>AP</button>
      <button className="sm-menu" aria-label="Open navigation" onClick={m.menu}><Menu size={24}/></button>
    </div>
  </header>
}
function Hero({m}){
 const hero=m.page==='jobs';
 const info={applications:['My','applications',m.applications.length+' roles in your tracker'],recruiter:['Hiring','board','Studio North   /   Recruiting'],admin:['Review','queue','Trust & safety   /   Administrator'],detail:[null,null,'']}[m.page];
 return <div className={'sm-hero '+(hero?'tall':'')}>
   <SummitHeader m={m}/>
   <div className="sm-width sm-intro">{hero?
      <>
       <h1>Where will you<br/>work <em>next?</em></h1>
       <form className="sm-search" onSubmit={e=>{e.preventDefault();document.getElementById('sm-roles').scrollIntoView({block:'start'});document.getElementById('sm-roles').focus({preventScroll:true})}}>
        <label><Search size={21}/><input value={m.query} onChange={e=>m.setQuery(e.target.value)} placeholder="Job title, company or skill" aria-label="Job search" maxLength={160}/>{m.query&&<button type="button" aria-label="Clear search" onClick={()=>m.setQuery('')}><X size={17}/></button>}</label>
        <label><MapPin size={19}/><select aria-label="City" value={m.city} onChange={e=>m.setCity(e.target.value)}><option value="">All locations</option>{m.cities.map(x=><option key={x}>{x}</option>)}</select><ChevronDown size={16}/></label>
        <Call type="submit">Search <ArrowRight size={17}/></Call>
       </form>
       <span className="sm-peak"><MountainSnow size={15}/> The Himalayas, India</span>
      </>:m.page==='detail'?<button className="sm-back" onClick={m.back}><ArrowLeft size={17}/>Back</button>:
      <><p>{info[2]}</p><div className="sm-split"><h1>{info[0]} <em>{info[1]}</em></h1>
       {m.page==='recruiter'?<Call onClick={m.post}><Plus size={18}/>Post a job</Call>:m.page==='admin'?<Call onClick={m.activity}><History size={17}/>History</Call>:null}</div></>}
    </div>
 </div>
}
function Save({m,j}){
 const saved=m.saved.includes(j.id);
 return <button type="button" aria-label={'Save '+j.title} aria-pressed={saved} className="sm-book" onClick={()=>m.save(j)}><Bookmark fill={saved?'currentColor':'none'} size={18}/></button>
}
function Card({j,m,status,date}){
 return <article className="sm-card">
    <div className="sm-split"><div className="sm-company"><div className="sm-emblem">{j.logo}</div><div><strong>{j.company}</strong><span>{date?'Applied '+date:j.age==='Now'?'Just posted':j.age+' ago'}</span></div></div>
    {status?<strong className="sm-status">{status}</strong>:<Save m={m} j={j}/>}</div>
    <h3><button onClick={()=>m.open(j)}>{j.title}</button></h3>
    <div className="sm-meta"><MapPin size={15}/>{j.city}{j.city!==j.mode&&<><i/>{j.mode}</>}<i/>{j.type}</div>
    <footer><span>{j.salary} <small>/ month</small></span><ArrowUpRight size={18}/></footer>
 </article>
}
function Explore({m}){
 return <div className="sm-width sm-explore">
    <div className="sm-head" id="sm-roles" tabIndex="-1">
       <div role="group" aria-label="Show jobs"><button aria-pressed={!m.onlySaved} onClick={()=>m.setOnlySaved(false)}>Open roles <span>{m.openCount}</span></button>
       <button aria-pressed={m.onlySaved} onClick={()=>m.setOnlySaved(true)}>Saved <span>{m.savedCount}</span></button></div>
       <div><label><select aria-label="Sort" value={m.sort} onChange={e=>m.setSort(e.target.value)}><option value="newest">Newest first</option><option value="salary">Highest pay</option></select><ChevronDown size={15}/></label>
       <button className="sm-filter" aria-label="Filters" onClick={m.filter}><SlidersHorizontal size={16}/> <span>Filters</span>{!!m.minSalary&&<i/>}</button></div>
    </div>
    <div className="sm-grid">{m.results.map(j=><Card key={j.id} j={j} m={m}/>)}</div>
    {!m.results.length&&<div className="sm-empty">No jobs match this search. <button onClick={m.clear}>View all roles</button></div>}
 </div>
}
function Detail({m}){
 const j=m.selected;
 return <div className="sm-width sm-detail">
   <article>
    <div className="sm-company"><div className="sm-emblem">{j.logo}</div>{j.company}</div><h1>{j.title}</h1>
    <div className="sm-meta"><MapPin size={15}/>{j.city} <BriefcaseBusiness size={15}/>{j.type} <Clock size={15}/>{j.age==='Now'?'Just now':j.age+' ago'}</div>
    <h2>About the role</h2><p>{j.description}</p><h2>What you’ll bring</h2><p>{j.requirements}</p>
    <div className="sm-tags">{j.skills.map(s=><button key={s} onClick={()=>{m.clear();m.setQuery(s);m.go('jobs')}}>{s}</button>)}</div>
   </article>
   <aside><p>Monthly pay</p><h2>{j.salary}</h2>
    <div className="sm-actions"><Call onClick={()=>m.apply(j)}>{m.applied(j)?'View application':'Apply for this job'}<ArrowRight size={17}/></Call><Save j={j} m={m}/></div>
    <p>PDF only · Up to 5 MB</p></aside>
 </div>
}
function ReviewQueue({m}){
 const [tab,set]=useState('All');
 const data=m.queue;
 const tabs=['Company','Job','Report'];
 const rows=tab==='All'?data:data.filter(x=>x.kind===tab);
 return <section className="sm-width sm-desk">
   <div className="sm-grid">{tabs.map((x,i)=><button key={x} aria-pressed={x===tab} onClick={()=>set(tab===x?'All':x)}>
      {i===0?<BriefcaseBusiness/>:i===1?<Calendar/>:<Users/>}
      <span>{{Job:'Job approvals',Company:'Companies',Report:'Reports'}[x]}</span>
      <b>{data.filter(item=>item.kind===x).length}</b>
   </button>)}</div>
   <div className="sm-split"><h2>Pending decisions</h2><button onClick={()=>set('All')}>Show all ({data.length})</button></div>
   <div className="sm-sheet">{rows.map(item=><button key={item.id} onClick={()=>m.review(item)}>
      <span><bdi>{item.title}</bdi><small>{item.company}</small></span><span>{item.kind}</span>
      <span>{item.date}</span><i>Review <ArrowUpRight size={17}/></i>
   </button>)}{!rows.length&&<div className="sm-empty"><Check size={22}/> You’re up to date.</div>}</div>
 </section>
}
export default function Summit({m}){
 return <div className={'sm '+(m.dark?'sm-dark':'')}><Hero m={m}/>
   <main>{m.page==='jobs'?<Explore m={m}/>:m.page==='detail'?<Detail m={m}/>:m.page==='applications'?
     <div className="sm-width sm-grid sm-tracker">{m.applications.map(a=><Card key={a.id} j={a.job} status={a.status} date={a.date} m={m}/>)}</div>
     :m.page==='recruiter'?<SummitBoard m={m}/>:<ReviewQueue m={m}/>}</main></div>
}
