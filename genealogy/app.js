"use strict";
const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s));
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const slug=x=>String(x??"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g," ").trim();
const yr=x=>{const m=String(x||"").match(/\b(1[0-9]{3}|20[0-9]{2})\b/);return m?+m[0]:null};
const branchColors={"Blackwood":"#426852","McClenahan / Urie":"#906547","Wright / Beatty":"#766b97","Mitchell / Allen":"#9b625f","Cole / Scott":"#52778a","Reynolds":"#477984","Hodson / Quaker":"#9d863f","Wisehart / McCarty":"#7e7751","Faris":"#68754b"};
const color=b=>branchColors[b]||"#64796d";
const safeUrl=x=>{try{const u=new URL(x);return u.protocol==="https:"?u.href:""}catch{return ""}};
const dt=x=>String(x||"").replace(/^(\d{4})-(\d{2})-(\d{2})$/,(_,y,m,d)=>new Date(Date.UTC(+y,+m-1,+d)).toLocaleDateString("en-US",{timeZone:"UTC",year:"numeric",month:"short",day:"numeric"}));
const lifesp=p=>p.birth||p.death?[p.birth?dt(p.birth):"?",p.death?dt(p.death):"?"].join(" – "):"Dates unknown";
const evidence=s=>({supported:"Supported",tentative:"Tentative",conflict:"Conflicting",private:"Private",open:"Open",resolved:"Resolved"}[s]||s);
const chip=s=>`<span class="chip ${esc(s)}">${esc(evidence(s))}</span>`;
let data,publicData,P,S,parents,children,spouses,localMode=false;
let state={view:"tree",focus:"family",selected:null,direction:"ancestors",depth:4,hypotheses:true,zoom:1,query:"",branch:"",evidence:"",from:"",to:"",sort:"relevance",scope:"smart",kind:"Milestone",span:25,issueStatus:"all",sourceKind:""};
const main=$("#main"), inspector=$("#inspector");
function validate(d){
 if(!d||d.schemaVersion!==1||!["people","links","sources","events","issues","branches"].every(k=>Array.isArray(d[k])))throw Error("This isn't an atlas data file (schema version 1).");
 if(d.people.length>10000)throw Error("Data file is too large.");
 const ids=new Set(),src=new Set();
 for(const x of d.sources){if(typeof x.id!=="string"||!x.id||src.has(x.id)||typeof x.title!=="string")throw Error("Invalid or duplicate source.");src.add(x.id)}
 const checkSources=a=>Array.isArray(a)&&a.every(k=>src.has(k));
 for(const x of d.people){if(typeof x.id!=="string"||!x.id||ids.has(x.id)||typeof x.name!=="string"||!x.name||typeof x.branch!=="string"||!["supported","tentative","conflict"].includes(x.status)||!checkSources(x.sources))throw Error("Invalid or duplicate person: "+x.id);ids.add(x.id)}
 for(const x of d.links){if(!ids.has(x.from)||!ids.has(x.to)||x.from===x.to||!["parent","spouse"].includes(x.type)||!["supported","tentative","conflict"].includes(x.status)||!checkSources(x.sources))throw Error("Invalid relationship: "+x.from+" → "+x.to)}
 for(const x of d.events){if(!Number.isInteger(x.year)||x.year<1||x.year>2200||!Array.isArray(x.people)||!x.people.every(k=>ids.has(k))||!checkSources(x.sources))throw Error("Invalid event: "+x.title)}
 for(const x of d.issues){if(!Array.isArray(x.people)||!x.people.every(k=>ids.has(k))||!checkSources(x.sources)||!["open","conflict","resolved"].includes(x.status))throw Error("Invalid issue: "+x.title)}
 if(!d.branches.length||!d.branches.every(b=>ids.has(b.root)&&typeof b.label==="string"))throw Error("Invalid branch root.");
 const graph=new Map(d.people.map(x=>[x.id,[]]));for(const x of d.links)if(x.type==="parent")graph.get(x.from).push(x.to);
 const visiting=new Set(),done=new Set();function dfs(k){if(visiting.has(k))throw Error("Cyclic parent relationship: "+k);if(done.has(k))return;visiting.add(k);for(const n of graph.get(k))dfs(n);visiting.delete(k);done.add(k)}for(const k of ids)dfs(k);
 return d
}
function init(d,local=false){
 validate(d);data=d;localMode=local;P=new Map(d.people.map(p=>[p.id,p]));S=new Map(d.sources.map(s=>[s.id,s]));
 parents=new Map(d.people.map(p=>[p.id,[]]));children=new Map(d.people.map(p=>[p.id,[]]));spouses=new Map(d.people.map(p=>[p.id,[]]));
 for(const l of d.links){if(l.type==="parent"){parents.get(l.to).push({...l,id:l.from});children.get(l.from).push({...l,id:l.to})}else{spouses.get(l.from).push({...l,id:l.to});spouses.get(l.to).push({...l,id:l.from})}}
 state={...state,focus:P.has("family")?"family":d.branches[0].root,selected:null,view:"tree",query:"",branch:"",evidence:"",from:"",to:""};
 $("#global-search").value="";$("#updated").textContent=local?"Local file · not uploaded":`Updated ${data.updated||"—"}`;$("#updated").title=data.sourceModified?"Google Doc revision: "+new Date(data.sourceModified).toLocaleString():"";
 $("#reset-data").hidden=!local;$("#people-count").textContent=d.people.filter(p=>!p.private).length;$("#issue-count").textContent=d.issues.filter(i=>i.status!=="resolved").length;closeInspector();
 if(!local){const [v,id]=decodeURIComponent(location.hash.slice(1)).split("/");if(["tree","people","timeline","research","sources"].includes(v))state.view=v;if(id&&P.has(id))state.focus=id}
 render()
}
function setHash(){if(!localMode)history.replaceState(null,"",`#${state.view}${state.view==="tree"?"/"+encodeURIComponent(state.focus):""}`)}
function renderNav(){
 $$("#nav button").forEach(b=>{b.classList.toggle("active",b.dataset.view===state.view);if(b.dataset.view===state.view)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current")});
 $("#branch-menu").innerHTML=data.branches.map(b=>`<button data-root="${esc(b.root)}" class="${state.view==="tree"&&state.focus===b.root?"active":""}"><span class="branch-dot" style="--branch:${color(P.get(b.root).branch)}"></span>${esc(b.label)}</button>`).join("")
}
function render(){renderNav();setHash();({tree:renderTree,people:renderPeople,timeline:renderTimeline,research:renderResearch,sources:renderSources}[state.view])()}
function switchView(v){$("#global-search").value="";$("#suggestions").hidden=true;state.view=v;state.query="";state.scope="smart";state.branch="";state.evidence="";state.from="";state.to="";closeInspector();render()}
function focus(id,direction="ancestors"){if(!P.has(id))return;$("#global-search").value="";$("#suggestions").hidden=true;state.focus=id;state.direction=direction;state.view="tree";state.selected=null;closeInspector();render()}
const header=(title,description,extra="")=>`<div class="view-heading"><div><h1>${esc(title)}</h1><p>${esc(description)}</p></div>${extra}</div>`;
const options=(arr,sel,all="")=>`<option value="">${esc(all)}</option>`+arr.map(v=>`<option ${v===sel?"selected":""} value="${esc(v)}">${esc(v)}</option>`).join("");
const branches=()=>Array.from(new Set(data.people.filter(p=>!p.private).map(p=>p.branch))).sort();
const searchText=p=>slug([p.name,p.branch,p.birth,p.death,p.place,p.notes,...(p.aliases||[]),...p.sources.map(id=>S.get(id)?.title)].join(" "));
const searchScore=(p,q)=>AtlasSearch.score(p,q,p.sources.map(id=>S.get(id)?.title||"").join(" "));
const matches=(p,q)=>!q||searchScore(p,q)>0;
const limitSearch=(people,q,scope="smart")=>AtlasSearch.filterRanked(people.map(p=>({p,score:searchScore(p,q)})),q,scope).map(x=>x.p);
function personFilter(p){
 if(state.branch&&p.branch!==state.branch)return false;
 if(state.evidence&&state.evidence!==(p.private?"private":p.status))return false;
 if(!matches(p,state.query))return false;
 if(state.from||state.to){let b=yr(p.birth),d=yr(p.death);if(b===null&&d===null)return false;if(state.from&&(d??b)<+state.from)return false;if(state.to&&(b??d)>+state.to)return false;}
 return true
}
function sourcesHtml(ids){return (ids||[]).map(id=>{const s=S.get(id);if(!s)return "";const url=safeUrl(s.url);return `<div class="source-link">${url?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)} ↗</a>`:`<strong>${esc(s.title)}</strong>`}<small>${esc(s.kind||"")}</small>${s.detail?`<small>${esc(s.detail)}</small>`:""}</div>`}).join("")}
function showPerson(id){
 const p=P.get(id);if(!p)return;state.selected=id;inspector.hidden=false;
 const groups=[["Parents",parents.get(id)],["Spouses",spouses.get(id)],["Children",children.get(id)]];
 inspector.innerHTML=`<div class="inspector-top"><span class="eyebrow">Individual record</span><button data-close aria-label="Close details">×</button></div><span style="color:${color(p.branch)};font-size:12px;font-weight:650">${esc(p.branch)}</span><h2>${esc(p.name)}</h2><div class="detail-years">${esc(lifesp(p))}</div>${p.place?`<div class="detail-place">${esc(p.place)}</div>`:""}<div style="margin-top:10px">${chip(p.private?"private":p.status)}</div>${p.aliases?.length?`<p class="detail-place">Also: ${esc(p.aliases.join(", "))}</p>`:""}<p class="profile-note">${esc(p.notes||"No additional biography recorded yet.")}</p><div class="profile-actions"><button class="primary" data-focus="${esc(id)}" data-direction="ancestors">Explore ancestors</button><button data-focus="${esc(id)}" data-direction="descendants">Descendants</button></div>${groups.map(([label,list])=>`<div class="section-label">${label} · ${list.length}</div>${list.length?list.map(r=>`<button class="relation" data-person="${esc(r.id)}" title="${esc(r.note||evidence(r.status))}"><span>${esc(P.get(r.id).name)}${r.note?`<small style="display:block;color:var(--muted);font-size:10px">${esc(r.note)}</small>`:""}</span>${r.status!=="supported"?chip(r.status):`<span class="arrow">›</span>`}</button>`).join(""):"<p class='detail-place'>No records added.</p>"}`).join("")}<div class="section-label">Source notes</div>${sourcesHtml(p.sources)}${groups.some(([,list])=>list.length)?`<details class="connection-sources"><summary>Relationship evidence</summary>${groups.flatMap(([label,list])=>list.map(r=>`<div class="source-link"><strong>${esc(P.get(r.id).name)}</strong> · ${esc(label)}<small>${esc(evidence(r.status))}${r.note?" — "+esc(r.note):""}</small>${sourcesHtml(r.sources)}</div>`)).join("")}</details>`:""}${data.issues.some(i=>i.people.includes(id))?`<div class="section-label">Research questions</div>${data.issues.filter(i=>i.people.includes(id)).map(i=>`<p class="source-link"><strong>${esc(i.title)}</strong><br>${esc(i.detail)}<br><small>Next: ${esc(i.next)}</small></p>`).join("")}`:""}`;
 $$(".tree-card").forEach(b=>b.classList.toggle("active",b.dataset.person===id));inspector.scrollTop=0
}
function closeInspector(){inspector.hidden=true;state.selected=null;$$(".tree-card.active").forEach(b=>b.classList.remove("active"))}
function treeNode(id,level,path=[]){
 const p=P.get(id),rels=(state.direction==="ancestors"?parents:children).get(id).filter(l=>state.hypotheses||l.status==="supported");
 const valid=rels.filter(l=>!path.includes(l.id));
 let descendants=level<state.depth?valid:[];
 let st=p.private?"private":p.status;
 return `<div class="pedigree"><div class="family-node"><button class="tree-card ${st} ${state.selected===id?"active":""}" data-person="${esc(id)}" style="--branch:${color(p.branch)}" title="${esc(p.name)}: view record">${st==="conflict"?'<span class="node-status" title="Conflicting evidence">!</span>':st==="tentative"?'<span class="node-status" title="Tentative">?</span>':""}<span class="person-name">${esc(p.name)}</span><span class="person-years">${esc(p.private?"Recent generation":lifesp(p))}</span>${p.place?`<span class="person-place">${esc(p.place)}</span>`:""}</button>${level>=state.depth&&valid.length?`<button class="more-node" data-focus="${esc(id)}" data-direction="${state.direction}" title="Continue from this person">+${valid.length} ›</button>`:""}</div>${descendants.length?`<div class="offspring">${descendants.map(l=>`<div class="link-branch ${l.status==="supported"?"":"tentative"}" title="${esc(l.note||evidence(l.status))}">${treeNode(l.id,level+1,[...path,id])}</div>`).join("")}</div>`:""}</div>`
}
function renderTree(){
 const p=P.get(state.focus);
 const historical=data.people.filter(x=>!x.private).length;
 main.innerHTML=header("Family tree","Choose a branch or any individual to trace connections. Select a name to inspect its evidence.",`<div class="statline"><span><strong>${historical}</strong> historical people</span><span><strong>${data.sources.length}</strong> sources</span></div>`)+
 `<div class="toolbar tree-toolbar"><label>Starting point <select id="branch-select" aria-label="Select family line"><option value="${esc(p.id)}">${esc(p.name)}</option>${data.branches.filter(b=>b.root!==p.id).map(b=>`<option value="${esc(b.root)}">${esc(b.label)}</option>`).join("")}</select></label><div class="toggle" aria-label="Tree direction"><button data-dir="ancestors" class="${state.direction==="ancestors"?"selected":""}">Ancestors</button><button data-dir="descendants" class="${state.direction==="descendants"?"selected":""}">Descendants</button></div><label>Generations <select id="depth">${[1,2,3,4,5,6,7,8,9,10].map(n=>`<option ${n===state.depth?"selected":""}>${n}</option>`).join("")}</select></label><label><input type="checkbox" id="hypotheses" ${state.hypotheses?"checked":""}> Include hypotheses</label><span class="spacer"></span><div class="toggle zoom-group" aria-label="Tree zoom"><button class="zoom-btn" data-zoom="-1" aria-label="Zoom out">−</button><button class="zoom-btn" data-zoom="0" aria-label="Reset zoom">100%</button><button class="zoom-btn" data-zoom="1" aria-label="Zoom in">+</button><button class="zoom-btn" data-fit aria-label="Fit tree width">Fit</button></div></div><div class="tree-legend"><span><i class="line-sample"></i>Supported relationship</span><span><i class="line-sample dashed"></i>Tentative relationship</span><span><strong style="color:var(--rust)">!</strong> Conflicting record</span><span><strong style="color:var(--rust)">?</strong> Working lead</span></div><div class="tree-viewport" id="tree-viewport" tabindex="0" aria-label="Family tree, scroll to explore"><div class="tree-inner"><div class="tree-scale">${treeNode(p.id,0)}</div></div></div><div class="tree-footer"><span id="tree-count"></span><span>Drag or scroll to explore. <button id="center-tree">Find starting person</button></span></div>`;
 const v=$("#tree-viewport"),scale=$(".tree-scale");$("#tree-count").textContent=`${$$(".tree-card").length} visible positions · ${state.direction==="ancestors"?"earlier generations extend to the right":"later generations extend to the right"}`;
 applyZoom();requestAnimationFrame(centerTree);
 $("#branch-select").onchange=e=>focus(e.target.value);
 $("#depth").onchange=e=>{state.depth=+e.target.value;renderTree()};
 $("#hypotheses").onchange=e=>{state.hypotheses=e.target.checked;renderTree()};
 $("#center-tree").onclick=centerTree;
 let drag=null,suppress=false;v.addEventListener("pointerdown",e=>{if(e.button!==0||e.pointerType==="touch"||e.target.closest("button"))return;drag={x:e.clientX,y:e.clientY,l:v.scrollLeft,t:v.scrollTop};v.classList.add("dragging");v.setPointerCapture(e.pointerId)});
 v.addEventListener("pointermove",e=>{if(drag){v.scrollLeft=drag.l+drag.x-e.clientX;v.scrollTop=drag.t+drag.y-e.clientY;suppress=true}});for(const k of ["pointerup","pointercancel"]){v.addEventListener(k,()=>{drag=null;v.classList.remove("dragging");setTimeout(()=>suppress=false,0)})}
}
function centerTree(){const v=$("#tree-viewport"),r=$(".tree-card");if(!v||!r)return;const vr=v.getBoundingClientRect(),rr=r.getBoundingClientRect();v.scrollLeft=0;v.scrollTop=Math.max(0,v.scrollTop+rr.top-vr.top-(v.clientHeight-rr.height)/2)}
function applyZoom(){const s=$(".tree-scale");if(!s)return;s.style.zoom=state.zoom;const b=$('[data-zoom="0"]');if(b)b.textContent=Math.round(state.zoom*100)+"%"}
function filterBar(extra=""){return `<div class="filter-row"><input type="search" id="filter-query" value="${esc(state.query)}" placeholder="Search names, spellings, places, notes…" aria-label="Filter people"><select id="filter-branch" aria-label="Family line">${options(branches(),state.branch,"All family lines")}</select><select id="filter-evidence" aria-label="Evidence status"><option value="">All evidence</option>${["supported","tentative","conflict","private"].map(s=>`<option value="${s}" ${s===state.evidence?"selected":""}>${evidence(s)}</option>`).join("")}</select>${extra}<button data-clear>Clear filters</button></div>`}
function bindFilters(update){for(const [id,key] of [["filter-query","query"],["filter-branch","branch"],["filter-evidence","evidence"],["filter-from","from"],["filter-to","to"],["sort-people","sort"],["filter-scope","scope"]]){const el=$("#"+id);if(el)el.addEventListener(el.type==="search"||el.type==="number"?"input":"change",()=>{state[key]=el.value;update()})}}
function renderPeople(){
 main.innerHTML=header("People","A searchable catalogue of everyone in the historical record.")+filterBar(`<label class="sr-only" for="filter-from">From year</label><input type="number" id="filter-from" placeholder="From year" min="1000" max="2100" value="${esc(state.from)}"><label class="sr-only" for="filter-to">To year</label><input type="number" id="filter-to" placeholder="To year" min="1000" max="2100" value="${esc(state.to)}"><select id="filter-scope" aria-label="Search scope"><option value="smart" ${state.scope==="smart"?"selected":""}>Smart search</option><option value="names" ${state.scope==="names"?"selected":""}>Names only</option><option value="all" ${state.scope==="all"?"selected":""}>All fields</option></select><select id="sort-people" aria-label="Sort results"><option value="relevance" ${state.sort==="relevance"?"selected":""}>Best match</option><option value="name" ${state.sort==="name"?"selected":""}>Name A–Z</option><option value="oldest" ${state.sort==="oldest"?"selected":""}>Oldest first</option><option value="newest" ${state.sort==="newest"?"selected":""}>Newest first</option></select>`)+`<div id="person-results"></div>`;
 bindFilters(updatePeople);updatePeople()
}
function updatePeople(){
 const result=limitSearch(data.people.filter(personFilter),state.query,state.scope).sort((a,b)=>state.sort==="relevance"?searchScore(b,state.query)-searchScore(a,state.query)||a.name.localeCompare(b.name):state.sort==="name"?a.name.localeCompare(b.name):state.sort==="oldest"?(yr(a.birth)??9999)-(yr(b.birth)??9999)||a.name.localeCompare(b.name):(yr(b.birth)??0)-(yr(a.birth)??0)||a.name.localeCompare(b.name));
 $("#person-results").innerHTML=`<p class="summary">${result.length} of ${data.people.length} people</p>${result.length?`<div class="table-scroll"><table><thead><tr><th>Person</th><th>Birth / death</th><th>Place</th><th>Evidence</th></tr></thead><tbody>${result.map(p=>`<tr data-person="${esc(p.id)}"><td><button data-person="${esc(p.id)}" class="table-name">${esc(p.name)}</button><div class="table-branch"><span class="branch-dot" style="--branch:${color(p.branch)};display:inline-block;margin-right:5px"></span>${esc(p.branch)}</div></td><td>${esc(p.private?"Private":lifesp(p))}</td><td>${esc(p.place||"—")}</td><td>${chip(p.private?"private":p.status)}</td></tr>`).join("")}</tbody></table></div>`:"<div class='empty'>No matching people. Try a different spelling or clear the filters.</div>"}`
}
function eventList(){
 let events=data.events.map((e,i)=>({...e,key:"e"+i}));
 if(state.kind==="All"||state.kind==="Life events"){
  const life=[];for(const p of data.people){if(p.private)continue;for(const [field,label] of [["birth","Born"],["death","Died"]]){const y=yr(p[field]);if(y&&p[field]&&!/ or |before|after|\?|–/.test(p[field]))life.push({year:y,date:dt(p[field]),title:`${p.name} — ${label.toLowerCase()}`,people:[p.id],place:field==="birth"?p.place:"",sources:p.sources,note:p.status==="conflict"?"Dates contain competing claims; see individual record.":"",kind:label,key:"p"+p.id+field})}}
  events=state.kind==="Life events"?life:[...events,...life]
 }
 return events.filter(e=>{
  if(!["Milestone","All","Life events"].includes(state.kind)&&e.kind!==state.kind)return false;
  if(state.branch&&!e.people.some(id=>P.get(id)?.branch===state.branch))return false;
  if(state.evidence&&!e.people.some(id=>(P.get(id)?.private?"private":P.get(id)?.status)===state.evidence))return false;
  return !state.query||slug([e.title,e.place,e.note,e.date,e.kind,...e.people.map(id=>searchText(P.get(id)))].join(" ")).includes(slug(state.query))
 }).sort((a,b)=>a.year-b.year)
}
let currentEvents=new Map();
function renderTimeline(){
 main.innerHTML=header("Timeline","Travel across centuries of family history, from early migrations and Quaker records to more recent generations.")+filterBar()+`<div class="toolbar timeline-controls"><label>Show <select id="timeline-kind">${["Milestone","All","Life events","Migration","Marriage","Faith","Record"].map(x=>`<option value="${x}" ${x===state.kind?"selected":""}>${x==="Milestone"?"Historical milestones":x}</option>`).join("")}</select></label><label>Scale <select id="timeline-span">${[10,25,50,100].map(x=>`<option value="${x}" ${x===state.span?"selected":""}>${x} years</option>`).join("")}</select></label><span class="spacer"></span><button data-time-scroll="-1">← Earlier</button><button data-time-scroll="1">Later →</button></div><div id="timeline-results"></div>`;
 $("#timeline-kind").onchange=e=>{state.kind=e.target.value;updateTimeline()};$("#timeline-span").onchange=e=>{state.span=+e.target.value;updateTimeline()};bindFilters(updateTimeline);updateTimeline()
}
function updateTimeline(){
 const events=eventList();currentEvents=new Map(events.map(e=>[e.key,e]));
 if(!events.length){$("#timeline-results").innerHTML="<div class='empty'>No events match the selected filters.</div>";return}
 const first=Math.floor(events[0].year/state.span)*state.span,last=Math.floor(events.at(-1).year/state.span)*state.span;
 const eras=[];for(let y=first;y<=last;y+=state.span){const sub=events.filter(e=>e.year>=y&&e.year<y+state.span);eras.push(`<section class="era" data-year="${y}"><div class="era-heading">${y}–${y+state.span-1}<small>${sub.length} ${sub.length===1?"event":"events"}</small></div>${sub.length?sub.map(e=>`<button class="timeline-event" data-event="${esc(e.key)}" style="--branch:${color(P.get(e.people[0])?.branch)}"><span class="event-kind">${esc(e.kind)}</span><span class="event-date">${esc(e.date)}</span><h3>${esc(e.title)}</h3><p>${esc(e.place||P.get(e.people[0])?.branch||"")}</p></button>`).join(""):"<div class='era-empty'>No recorded events</div>"}</section>`)}
 $("#timeline-results").innerHTML=`<div class="timeline-position"><output id="time-label">${first}</output><input id="time-slider" type="range" min="${first}" max="${last}" step="${state.span}" value="${first}" aria-label="Jump to year"><button id="time-oldest">Start</button><button id="time-latest">End</button></div><div class="timeline-scroll" id="timeline-scroll" tabindex="0" aria-label="Horizontal family timeline"><div class="timeline-track">${eras.join("")}<div id="timeline-tail" aria-hidden="true"></div></div></div><p class="summary">${events.length} events · scroll horizontally, use the year slider, or browse earlier and later. Select any event to read its sources.</p>`;
 const scroll=$("#timeline-scroll"),slider=$("#time-slider"),width=()=>$(".era")?.offsetWidth||292;
 const tail=$("#timeline-tail");const sizeTail=()=>{if(tail)tail.style.flex="0 0 "+Math.max(0,scroll.clientWidth-width())+"px"};sizeTail();const observer=new ResizeObserver(()=>{if(!scroll.isConnected){observer.disconnect();return}sizeTail()});observer.observe(scroll);
 const jump=y=>{scroll.scrollLeft=Math.max(0,(+y-first)/state.span*width());$("#time-label").textContent=y};
 slider.oninput=()=>jump(slider.value);$("#time-oldest").onclick=()=>jump(first);$("#time-latest").onclick=()=>jump(last);
 scroll.addEventListener("scroll",()=>{const index=Math.min(eras.length-1,Math.round(scroll.scrollLeft/width()));slider.value=first+index*state.span;$("#time-label").textContent=slider.value},{passive:true});
 scroll.addEventListener("wheel",e=>{if(Math.abs(e.deltaX)<Math.abs(e.deltaY)&&e.shiftKey){e.preventDefault();scroll.scrollLeft+=e.deltaY}},{passive:false})
}
function showEvent(key){const e=currentEvents.get(key);if(!e)return;state.selected=null;inspector.hidden=false;inspector.innerHTML=`<div class="inspector-top"><span class="eyebrow">Timeline event</span><button data-close aria-label="Close details">×</button></div><div class="detail-years">${esc(e.date)}</div><h2>${esc(e.title)}</h2><div class="event-details"><p class="detail-place">${esc(e.place)}</p><p>${esc(e.note||"")}</p></div><div class="section-label">People</div>${e.people.map(id=>`<button class="relation" data-person="${esc(id)}">${esc(P.get(id).name)} <span class="arrow">›</span></button>`).join("")}<div class="section-label">Sources</div>${sourcesHtml(e.sources)}`;inspector.scrollTop=0}
function renderResearch(){
 main.innerHTML=header("Research ledger","Keep unresolved questions, conflicting claims, and documented corrections separate from established relationships.")+
 `<div class="filter-row"><input id="research-query" type="search" placeholder="Search research questions…" value="${esc(state.query)}" aria-label="Search research"><select id="filter-branch" aria-label="Filter family line">${options(branches(),state.branch,"All family lines")}</select><select id="issue-status" aria-label="Research status">${["all","open","conflict","resolved"].map(x=>`<option value="${x}" ${x===state.issueStatus?"selected":""}>${x==="all"?"All questions":evidence(x)}</option>`).join("")}</select><button data-clear>Clear filters</button></div><div id="research-results"></div>`;
 $("#research-query").oninput=e=>{state.query=e.target.value;updateResearch()};$("#issue-status").onchange=e=>{state.issueStatus=e.target.value;updateResearch()};$("#filter-branch").onchange=e=>{state.branch=e.target.value;updateResearch()};updateResearch()
}
function updateResearch(){
 const q=data.issues.filter(i=>(state.issueStatus==="all"||i.status===state.issueStatus)&&(!state.branch||i.people.some(id=>P.get(id).branch===state.branch))&&(!state.query||slug([i.title,i.detail,i.next,...i.people.map(id=>P.get(id).name)].join(" ")).includes(slug(state.query))));
 $("#research-results").innerHTML=`<div class="statline" style="margin-bottom:14px"><span><strong>${data.issues.filter(i=>i.status==="open").length}</strong> open</span><span><strong>${data.issues.filter(i=>i.status==="conflict").length}</strong> conflicts</span><span><strong>${data.issues.filter(i=>i.status==="resolved").length}</strong> resolved</span></div>${q.length?`<div class="research-list">${q.map(i=>`<article class="research-item"><div class="research-heading"><h3>${esc(i.title)}</h3>${chip(i.status)}</div><p>${esc(i.detail)}</p><p class="next"><strong>Next step:</strong> ${esc(i.next)}</p><div class="tags">${i.people.map(id=>`<button data-person="${esc(id)}">${esc(P.get(id).name)}</button>`).join("")}</div><details style="margin-top:10px"><summary style="cursor:pointer;color:var(--muted);font-size:12px">Source notes (${i.sources.length})</summary>${sourcesHtml(i.sources)}</details></article>`).join("")}</div>`:"<div class='empty'>No research questions match.</div>"}`
}
function renderSources(){
 const kinds=[...new Set(data.sources.map(s=>s.kind))].sort();
 main.innerHTML=header("Sources","Original records, historical publications, indexes and compiled trees. Their evidentiary weight is not identical.")+(data.sourceModified?`<div class="summary">Source document revision included: ${esc(new Date(data.sourceModified).toLocaleString())}</div>`:"")+
 `<div class="filter-row"><input type="search" id="source-query" placeholder="Search source titles and descriptions…" value="${esc(state.query)}" aria-label="Search sources"><select id="source-kind" aria-label="Source type">${options(kinds,state.sourceKind,"All source types")}</select><button data-clear>Clear filters</button></div><div id="source-results"></div>`;
 $("#source-query").oninput=e=>{state.query=e.target.value;updateSources()};$("#source-kind").onchange=e=>{state.sourceKind=e.target.value;updateSources()};updateSources()
}
function updateSources(){
 const list=data.sources.filter(s=>(!state.sourceKind||s.kind===state.sourceKind)&&(!state.query||slug([s.title,s.kind,s.detail].join(" ")).includes(slug(state.query))));
 $("#source-results").innerHTML=`<p class="summary">${list.length} sources</p>${list.length?`<div class="sources-list">${list.map(s=>{const people=data.people.filter(p=>!p.private&&p.sources.includes(s.id));return `<article class="source-item"><div class="source-meta"><span class="source-type">${esc(s.kind)}</span><span class="source-type">${people.length} people</span></div><h3>${safeUrl(s.url)?`<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.title)} ↗</a>`:esc(s.title)}</h3><p>${esc(s.detail||"")}</p>${people.length?`<details style="margin-top:10px"><summary style="cursor:pointer;color:var(--muted);font-size:12px">People connected to this source</summary><div class="tags">${people.map(p=>`<button data-person="${esc(p.id)}">${esc(p.name)}</button>`).join("")}</div></details>`:""}</article>`}).join("")}</div>`:"<div class='empty'>No sources match.</div>"}`
}
function notice(message){const n=$("#notice");n.textContent=message;n.hidden=false;clearTimeout(notice.timeout);notice.timeout=setTimeout(()=>n.hidden=true,4500)}
document.addEventListener("click",e=>{
 const target=e.target.closest("button,[data-person]");if(!target){if(!e.target.closest(".top-search"))$("#suggestions").hidden=true;return}
 const d=target.dataset;
 if(d.view){switchView(d.view);return}
 if(d.root){focus(d.root);return}
 if("close" in d){closeInspector();return}
 if(d.focus){focus(d.focus,d.direction);return}
 if(d.dir){state.direction=d.dir;renderTree();return}
 if("fit" in d){const v=$("#tree-viewport"),s=$(".tree-scale");state.zoom=Math.max(.35,Math.min(1,(v.clientWidth-40)/(s.getBoundingClientRect().width/state.zoom)));applyZoom();centerTree();return}
 if(d.zoom!==undefined){state.zoom=d.zoom==="0"?1:Math.max(.35,Math.min(1.6,Math.round((state.zoom+Number(d.zoom)*.1)*10)/10));applyZoom();return}
 if(d.timeScroll){const s=$("#timeline-scroll");if(s)s.scrollBy({left:+d.timeScroll*s.clientWidth*.8,behavior:"smooth"});return}
 if(d.event){showEvent(d.event);return}
 if(d.person){showPerson(d.person);$("#suggestions").hidden=true;return}
 if("clear" in d){state.query=state.branch=state.evidence=state.from=state.to=state.sourceKind="";state.issueStatus="all";state.scope="smart";render();return}
 if("searchAll" in d||"searchContext" in d){state.view="people";state.query=$("#global-search").value;state.scope="searchContext" in d?"all":"smart";state.sort="relevance";state.branch=state.evidence=state.from=state.to="";$("#suggestions").hidden=true;closeInspector();render();return}
});
$("#global-search").addEventListener("input",e=>{
 const q=e.target.value.trim(),box=$("#suggestions");if(!q||!data){box.hidden=true;return}
 const all=limitSearch(data.people,q,"all");const list=limitSearch(data.people,q,"smart").sort((a,b)=>searchScore(b,q)-searchScore(a,q)||a.name.localeCompare(b.name));
 box.innerHTML=list.slice(0,8).map(p=>`<button class="suggestion" data-person="${esc(p.id)}"><b>${esc(p.name)}</b><span>${esc(p.branch)} · ${esc(p.place||lifesp(p))}</span></button>`).join("")+`<button class="suggestion" data-search-all><b>View all ${list.length} matches →</b></button>`+(all.length>list.length?`<button class="suggestion context-search" data-search-context><span>Search notes and sources too · ${all.length} matches</span></button>`:"");box.hidden=false
});
$("#global-search").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();state.view="people";state.query=e.target.value;state.scope="smart";state.sort="relevance";state.branch=state.evidence=state.from=state.to="";$("#suggestions").hidden=true;closeInspector();render()}if(e.key==="Escape")$("#suggestions").hidden=true});
document.addEventListener("keydown",e=>{if(e.key==="/"&&!["INPUT","TEXTAREA","SELECT"].includes(document.activeElement.tagName)){e.preventDefault();$("#global-search").focus()}if(e.key==="Escape"){if(!$("#suggestions").hidden)$("#suggestions").hidden=true;else closeInspector()}});
$("#import-button").onclick=()=>$("#import-file").click();
$("#import-file").onchange=async e=>{const f=e.target.files[0];if(!f)return;try{const d=JSON.parse(await f.text());validate(d);init(d,true);notice("Local data opened. Nothing was uploaded.")}catch(err){notice("Cannot open data: "+err.message)}finally{e.target.value=""}};
$("#reset-data").onclick=()=>{init(publicData,false);notice("Public atlas restored.")};
fetch("tree.json",{cache:"no-cache"}).then(r=>{if(!r.ok)throw Error("Data request failed");return r.json()}).then(d=>{publicData=d;init(d)}).catch(err=>main.innerHTML=`<div class="empty"><h2>Could not open the atlas</h2><p>${esc(err.message)}</p><p>Try refreshing, or open a compatible data file.</p></div>`);
