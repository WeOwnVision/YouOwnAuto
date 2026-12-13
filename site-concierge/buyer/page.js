import { investigate } from "./flow.js";
import { defaultModel,models,prompt } from "./policy.js";
import { localConfig,services } from "./adapters.js";
import { supported } from "../lib/vin-evidence.js";
import { fuel } from "./fuel.js";
import { ORIGINS } from "../lib/origins.config.js";

const $=id=>document.getElementById(id);
function node(tag,text="") {
  const n=document.createElement(tag);
  n.textContent=text;
  return n;
}
const price=n=>Number.isFinite(n)?"$"+Math.round(n).toLocaleString("en-US"):"—";
const name=c=>[c.year,c.make,c.model,c.trim].filter(Boolean).join(" ");
const drive=a=>a?.drive?.split("/")[0] || "—";
const stages={intent:"Buyer priorities",listing:"Evidence choice",seller:"Seller response",refused:"Next step",correction:"New record",alternative:"Alternative"};
const source=()=>$("mode").value==="live"?"NHTSA vPIC":"Sample data";
let result,filter,calls,cost;
const config=await localConfig();
$("brief").textContent="“"+prompt+"”";
for (const [id,label] of Object.entries(models)) $("model").add(new Option(label,id));
if (config?.models) $("model").value=defaultModel;

function headline(tag,title,body,ok=false) {
  $("tag").textContent=tag;
  $("tag").className=ok?"status ok":"status";
  $("decision").replaceChildren(node("h3",title),node("p",body));
}
function line(label,text) {
  const li=node("li");
  li.append(node("b",label+" · "),document.createTextNode(text));
  $("events").append(li);
}
function reset() {
  result=null;
  filter="All";
  cost=calls=0;
  const model=$("model").value!=="local";
  const custom=$("scenario").value==="custom";
  $("kind").textContent=custom?"Dealer search":"Sample listing";
  $("title").textContent=custom?"Nissan Rogue":"2019 Nissan Rogue SV";
  $("sample").hidden=custom;
  $("custom").hidden=!custom;
  $("url").required=custom;
  $("auth").hidden=!model || !!config?.models;
  $("key").required=!$("auth").hidden;
  if ($("auth").hidden) $("key").value="";
  $("scope").textContent="Allow the dealer’s listing and document queries. "+
    ($("mode").value==="live"?"Share up to 10 listing VINs with "+ORIGINS.auditNodeOrigin+" and NHTSA. ":"Use simulated VIN records for this demonstration only. ")+
    "A different VIN needs separate approval."+(model?" OpenRouter receives a VIN-free summary. Model charges may apply.":"");
  $("usage").textContent="";
  $("results").hidden=true;
  $("events").replaceChildren();
  $("drive").className="";
  $("drive").textContent=$("newDrive").textContent="—";
  $("source").textContent="Not checked";
  $("correction").textContent="No document yet";
  $("claim").textContent="AWD";
  $("listing").textContent=custom?"Buyer requirement":"Sample listing";
  headline("Awaiting consent","Is the trip worth it?","Check the vehicle’s drivetrain before making the three-hour drive.");
  line("First step","Check which records the dealer can provide.");
  line("If the VIN conflicts","Request evidence before considering another SUV.");
}
function show(e) {
  switch (e.kind) {
    case "peer":
      line("Dealer",e.peer.brand+" · "+(e.peer.base.startsWith("https://example.invalid/")?"Built-in sample":e.peer.base)+
        (e.canAsk?" · Inventory and evidence available.":" · Inventory only. Documents unavailable."));
      break;
    case "thinking": headline("In progress",stages[e.stage],"Choosing the next action…");break;
    case "decision": {
      const {usage,reason,required,flexible}=e.decision;
      if (usage) {
        calls++;
        cost=cost==null || usage.cost==null ? null : cost+usage.cost;
        $("usage").textContent=calls+" model calls"+(cost==null?"":" · $"+cost.toFixed(5));
      }
      line(stages[e.stage],reason);
      if (e.stage==="intent" && required?.length) line("Required",required.join(", ")+(flexible?.length?" · Flexible: "+flexible.join(", "):""));
      break;
    }
    case "inventory":
      headline("Checking",e.total+" eligible SUVs",e.excluded+" excluded. Checking up to five VINs per batch.");
      if (e.open) line("Incomplete search","Some listings may be missing or have an invalid VIN.");
      break;
    case "batch": line((e.retry?"Retry ":"Batch ")+e.number,e.size+" sent · "+e.matched+"/"+e.total+" VINs matched.");break;
    case "coverage":
      $("claim").textContent=e.focus?.car.claimed.drivetrain || "—";
      $("listing").textContent=e.focus?price(e.focus.car.askingPrice):"No unique Rogue";
      $("drive").textContent=drive(e.focus?.audit);
      $("drive").className=e.focus?.audit.comparison==="conflict"?"bad":"";
      $("source").textContent=e.focus?.car.vin || "No match";
      line(source(),e.summary.matched+"/"+e.rows.length+" matched · "+e.summary.unchecked.length+" missing drive fields."+
        (e.summary.complete?"":" Coverage incomplete. See individual records."));
      break;
    case "request": line("Evidence request",e.requested==="vin_photo"?"Can you share a readable photo of the VIN on the vehicle?":"Can you share a VIN-linked factory build sheet?");break;
    case "document":
      $("correction").textContent=e.doc.type==="vin_photo"?String(e.doc.transcription||"Unreadable"):"No new number";
      line("Dealer reply",e.doc.type==="badge"?"An AWD badge alone cannot prove the drivetrain.":
        e.doc.type==="vin_photo"?"Photo transcription · "+$("correction").textContent+(e.changed?" differs from the listing.":" does not provide a unique new VIN."):
        e.doc.type==="build_sheet"?"A build sheet needs independent review.":"The dealer could not provide that document.");
      break;
    case "permission":line("Consent",e.approved?"New VIN check approved.":"New VIN withheld.");break;
    case "correction":
      $("newDrive").textContent=drive(e.corrected.audit);
      line(source(),supported(e.corrected.audit)?"The new VIN matches the vehicle and confirms AWD.":
        "The new VIN record ("+drive(e.corrected.audit)+") does not establish AWD for this listing.");
      break;
    case "alternatives":line("Alternatives",e.confirmed+" of "+e.total+" candidates have explicit AWD evidence.");break;
  }
}
function approveNew(vin,previous) {
  return new Promise(resolve=>{
    const dialog=$("permission");
    $("question").textContent="The dealer supplied "+vin+" instead of "+previous+". Check the new number using "+source()+"?";
    dialog.returnValue="no";
    dialog.onclose=()=>resolve(dialog.returnValue==="yes");
    dialog.showModal();
  });
}
function status(row) {
  const a=row.audit;
  if (row.excluded) return ["Excluded",({price:"Outside budget",drive:"No AWD claim",body:"Not an SUV",duplicate:"Duplicate VIN",vin:"Invalid VIN"})[row.excluded]];
  if (a.status!=="matched") return ["Pending",({unsent:"Not sent",missing:"No matching response",error:"Invalid record"})[a.status]];
  if (!a.identity) return ["Pending","Vehicle mismatch"];
  if (supported(a)) return [result.chosen?.car.vin===a.vin?"Shortlist":"Candidate","Explicit AWD"];
  if (a.comparison==="conflict") return [result.focus?.car.vin===a.vin && !supported(result.corrected?.audit)?"Pending":"Excluded","AWD conflict"];
  return ["Pending",a.drive?"AWD unclear":"Drive not checked"];
}
function renderTable() {
  if (!result) return;
  const rows=[...result.rows,...result.excluded.map(x=>({car:x.item,excluded:x.reason}))];
  if (result.corrected) rows.unshift({...result.corrected,updated:true});
  const groups=["All","Shortlist","Candidate","Pending","Excluded"];
  const items=rows.map(r=>({...r,verdict:status(r)})).sort((a,b)=>groups.indexOf(a.verdict[0])-groups.indexOf(b.verdict[0]));
  $("filters").replaceChildren();
  for (const group of groups) {
    const n=items.filter(x=>group==="All" || x.verdict[0]===group).length;
    const btn=node("button",group+" ("+n+")");
    btn.className="btn-secondary";
    btn.setAttribute("aria-pressed",String(filter===group));
    btn.onclick=()=>{filter=group;renderTable();};
    $("filters").append(btn);
  }
  $("vehicles").replaceChildren();
  for (const {car:c,audit,updated,verdict:[group,detail]} of items) {
    if (filter!=="All" && group!==filter) continue;
    const tr=node("tr"),id=node("td"),vin=node("td",drive(audit)),decision=node("td",group);
    const link=node("a",name(c.claimed)+(updated?" · New VIN":""));
    const {make,model,year}=c.claimed;
    link.href="./model.html?"+new URLSearchParams({make:make.toUpperCase(),model,year});
    link.target="_blank";link.rel="noopener";
    id.append(link,node("small",c.city+" · "+(c.vin||"VIN missing")));
    vin.append(node("small",audit?source():"Claim · "+(c.claimed.drivetrain||"—")));
    decision.append(node("small",detail));
    const f=fuel(c.claimed,$("miles").valueAsNumber,$("gas").valueAsNumber);
    const annual=node("td",f?"":"—");
    if (f) {
      const src=node("a",price(f.annual));
      src.href=f.source;src.target="_blank";src.rel="noreferrer";
      annual.append(src,node("small",f.mpg+" MPG · "+f.variant));
    }
    tr.append(id,node("td",price(c.askingPrice)),vin,annual,decision);
    $("vehicles").append(tr);
  }
  if (!$("vehicles").childElementCount) {
    const tr=node("tr"),cell=node("td","No vehicles in this group.");
    cell.colSpan=5;tr.append(cell);$("vehicles").append(tr);
  }
}
function conclude() {
  const pick=result.chosen?.car;
  const summary=result.reports[0]?.report.summary;
  const choice=pick?name(pick.claimed)+" · "+price(pick.askingPrice):"";
  if (result.error) headline("Interrupted","No model decision",result.error);
  else if (result.status==="shortlist") headline(source(),"Rogue shortlisted",choice+". AWD is supported. Confirm the listing details before travelling.",true);
  else if (result.status==="alternative") headline(source(),"Skip the Rogue trip",choice+" has an explicit AWD record. It is on the shortlist.",true);
  else if (result.status==="stopped") headline(source(),"Investigation stopped","The buyer agent stopped without a recommendation.");
  else headline(source(),"Hold off on the trip",pick?choice+" is worth investigating. It still needs explicit AWD evidence.":"No vehicle has been shortlisted. More evidence is needed.");
  $("results").hidden=false;
  $("summary").textContent=summary?summary.matched+"/"+summary.results.length+" VINs matched · "+summary.results.filter(x=>x.comparison==="conflict").length+
    " conflicts · "+summary.missing.length+" missing, invalid or unsent · "+summary.unchecked.length+" empty drive fields"+(summary.complete?"":" · Incomplete search"):"No checks completed.";
  renderTable();
}
$("buyer").onsubmit=async e=>{
  e.preventDefault();
  if ($("options").disabled) return;
  reset();
  const branch=$("scenario").value, retryMissing=$("retry").checked;
  const api=services({branch,config,model:$("model").value,mode:$("mode").value,key:$("key").value.trim(),
    url:branch==="custom"?$("url").value.trim():""});
  $("key").value="";
  $("options").disabled=true;
  $("start").textContent="Checking…";
  $("events").replaceChildren();
  headline("In progress","Reading dealer capabilities","Checking the approved manifest…");
  if (matchMedia("(max-width:740px)").matches) $("decision").parentElement.scrollIntoView({block:"start"});
  try {
    result=await investigate({...api,consent:{gallery:true,listingVins:true,model:true},approveNew,emit:show,retryMissing,maxBatches:retryMissing?4:3});
    conclude();
  } catch (e) { headline("Interrupted","Could not finish the check",e.message); }
  finally { $("options").disabled=false;$("start").textContent="Allow and check →"; }
};
$("download").onclick=()=>{
  const a=node("a");
  a.href=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:"application/json"}));
  a.download="carproof-"+result.mode+"-"+Date.now()+".json";
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),5000);
};
for (const id of ["scenario","mode","model","url"]) $(id).oninput=reset;
for (const id of ["miles","gas"]) $(id).oninput=renderTable;
$("options").disabled=false;
reset();
