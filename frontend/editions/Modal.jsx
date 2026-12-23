import {useState} from 'react';
import {Dialog, DialogPanel, DialogTitle, DialogBackdrop, Description} from '@headlessui/react';
import {X, FileCheck2, ArrowRight, Check} from 'lucide-react';
import {Action} from './Action';
import {search} from './search';
import {navs} from './navigation';
function Filters({m,close}){
  const [values,set]=useState({city:m.city,minSalary:m.minSalary,onlySaved:m.onlySaved,sort:m.sort});
  const change=field=>e=>set({...values,[field]:field==='onlySaved'?e.target.checked:field==='minSalary'?+e.target.value:e.target.value});
  const count=search(m.jobs,{...values,query:m.query,saved:m.saved}).length;
  return <form onSubmit={e=>{e.preventDefault();m.setSort(values.sort);m.setMinSalary(values.minSalary);m.setCity(values.city);m.setOnlySaved(values.onlySaved);close()}}>
    <label>Location<select value={values.city} onChange={change('city')}><option value="">Anywhere</option>{m.cities.map(x=><option key={x}>{x}</option>)}</select></label>
    <label>Monthly target<select value={values.minSalary} onChange={change('minSalary')}><option value="0">Any pay</option>{[20000,40000,60000,80000,100000,150000,200000].map(x=><option value={x} key={x}>₹{x.toLocaleString('en-IN')}</option>)}</select></label>
    <p>Includes pay ranges that reach your target.</p>
    <label>Order by<select value={values.sort} onChange={change('sort')}><option value="newest">Newest first</option><option value="salary">Highest pay first</option></select></label>
    <label className="check"><input type="checkbox" checked={values.onlySaved} onChange={change('onlySaved')}/> Saved jobs only</label>
    <footer><Action type="button" variant="ghost" onClick={()=>{m.clear();close()}}>Clear all</Action><Action type="submit">Show {count} {count===1?'job':'jobs'} <ArrowRight size={16}/></Action></footer>
  </form>
}
function Posting({m,post}){
  function submit(e){
    e.preventDefault();
    const data=Object.fromEntries(new FormData(e.currentTarget));
    if(!data.title.trim()||!data.description.trim())return;
    post({...data,title:data.title.trim(),pay:Number(data.pay),salary:'₹'+Number(data.pay).toLocaleString('en-IN'),
      team:'General',mode:data.city==='Remote'?'Remote':'Hybrid',skills:[],requirements:'See the listed responsibilities and qualifications.'});
  }
  return <form onSubmit={submit}>
    <label>Role title<input required name="title" maxLength="90" pattern=".*\S.*" placeholder="Product Designer"/></label>
    <label>Location<select name="city">{m.cities.map(x=><option key={x}>{x}</option>)}</select></label>
    <label>Monthly salary (₹)<input type="number" name="pay" min="1" max="2147483647" placeholder="85000" required/></label>
    <label>Description<textarea maxLength="1200" rows="3" name="description" required defaultValue="Collaborate with the product team to design and ship new customer experiences."/></label>
    <p>Studio North · A reviewer must approve each new listing.</p>
    <footer><Action type="submit">Submit for review <ArrowRight size={16}/></Action></footer>
  </form>
}
export default function Modal({m,model,close,post,add,decision,pause}){
  const {kind,job,item}=model;
  return <Dialog open onClose={close} className="local-layer" data-edition={m.name} data-tone={m.dark?'dark':'light'}>
    <DialogBackdrop className="local-backdrop"/>
    <div className="local-holder"><DialogPanel className="local-dialog">
      <header><DialogTitle>{kind}</DialogTitle><Action size="icon" variant="ghost" aria-label="Close dialog" onClick={close}><X size={19}/></Action></header>
      {kind==='Filters'?<Filters m={m} close={close}/>:kind==='Menu'?<nav>{navs.map(([key,label])=><Action key={key} variant={m.page===key?'default':'outline'} onClick={()=>m.go(key)}>{label}<ArrowRight size={16}/></Action>)}</nav>:
      kind==='Apply'?<>
        <h3>{job.title}</h3><p>{job.company} · {job.city} · {job.salary} / mo</p>
        <div className="file"><FileCheck2/>Sample-Resume.pdf</div>
        <Description>This preview uses a fictional PDF. No information is uploaded or sent to an employer.</Description>
        <footer><Action onClick={()=>add(job)}>Submit sample application <ArrowRight size={16}/></Action></footer>
      </>:kind==='Post a job'?<Posting m={m} post={post}/>:kind==='Manage role'?<>
        <h3>{job.title}</h3><p>{job.city} · {job.status} · {job.applicants} applicants</p>
        {job.applicants>0&&<ul className="app-list">{['Anika Shah','Tara Rao','Arjun Das'].slice(0,job.applicants).map((x,i)=><li key={x}>{x}<span>{['Interview','In review','Applied'][i]}</span></li>)}</ul>}
        {job.applicants>3&&<p>Showing 3 of {job.applicants} sample profiles.</p>}
        {['Open','Paused'].includes(job.status)?<footer><Action onClick={()=>pause(job)}>{job.status==='Open'?'Pause listing':'Reopen listing'}</Action></footer>:<p>{job.status==='Pending'?'This listing is waiting for admin approval.':'The reviewer requested changes.'}</p>}
      </>:kind==='Review'?<>
        <p>{item.kind} · {item.company}</p><h3>{item.title}</h3><p>{item.detail}</p>
        <Description>Decision applies to the sample queue in this preview.</Description>
        <footer><Action variant="outline" onClick={()=>decision(item,false)}>{item.kind==='Report'?'Escalate':'Request changes'}</Action>
        <Action onClick={()=>decision(item,true)}><Check size={16}/>{item.kind==='Report'?'Resolve':'Approve'}</Action></footer>
      </>:<>{!m.decisions.length?<p>Review an item to see your decisions here.</p>:m.decisions.map(d=><p key={d.id}>{d.company} · {d.kind==='Report'?(d.approved?'Resolved':'Escalated'):(d.approved?'Approved':'Changes requested')}</p>)}</>}
    </DialogPanel></div>
  </Dialog>
}
