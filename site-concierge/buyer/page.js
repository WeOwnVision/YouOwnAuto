import { investigate,matchesNeeds } from "./flow.js";
import { defaultModel,models } from "./policy.js";
import { localConfig,services } from "./adapters.js";
import { setupPhotos, sellerPhoto } from "./photo-controls.js";
import { checkBuyerPhoto } from "./vision.js";
import { createProviderWidget } from "./provider-widget.js";
import { isLocalProvider, normalizeBaseUrl, providers } from "./providers.js";
import { supported } from "../lib/vin-evidence.js";
import { fuel } from "./fuel.js";
import { auditPeerAvailable, auditNotConfigured } from "./networks.js";
import { ORIGINS } from "../lib/origins.config.js";
import { activity, previews, sellerReply, personalDecision } from "./presentation.js";
import { mountBuyer } from "./picker.js";
import { finishGuideSignIn,setupGuide } from "./guide.js";
import { loadTabByokSetup } from "../runtime/byok.js";
import { OpenRouterConnect } from "../runtime/openrouter-connect.js";

const root=mountBuyer(document.getElementById("buyer-dock"));
const $=id=>root.getElementById(id);
const panel=$("panel");
let guide;
let appliedPreferences;
function criteria() {
  const amount=$("sellerBudget").valueAsNumber;
  return {budget:Number.isFinite(amount)?amount+0.01:Number.MAX_SAFE_INTEGER,requireAwd:$("sellerDrive").value==="awd"};
}
$("demoCriteria").onclick=()=>{
  $("sellerBudget").value="21999.99";
  $("sellerDrive").value="awd";
  updateOptions();
};
$("composer").onsubmit=e=>e.preventDefault();
const openPanel=()=>{
  if (panel.matches(":popover-open")) return;
  const prefs=guide?.preferences();
  if (appliedPreferences!==prefs) {
    $("sellerBudget").value=prefs?.maxUsd ?? "";
    $("sellerDrive").value=prefs?.requireAwd?"awd":"any";
    appliedPreferences=prefs;
  }
  guide?.close();
  $("guide").hidden=true;
  $("bar").hidden=false;
  panel.showPopover();
};
$("bar").onclick=()=>{
  if (panel.matches(":popover-open")) panel.hidePopover();
  $("guide").hidden=false;
  $("bar").hidden=true;
  guide?.open();
};
document.getElementById("open-buyer")?.addEventListener("click",openPanel);
panel.addEventListener("toggle",()=>{
  const open=panel.matches(":popover-open");
  if (!open) {
    $("bar").hidden=true;
    $("guide").hidden=false;
  }
  if (open && !$("permission").hidden) $("skip").focus({preventScroll:true});
});
function node(tag,text="") {
  const n=document.createElement(tag);
  n.textContent=text;
  return n;
}
const price=n=>Number.isFinite(n)?"$"+Math.round(n).toLocaleString("en-US"):"—";
const name=c=>[c.year,c.make,c.model,c.trim].filter(Boolean).join(" ");
const drive=a=>a?.drive?.split("/")[0] || "—";
let checkedMode;
const source=()=>checkedMode==="live"?"NHTSA vPIC":"Sample data";
let result,filter,calls,cost;
// Restore the model page's original query before its module reads the URL.
const [signIn,config]=await Promise.all([finishGuideSignIn(),localConfig()]);
guide=setupGuide($,config,openPanel,signIn);
if (location.hash==="#buyer-check" || location.hash==="#car-guide") {
  guide.open();
  history.replaceState(history.state,"",location.pathname+location.search);
}
for (const [id,label] of Object.entries(models)) $("model").add(new Option(label,id));
$("model").add(new Option("Your own API","custom"));
if (config?.models) $("model").value=defaultModel;

function sellerError(message="") {
  $("sellerProviderError").textContent=message;
  $("sellerProviderError").hidden=!message;
}
let syncingProvider=false;
const sellerProvider=createProviderWidget({
  select:$("sellerProviderSelect"),
  base:$("sellerBaseUrl"),
  key:$("key"),
  model:$("sellerCustomModel"),
  list:$("sellerModelSuggestions"),
  storageKey:"carproof.seller.v1.provider",
  error:sellerError,
  onUpdate:()=>{
    if (syncingProvider) return;
    if (sellerProvider.providerId()!=="openrouter" && $("model").value!=="custom") {
      $("model").value="custom";
    }
    updateOptions();
  },
  autoDefaultModel:true,
});

try {
  const hasStoredSeller=!!sessionStorage.getItem("carproof.seller.v1.provider");
  const tabSetup=loadTabByokSetup();
  if (!hasStoredSeller) {
    if (tabSetup?.router && tabSetup?.key) {
      const baseUrl=normalizeBaseUrl(tabSetup.router);
      syncingProvider=true;
      sellerProvider.loadSetup({baseUrl,model:tabSetup.model,key:tabSetup.key});
      syncingProvider=false;
      if (baseUrl!==OpenRouterConnect.ROUTER && !config?.models) $("model").value="custom";
    } else {
      syncingProvider=true;
      $("sellerProviderSelect").value="openrouter";
      $("sellerProviderSelect").onchange();
      syncingProvider=false;
    }
  } else if (sellerProvider.providerId()!=="openrouter" && !config?.models) {
    $("model").value="custom";
  }
} catch {}

const activeModelChoice=()=>$("model").value;
const activeVisionLabel=()=>activeModelChoice()==="custom" && sellerProvider.supportsVision()
  ?(sellerProvider.currentModel() || providers[sellerProvider.providerId()]?.label || "Your vision model")
  :"Qwen 3.8 Flash";

$("model").onchange=()=>{
  if ($("model").value!=="custom" && sellerProvider.providerId()!=="openrouter") {
    syncingProvider=true;
    $("sellerProviderSelect").value="openrouter";
    $("sellerProviderSelect").onchange();
    syncingProvider=false;
  }
  updateOptions();
};

function headline(tag,title,body,ok=false) {
  $("tag").textContent=tag;
  $("tag").className=ok?"status ok":"status";
  $("decision").replaceChildren(node("h3",title),node("p",body));
}
const photos=setupPhotos($,price,updateOptions,{
  readerLabel:activeVisionLabel,
  personalModel:()=>activeModelChoice()==="custom" && sellerProvider.supportsVision()?"custom":defaultModel,
});
panel.addEventListener("toggle",()=>{
  if (panel.matches(":popover-open") && !$("options").disabled) {
    photos.syncLocation();
    updateOptions();
  }
});
const photoRequest=branch=>({a:"vin_photo",b:"badge_photo",custom:"vin_photo"})[branch];
function updateOptions() {
  const mine=photos.personal();
  $("sellerBudget").disabled=$("sellerDrive").disabled=mine;
  const model=photos.model();
  const customMode=model==="custom";
  const branch=$("buyer").elements.branch.value;
  const vision=mine?photos.images.length>0:(model===defaultModel || (customMode && sellerProvider.supportsVision())) && photoRequest(branch);
  photos.render();
  const peerAvailable=auditPeerAvailable(location.href);
  const mode=$("mode");
  mode.querySelector('option[value="live"]').disabled=!peerAvailable;
  if (!peerAvailable && mode.value==="live") mode.value="demo";
  const live=mode.value==="live";
  const custom=!mine && (live || branch==="custom");
  $("liveHint").hidden=!live;
  $("preview").textContent=previews[branch];
  $("custom").hidden=!custom;
  $("url").disabled=$("dealerId").disabled=!custom;
  $("url").required=custom;
  const needsDecisionKey=!mine && model!=="local" && (customMode || !config?.models);
  const needsPhotoKey=vision && (customMode || !config?.vision);
  $("auth").hidden=!needsDecisionKey && !needsPhotoKey;
  $("sellerProvider").hidden=!customMode;
  $("key").required=!$("auth").hidden && !isLocalProvider(sellerProvider.currentBase());
  const providerName=customMode?(providers[sellerProvider.providerId()]?.label || "Your provider"):"OpenRouter";
  const sharing=vision?providerName+" receives "+(mine && photos.images.length===2?"both photos":"the photo")+", including any visible VIN, for "+(customMode?activeVisionLabel():"Qwen")+" analysis. Charges may apply."
    : model!=="local"?providerName+" gets a VIN-free summary. Charges may apply.":"";
  const sourceInfo=custom?"Query this dealer for listings and evidence. ":"Simulated dealer and records. ";
  const lookup=live?"Share up to 10 listing VINs with "+ORIGINS.auditNodeOrigin+" and NHTSA. ":custom?"Sample records. ":"";
  $("scope").textContent=mine?(sharing?sharing+" ":"")+"No seller contact. VIN lookup requires your approval."
    :sourceInfo+lookup+"New VINs need approval. "+(!vision && photoRequest(branch) && !custom?"Sample transcript only. ":"")+sharing;
  if (!peerAvailable) $("scope").textContent+=" "+auditNotConfigured;
}

function showImage(image) {
  $("scanArt").hidden=false;
  $("scanArt").src=image;
  $("scanArt").className="photo";
}
function photoResult(doc) {
  const item=node("div"),image=node("img"),caption=node("div");
  item.className="photo-reading";
  image.src=$("scanArt").src;
  image.alt="Photo sent for analysis";
  const source=photos.personal()?(photos.example?"Sample photo":"Your photo"):"Seller photo";
  const observed=doc.type==="vin_photo"?doc.transcription:doc.type==="badge"?doc.label+" badge":"Unreadable photo";
  const comment=doc.transcription && doc.comment?.includes(doc.transcription)
    ? doc.comment.replaceAll(doc.transcription,"…"+doc.transcription.slice(-4)) : doc.comment;
  caption.append(node("small",activeVisionLabel()+" · "+source),node("strong",observed),node("p",comment || ""));
  item.append(image,caption);
  $("photoResult").append(item);
  $("photoResult").hidden=false;
}
function failure(message) {
  return /^(USER|FREE)_.*LIMIT/.test(message)?"Model limit reached. Try again later.":message;
}

function displayResults(show) {
  $("buyer").hidden=show;
  $("outcome").hidden=!show;
  $("edit").hidden=!show || $("options").disabled;
  $("content").scrollTop=0;
}

function setActivity(title) {
  $("activity").hidden=!title;
  $("verdict").hidden=!!title;
  if (title) {
    $("phase").textContent=title+"…";
    $("hint").textContent=title+"…";
  }
}

function matches(matched,total) {
  $("count").textContent=total ? matched+" / "+total+" listing VINs matched" :
    [criteria().requireAwd?"AWD required":"Any drivetrain",photos.selected().bodyStyle,
      $("sellerBudget").value?"Up to "+price($("sellerBudget").valueAsNumber):"No price limit"].join(" · ");
  if (total) {
    $("progress").max=total;
    $("progress").value=matched;
  } else {
    $("progress").removeAttribute("value");
  }
}

function startCheck() {
  result=null;
  filter="All";
  cost=calls=0;
  $("options").disabled=true;
  displayResults(true);
  $("usage").textContent="";
  $("results").hidden=true;
  $("comparison").open=false;
  $("facts").hidden=true;
  $("photoResult").hidden=true;
  const engine=$("sampleCard").hidden?undefined:photos.engine();
  $("engineNote").hidden=!engine;
  if (engine) {
    const link=node("a","EPA test data");
    if (engine.source) link.href=engine.source;
    else link.hidden=true;
    link.target="_blank";link.rel="noreferrer";
    const {year,make,model}=photos.selected().claimed;
    $("engineNote").replaceChildren(`${year} ${make} ${model} engine preference · ${engine.label}. Confirm it with the seller. `,link);
  }
  $("photoResult").replaceChildren();
  $("outcomeTitle").textContent=photos.personal()?"Your evidence":"Trip decision";
  $("scanArt").hidden=$("sampleCard").hidden || $("vehicleArt").hidden;
  if (!$("scanArt").hidden) $("scanArt").src=$("vehicleArt").src;
  $("scanArt").className=$("sampleCard").hidden?"":$("vehicleArt").className;
  matches(0,0);
  if (photos.personal()) {
    $("count").textContent=photos.images.length?activeVisionLabel():"Waiting for approval";
    setActivity(photos.images.length?"Reading your evidence":"Reviewing your VIN");
  } else setActivity("Finding eligible vehicles");
  $("activity").focus({preventScroll:true});
}

function show(e) {
  const title=activity(e);
  if (title) setActivity(title);
  switch (e.kind) {
    case "reading":
      if (photos.personal()) {
        showImage(photos.images[e.index]);
        if (photos.images.length>1) $("count").textContent=activeVisionLabel()+" · Photo "+(e.index+1)+" of "+photos.images.length;
      }
      break;
    case "photo":
    case "decision": {
      if (e.kind==="photo") photoResult(e.doc);
      const {usage}=e.doc || e.decision;
      if (usage) {
        calls++;
        cost=cost==null || usage.cost==null ? null : cost+usage.cost;
        $("usage").textContent=calls+(calls===1?" model call":" model calls")+(cost==null?"":" · $"+cost.toFixed(5));
      }
      break;
    }
    case "inventory": matches(0,e.total);break;
    case "batch":
      if (e.phase==="listings") matches(e.matched,e.total);
      break;
    case "coverage":
      if (e.focus) $("outcomeTitle").textContent=name(e.focus.car.claimed);
      $("claim").textContent=e.focus?.car.claimed.drivetrain || "—";
      $("listing").textContent=e.focus?price(e.focus.car.askingPrice):"No vehicle";
      $("drive").textContent=drive(e.focus?.audit);
      $("drive").className=e.focus?.audit.comparison==="conflict"?"bad":"";
      $("source").textContent=e.focus?.car.vin || "No match";
      $("facts").hidden=!e.focus;
      break;
  }
}

function evidence({label,value,detail}) {
  $("evidence").textContent=label;
  $("newDrive").textContent=value;
  $("correction").textContent=detail;
}

function approveNew(vin,original,match) {
  return new Promise(resolve=>{
    setActivity(null);
    evidence({label:"VIN photo",value:"New VIN",detail:vin});
    const differs=original && vin!==original;
    const detail=differs?"Entered VIN · "+original+" · Photo VIN · "+vin:
      match==="typed"?"Use the VIN you entered to check whether the record supports AWD.":
      match==="same"?"The photo matches the VIN you entered.":"Confirm the number in the photo before checking its record.";
    headline("Permission required",differs?"The VINs don’t match":"Review the VIN",detail);
    $("permission-title").textContent=differs?"Check the new VIN?":"Check this VIN?";
    $("question").textContent=checkedMode==="live"?"Send "+vin+" to "+ORIGINS.auditNodeOrigin+" and NHTSA?":"Look up "+vin+" in the sample records?";
    $("hint").textContent="VIN · Permission required";
    $("permission").hidden=false;
    $("content").scrollTop=0;
    if (panel.matches(":popover-open")) $("skip").focus({preventScroll:true});
    function answer(granted) {
      $("permission").hidden=true;
      if (granted && photos.personal()) setActivity("Checking the VIN record");
      $("skip").onclick=$("approve").onclick=null;
      resolve(granted);
    }
    $("skip").onclick=()=>answer(false);
    $("approve").onclick=()=>answer(true);
  });
}
function status(row) {
  const a=row.audit;
  if (row.excluded) return ["Excluded",({price:"Outside budget",drive:"No AWD claim",body:"Different vehicle type",duplicate:"Duplicate VIN",vin:"Invalid VIN"})[row.excluded]];
  if (a.status!=="matched") return ["Pending",({unsent:"Not sent",missing:"No matching response",error:"Invalid record"})[a.status]];
  if (!a.identity) return ["Pending","Vehicle mismatch"];
  if (!result.requireAwd && matchesNeeds(a,row.car.claimed.drivetrain,false))
    return [result.chosen?.car.vin===a.vin?"Shortlist":"Candidate",a.drive || "Drivetrain unknown"];
  if (supported(a)) return [result.chosen?.car.vin===a.vin?"Shortlist":"Candidate","Explicit AWD"];
  if (a.comparison==="conflict") return [result.focus?.car.vin===a.vin && !supported(result.corrected?.audit)?"Pending":"Excluded","AWD conflict"];
  return ["Pending",a.drive?"AWD unclear":"Drive not checked"];
}
function renderTable() {
  if (!result?.rows) return;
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
    const preference=c.id===result.focus?.car.id?result.enginePreference:null;
    if (preference) id.append(node("small","Selected · "+preference.label));
    const f=preference?null:fuel(c.claimed,$("miles").valueAsNumber,$("gas").valueAsNumber);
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
  evidence(sellerReply(result));
  const model=result.focus?.car.claimed.model;
  if (result.error) headline("Interrupted","Could not finish the check",failure(result.error));
  else if (!result.requireAwd && ["shortlist","alternative"].includes(result.status))
    headline(source(),"Possible match",choice+". Vehicle identity matched. Check the price, equipment and condition with the seller.",true);
  else if (result.status==="shortlist") headline(source(),model+" shortlisted",choice+". AWD is supported. Confirm the listing details before travelling.",true);
  else if (result.status==="alternative") headline(source(),model?"Skip the "+model+" trip":"Consider another vehicle",choice+" has an explicit AWD record.",true);
  else if (result.status==="stopped") headline(source(),"Investigation stopped","The buyer agent stopped without a recommendation.");
  else headline(source(),"Hold off on the trip",pick?choice+" is worth investigating. It still needs explicit AWD evidence.":"No vehicle has been shortlisted. More evidence is needed.");
  $("results").hidden=false;
  $("summary").textContent=summary?summary.matched+"/"+summary.results.length+" listing VINs matched"+
    (summary.complete?"":" · Incomplete search"):"No checks completed.";
  $("comparison").hidden=!summary;
  renderTable();
}
function personalVerdict() {
  $("comparison").hidden=true;
  $("results").hidden=false;
  const {title,detail,ok}=personalDecision(result);
  $("summary").textContent=result.vin?"VIN · "+result.vin:"Photo analysis";
  headline(result.approved?source():result.documents.length?"Photos only":"VIN only",title,detail,ok);
}

$("buyer").onsubmit=async e=>{
  e.preventDefault();
  if ($("options").disabled || !photos.validate()) return;
  const branch=$("buyer").elements.branch.value, retryMissing=$("retry").checked;
  const mine=photos.personal();
  checkedMode=$("mode").value;
  const custom=!mine && (branch==="custom" || checkedMode==="live");
  const vehicle=custom && branch!=="custom"?photos.selected():undefined;
  const enginePreference=$("sampleCard").hidden?undefined:photos.engine();
  const selectedModel=photos.model();
  let customProvider,authKey=$("key").value.trim();
  if (selectedModel==="custom") {
    try {
      ({custom:customProvider,key:authKey}=sellerProvider.read());
    } catch (err) {
      sellerError(err.message);
      return;
    }
  }
  const api=services({branch,config,model:selectedModel,key:authKey,custom:customProvider,mode:checkedMode,
    url:custom?$("url").value.trim():"",targetId:custom?$("dealerId").value.trim():photos.selected().id,
    vehicle,
    photoKind:mine?undefined:photoRequest(branch),
    resolvePhoto:async (doc,car)=>{
      const image=await sellerPhoto(doc,car,custom);
      showImage(image);
      return image;
    }});
  startCheck();
  try {
    if (mine) {
      result=await checkBuyerPhoto({images:photos.images,listingVin:$("compareVin").value.trim(),
        read:api.read,send:api.send,mode:checkedMode,consent:true,approve:approveNew,emit:show});
      if (photos.example) result.sample=true;
      if (enginePreference) result.enginePreference=enginePreference;
      personalVerdict();
    } else {
      result=await investigate({...api,...criteria(),enginePreference,consent:{gallery:true,listingVins:true,model:true,photo:!!api.inspectPhoto},
        approveNew,emit:show,retryMissing,maxBatches:retryMissing?4:3});
      conclude();
    }
  } catch (e) {
    $("facts").hidden=true;
    headline("Interrupted","Could not finish the check",failure(e.message));
  } finally {
    $("options").disabled=false;
    $("edit").hidden=false;
    setActivity(null);
    if (panel.matches(":popover-open")) $("decision").focus({preventScroll:true});
    $("hint").textContent=$("decision").querySelector("h3").textContent;
    $("content").scrollTop=0;
  }
};
$("download").onclick=()=>{
  const a=node("a");
  a.href=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:"application/json"}));
  a.download="yourownauto-"+result.mode+"-"+Date.now()+".json";
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),5000);
};
$("edit").onclick=()=>{
  $("back").hidden=false;
  $("hint").textContent="Vehicle checks";
  displayResults(false);
};
$("back").onclick=()=>{
  $("hint").textContent=$("decision").querySelector("h3").textContent;
  displayResults(true);
};
$("buyer").onchange=updateOptions;
for (const id of ["miles","gas"]) $(id).oninput=renderTable;
$("options").disabled=false;
updateOptions();
