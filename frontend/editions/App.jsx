import { useState, useEffect, useRef } from 'react';
import {Mark} from './Mark';
import { ChevronDown, ChevronLeft, ChevronRight, Layers, Check } from 'lucide-react';
import { jobs, hiring as originalHiring, applications as submitted, queue as originalQueue } from './catalog';
import { search } from './search';
import Modal from './Modal';
import './base.css';

const cities=[...new Set(['Remote',...jobs.map(j=>j.city)])];
function ReviewBar({index,change,names}) {
  return <header className="pick">
    <span><Layers size={15}/>Design review</span>
    <nav aria-label="Choose a design">{names.map((name,i)=><button key={name} aria-pressed={index===i} onClick={()=>change(i)}><small>0{i+1}</small>{name}</button>)}</nav>
    <div className="pick-mobile">
      <button aria-label="Previous design" onClick={()=>change((index+4)%5)}><ChevronLeft size={17}/></button>
      <label><select aria-label="Choose a design" value={index} onChange={e=>change(+e.target.value)}>
        {names.map((x,i)=><option value={i} key={x}>0{i+1} / {x}</option>)}
      </select><ChevronDown size={12}/></label>
      <button aria-label="Next design" onClick={()=>change((index+1)%5)}><ChevronRight size={17}/></button>
    </div>
    <span className="safe-label">Local preview · Sample data</span>
  </header>;
}
const start = new URLSearchParams(location.hash.substring(1));
export default function App({ choices }){
  const names=Object.keys(choices);
  const standalone=names.length===1;
  const [index,changeIndex]=useState(Math.max(0,names.findIndex(n=>n===start.get('design'))));
  const [page,setPage]=useState(['detail','applications','recruiter','admin'].includes(start.get('page'))?start.get('page'):'jobs');
  const [appearance,setAppearance]=useState([true,false,true,false,false]);
  const [query,setQuery]=useState('');
  const [city,setCity]=useState('');
  const [sort,setSort]=useState('newest');
  const [minSalary,setMinSalary]=useState(0);
  const [saved,setSaved]=useState(['j1','j4']);
  const [onlySaved,setOnlySaved]=useState(false);
  const [applications,setApplications]=useState(submitted);
  const [hiring,setHiring]=useState(originalHiring);
  const [queue,setQueue]=useState(originalQueue);
  const [selected,select]=useState(jobs[0]);
  const [modal,show]=useState(null);
  const [notice,setNotice]=useState('');
  const [decisions,record]=useState([]);
  const [posted,setPosted]=useState([]);
  const backTo=useRef('jobs');
  const timer=useRef();
  const all=[...posted.filter(x=>hiring.some(y=>y.id===x.id&&y.status==='Open')),...jobs];
  const matches=search(all,{query,city,sort,minSalary,onlySaved:false,saved});
  const savedMatches=matches.filter(job=>saved.includes(job.id));
  const results=onlySaved?savedMatches:matches;
  const name=names[index];
  const Design=choices[name];
  const dark=appearance[index];
  useEffect(()=>{
    document.title=name+' · HireOnyx';
    window.scrollTo(0,0);
    if (location.protocol.startsWith('http') || location.protocol==='file:') {
      try{history.replaceState(null,'','#design='+name+'&page='+page)} catch { /* sandboxed viewer */ }
    }
  },[name,page]);
  function notify(value){
    setNotice(value);
    clearTimeout(timer.current);
    timer.current=setTimeout(()=>setNotice(''),2600);
  }
  function go(next){show(null);setPage(next);window.scrollTo(0,0)}
  function open(job){
    if(page!=='detail')backTo.current=page;
    select(job);go('detail')
  }
  function clear(){setQuery('');setCity('');setSort('newest');setMinSalary(0);setOnlySaved(false)}
  function save(job){
    const on=saved.includes(job.id);
    setSaved(old=>on ? old.filter(x=>x!==job.id) : [...old,job.id]);
    notify(on?'Removed from saved jobs':'Saved to your shortlist');
  }
  function applied(job){return applications.some(a=>a.job.id===job.id)}
  function addApplication(job){
    if(applied(job))return;
    setApplications(prev=>[{id:'a-'+job.id,job,status:'Applied',date:'Today'},...prev]);
    setHiring(prev=>prev.map(x=>x.id===job.id?{...x,applicants:x.applicants+1}:x));
    go('applications');notify('Sample application added');
  }
  function post(data) {
    const id='p'+(hiring.length+1);
    const job={...jobs[0],...data,company:'Studio North',logo:<Mark company="Studio North"/>,status:'Pending',applicants:0,id,age:'Now'};
    setHiring(prev=>[job,...prev]);
    setQueue(prev=>[{id:'q-'+id,kind:'Job',company:job.company,title:job.title,date:'Today',ref:id,detail:job.city+' · '+job.salary+'/mo. '+job.description},...prev]);
    show(null);notify('Listing sent to the sample review queue');
  }
  function decision(item,approved) {
    const job=hiring.find(j=>item.ref===j.id);
    setQueue(prev=>prev.filter(q=>q.id!==item.id));
    record(old=>[{...item,approved},...old]);
    if(job){
      setHiring(prev=>prev.map(x=>x.id===item.ref?{...x,status:approved?'Open':'Changes requested'}:x));
      if(approved)setPosted(prev=>[{...job,status:'Open'},...prev]);
    }
    show(null);notify(item.kind==='Report'?(approved?'Report resolved':'Report escalated'):(approved?'Approved in this preview':'Changes requested'));
  }
  function pause(job){
    setHiring(prev=>prev.map(x=>x.id===job.id?{...x,status:x.status==='Open'?'Paused':'Open'}:x));
    show(null);notify(job.status==='Open'?'Listing paused':'Listing reopened');
  }
  const m={name,page,go,open,standalone,openCount:matches.length,savedCount:savedMatches.length,back:()=>go(backTo.current),dark,toggle:()=>setAppearance(old=>old.map((x,i)=>i===index?!x:x)),
    query,setQuery,city,setCity,sort,setSort,minSalary,setMinSalary,cities,clear,notify,results,jobs:all,
    selected:page==='detail'? selected : results.find(x=>x.id===selected.id)||results[0]||selected,select,
    saved,save,onlySaved,setOnlySaved,applied,applications,hiring,queue,decisions,
    apply:job=>applied(job)?go('applications'):show({kind:'Apply',job}),
    filter:()=>show({kind:'Filters'}),post:()=>show({kind:'Post a job'}),review:item=>show({kind:'Review',item}),
    manage:job=>show({kind:'Manage role',job}),menu:()=>show({kind:'Menu'}),activity:()=>show({kind:'Decision history'})};
  return <>
    {!standalone&&<ReviewBar names={names} index={index} change={i=>{changeIndex(i);setNotice('');show(null)}}/>}
    <div className="edition-root" data-standalone={standalone} data-edition={name} data-tone={dark?'dark':'light'}>
      <Design key={name} m={m}/>
    </div>
    {modal&&<Modal m={m} model={modal} close={()=>show(null)} post={post} add={addApplication} decision={decision} pause={pause}/>}
    <div role="status" className="hx-notice">{notice&&<><Check size={16}/>{notice}</>}</div>
  </>
}
