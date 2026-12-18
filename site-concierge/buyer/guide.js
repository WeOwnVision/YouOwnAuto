import { catalogLink, historyText, splitVin } from "./advisor.js";
import { guideTurn, approvedAudit,auditPeerAvailable,auditNotConfigured } from "./networks.js";
import { services } from "./adapters.js";
import { defaultModel,models } from "./policy.js";
import { normalizePhoto,samplePhoto } from "./photos.js";
import { carById, generatedVin, sampleVin } from "./demo.js";
import { vinOf } from "../lib/vin-evidence.js";
import { checkBuyerPhoto } from "./vision.js";
import { chatEvidence } from "./presentation.js";
import { ORIGINS } from "../lib/origins.config.js";

function el(tag,text="",style="") {
  const n=document.createElement(tag);
  n.textContent=text;
  if (style) n.className=style;
  return n;
}

export function setupGuide($,config,openTools) {
  const guide=$("guide"), body=$("chatBody"), input=$("chatInput"), thread=$("thread");
  const scroller=$("transcript"), menu=$("attachBox");
  const storageKey="carproof.guide.v1";
  const picker=$("chatModel");
  const preference=storageKey+".model";
  picker.add(new Option(models[defaultModel],defaultModel));
  for (const [id,label] of Object.entries(models)) {
    if (id!==defaultModel) picker.add(new Option(label,id));
  }
  try {
    const saved=sessionStorage.getItem(preference);
    if (Object.hasOwn(models,saved)) picker.value=saved;
  } catch {}
  picker.onchange=()=>{
    try {sessionStorage.setItem(preference,picker.value);} catch {}
    error();
    stage();
  };
  const files=new Map();
  let turns=[],typedVin="",busy=false,pendingReview=false;

  function scroll() { scroller.scrollTop=scroller.scrollHeight; }
  function error(message="") {
    $("guideError").textContent=message;
    $("guideError").hidden=!message;
  }
  function attachments(visible) {
    menu.hidden=!visible;
    $("attach").setAttribute("aria-expanded",String(visible));
    if (!visible) $("numberBox").hidden=true;
    scroll();
  }
  function open() {
    if (guide.hidden) return;
    if (body.hidden) {
      body.hidden=false;
      guide.classList.add("expanded");
      input.placeholder="Message YourOwnAuto…";
      scroll();
    }
  }
  function close() {
    attachments(false);
    body.hidden=true;
    guide.classList.remove("expanded");
    input.placeholder=pendingReview?"Review the VIN to continue…":busy?"Working on your message…":
      files.size || typedVin?"Continue with attachments…":turns.length?"Continue your conversation…":"Ask YourOwnAuto to find a car…";
    input.blur();
  }
  function resize() {
    input.style.height="auto";
    input.style.height=Math.min(input.scrollHeight,92)+"px";
  }
  function updateButtons() {
    for (const id of ["tools","resetChat","sendChat","attach","chatModel"]) $(id).disabled=busy;
    input.readOnly=busy;
    $("resetChat").hidden=!turns.length && !thread.childElementCount;
    $("welcome").hidden=!!thread.childElementCount;
    if (body.hidden) close();
  }
  function working(text="") {
    $("working").hidden=!text;
    $("workingText").textContent=text;
    scroll();
  }
  function stage() {
    const strip=$("staged");
    strip.replaceChildren();
    function chip(label,src,clear) {
      const b=el("button");
      b.type="button";
      b.setAttribute("aria-label","Remove "+label);
      if (src) {
        const img=el("img");
        img.src=src;img.alt="";
        b.append(img);
      }
      b.append(el("span",label),el("b","×"));
      b.onclick=()=>{clear();error();stage();};
      strip.append(b);
    }
    if (typedVin) chip("VIN · "+typedVin.slice(-4),null,()=>{typedVin="";});
    for (const [id,file] of files) chip(file.label,file.image,()=>files.delete(id));
    strip.hidden=!strip.childElementCount;
    $("privacy").textContent=files.size
      ?"Qwen reads photos, including visible VINs. "+models[picker.value]+" gets the check summary via OpenRouter. Lookups need approval."
      :"OpenRouter shares recent chat with "+models[picker.value]+". VIN lookups require approval.";
    scroll();
  }
  $("guideAuth").hidden=!!config?.chat;
  // The OpenRouter key survives page changes and reloads in this tab only. It lives in
  // sessionStorage, which the browser drops when the tab closes. It is never sent anywhere
  // except OpenRouter and is excluded from chat history, receipts and exports.
  const keyItem=storageKey+".key";
  try { $("guideKey").value=sessionStorage.getItem(keyItem)||""; } catch {}
  $("guideKey").addEventListener("input",()=>{
    const value=$("guideKey").value.trim();
    try { value?sessionStorage.setItem(keyItem,value):sessionStorage.removeItem(keyItem); } catch {}
  });
  input.onfocus=open;
  input.onclick=open;
  input.oninput=()=>{open();resize();error();};
  input.onkeydown=e=>{
    if (e.key==="Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!busy) $("composer").requestSubmit();
    }
  };
  $("hideChat").onclick=close;
  document.addEventListener("pointerdown",e=>{
    if (!guide.hidden && !body.hidden && !e.composedPath().includes(guide)) close();
  });
  guide.onkeydown=e=>{
    if (e.key==="Escape") {
      if (!menu.hidden) {attachments(false);input.focus();}
      else close();
    }
  };
  $("starters").onclick=e=>{
    if (e.target.tagName!=="BUTTON") return;
    if (e.target.id==="sampleVinCheck") {
      if (busy || files.size || typedVin || input.value.trim()) return;
      typedVin=sampleVin(carById.get("C101"));
      stage();
      $("composer").requestSubmit();
      return;
    }
    input.value=e.target.textContent+". ";
    input.focus();resize();
  };
  $("tools").onclick=()=>{attachments(false);openTools();};
  $("attach").onclick=()=>{open();error();attachments(menu.hidden);};
  $("hideAttach").onclick=()=>attachments(false);
  $("typeVin").onclick=()=>{
    $("numberBox").hidden=false;
    $("guideVin").value=typedVin;
    $("guideVin").focus();
  };
  $("guideVin").onkeydown=e=>{if(e.key==="Enter") $("saveVin").click();};
  $("saveVin").onclick=()=>{
    const n=vinOf($("guideVin").value);
    if (!n) return error("Check all 17 VIN characters and the check digit.");
    typedVin=n;
    $("guideVin").value="";
    attachments(false);error();stage();input.focus();
  };
  async function addPhotos(list,sample=false) {
    if (busy) return;
    busy=true;updateButtons();error();attachments(false);
    working("Preparing the preview");
    try {
      const prepared=await Promise.all(list.map(async ([id,file])=>{
        const image=sample?await samplePhoto(id,"C101"):await normalizePhoto(file);
        const label=(sample?"Sample ":"")+(id==="vin"?"VIN photo":"AWD badge");
        return [id,{image,label,sample}];
      }));
      if (sample || [...files.values()].some(f=>f.sample)) files.clear();
      for (const [id,entry] of prepared) files.set(id,entry);
      stage();
    } catch (e) {error(e.message);}
    finally {busy=false;working();updateButtons();}
  }
  for (const [id,kind] of [["Vin","vin"],["Badge","badge"]]) {
    const file=$("guide"+id+"File");
    $("add"+id).onclick=()=>file.click();
    file.onchange=()=>{
      const photo=file.files[0];file.value="";
      if (photo) void addPhotos([[kind,photo]]);
    };
  }
  $("demoPair").onclick=()=>addPhotos([["vin"],["badge"]],true);

  function userBubble(text,photos=[],vin) {
    const bubble=el("div","","bubble user");
    if (photos.length) {
      const row=el("div","","chat-photos");
      for (const file of photos) {
        const img=el("img");img.src=file.image;img.alt=file.label;
        row.append(img);
      }
      bubble.append(row);
    }
    if (vin) bubble.append(el("span","VIN ending "+vin.slice(-4),"masked"));
    if (text) bubble.append(el("p",text));
    thread.append(bubble);
    return bubble;
  }

  // Sample listings under a suggestion. Links go only to this site's listing pages.
  function listingBlock({total=0,results=[],filters={}}) {
    const box=el("div","","sample-listings");
    const head=el("p");
    head.append(el("b",total?total+" sample listing"+(total===1?"":"s"):"No sample listings"),
      total?" · no or minor damage, newest and lowest mileage first":" for these needs");
    box.append(head);
    const list=el("ul");
    for (const r of results) {
      if (!/^\.\/listing\.html\?id=[\w-]+$/.test(String(r.url))) continue;
      const item=el("li");
      const link=el("a",[r.year,"$"+Number(r.price).toLocaleString("en-US"),Number(r.mileage).toLocaleString("en-US")+" mi",r.city].join(" · "));
      link.href=r.url;
      item.append(link,el("span",[r.claimedDrivetrain,Number.isInteger(r.mpg)?r.mpg+" mpg":"",r.damage==="none"?"no damage":"minor damage"].filter(Boolean).join(" · ")));
      list.append(item);
    }
    if (list.children.length) box.append(list);
    const all=el("a",total?"See all on the Listings page →":"Browse the Listings page →");
    all.href="./listings.html?"+new URLSearchParams(Object.entries(filters).filter(([,v])=>typeof v==="string"));
    box.append(all);
    return box;
  }

  function replyBubble(reply,model,trace=[],evidence="") {
    const group=el("div","","bubble answer");
    if (reply.message) group.append(el("small",models[model] || models[defaultModel],"answer-model"),el("p",reply.message));
    for (const car of reply.cars) {
      const card=el("article","","suggestion");
      const info=car.catalogMatch===false?null:catalogLink(car);
      const heading=el("div","","suggestion-head");
      if (info?.logo) {
        const logo=el("img");
        logo.src=info.logo;
        logo.alt="";
        heading.append(logo);
      }
      const name=[car.year,car.make,car.model].filter(Boolean).join(" ");
      heading.append(el("strong",name));
      if (info) {
        const a=el("a","US specs ↗");
        a.href=info.href;
        a.setAttribute("aria-label","US research for "+name);
        heading.append(a);
      }
      const reason=el("p"),drawback=el("p","","compromise");
      reason.append(el("b","Why it fits")," · "+car.fit);
      drawback.append(el("b","Trade-off")," · "+car.tradeoff);
      card.append(heading,reason,drawback);
      if (car.listings) card.append(listingBlock(car.listings));
      else {
        // No catalog match or no listing read: still give a way to look for this car.
        const search=el("a","Search the Listings page for "+name+" →","sample-search");
        search.href="./listings.html?"+new URLSearchParams({make:info?.make || car.make,...(info?{model:info.model}:{q:car.model})});
        card.append(search);
      }
      group.append(card);
    }
    if (reply.cars.length) group.append(el("small",reply.cars.some(c=>c.listings?.results?.length)
      ?"Suggestions only. The listings are synthetic samples, not real cars for sale."
      :"Suggestions only. Check local prices, availability and equipment.","guide-note"));
    if (reply.followUp) group.append(el("p",reply.followUp,"follow-up"));
    if (!reply.cars.length && reply.message && !evidence) {
      const suggest=el("button","Suggest cars and explain why","suggest-now");
      suggest.type="button";
      suggest.onclick=()=>{
        if (busy || files.size || typedVin || input.value.trim()) return;
        input.value="Suggest two cars for my needs and explain why each one fits.";
        $("composer").requestSubmit();
      };
      group.append(suggest);
    }
    if (trace.length) {
      const details=el("details","","guide-trace");
      details.append(el("summary","Agent activity"));
      for (const event of trace) details.append(el("div",[event.id,event.network,event.agent,event.tool].filter(Boolean).join(" · ")));
      group.append(details);
    }
    thread.append(group);
    return group;
  }
  // Keep only redacted text for this browser tab. Never persist files, identifiers,
  // authorization prompts or keys in this chat history (the key has its own item above).
  // The model only gets recent turns plus the summary.
  function remember() {
    turns=turns.slice(-20);
    try { sessionStorage.setItem(storageKey,JSON.stringify(turns)); } catch {}
  }
  try {
    const saved=JSON.parse(sessionStorage.getItem(storageKey)||"[]");
    for (const turn of saved.slice(-20)) {
      userBubble(turn.display);
      if (turn.evidence) thread.append(el("div",turn.evidence,"check-result"));
      if (turn.reply.message || turn.trace?.length) replyBubble(turn.reply,turn.model,turn.trace,turn.evidence);
      turns.push(turn);
    }
  } catch {turns=[];thread.replaceChildren();}
  $("resetChat").onclick=()=>{
    thread.replaceChildren();turns=[];files.clear();typedVin="";
    $("guideVin").value=input.value="";
    attachments(false);error();stage();remember();updateButtons();resize();input.focus();
  };

  function review(vin,original,match,sample) {
    working();
    pendingReview=true;
    const source=$("chatSource");
    const example=sample || generatedVin(vin);
    const box=$("vinApproval");
    $("approvalTitle").textContent=match==="different"?"The VINs don’t match":"Check this VIN?";
    $("approvalText").textContent=(match==="different"?"You entered "+original+". The photo shows ":"")+vin;
    const peerAvailable=auditPeerAvailable(location.href);
    source.value=example || !peerAvailable?"demo":"live";
    source.onchange=()=>{
      const live=source.value==="live";
      $("confirmVin").disabled=live && (example || !peerAvailable);
      $("vinDestination").textContent=live
        ?(example?"Use Sample data for this example.":!peerAvailable?auditNotConfigured:"This sends the VIN to "+ORIGINS.auditNodeOrigin+" and NHTSA.")
        :peerAvailable?"Use sample records. Only the drivetrain label goes to "+ORIGINS.auditNodeOrigin+". No live VIN lookup."
          :"Use local sample records. No VIN or label is sent to an audit site.";
    };
    source.onchange();
    box.hidden=false;
    scroll();
    return new Promise(resolve=>{
      function finish(mode) {
        pendingReview=false;
        box.hidden=true;
        $("approvalText").textContent="";
        $("declineVin").onclick=$("confirmVin").onclick=null;
        if (mode) working("Checking the VIN record");
        resolve(mode);
      }
      $("declineVin").onclick=()=>finish(null);
      $("confirmVin").onclick=()=>{if (!$("confirmVin").disabled) finish(source.value);};
    });
  }

  async function inspect(vin,photos,key,record) {
    const sample=photos.some(file=>file.sample);
    const api=mode=>services({mode,model:defaultModel,config,key});
    const result=await checkBuyerPhoto({images:photos.map(p=>p.image),listingVin:vin,
      consent:true,mode:sample?"demo":"live",read:api("demo").read,
      reviewVin:async(n,original,match)=>{
        const mode=await review(n,original,match,sample);
        record({network:"VIN lookup",tool:mode?"Approved · "+(mode==="demo"?"Sample":"Live"):"Declined · No partner contacted"});
        return mode;
      },
      send:async(vins,signal,mode)=>{
        const response=await api(mode).send(vins,signal,record);
        const drive=response?.audits?.[0]?.decoded?.drivetrain;
        if (mode==="demo" && drive && auditPeerAvailable(location.href)) await approvedAudit({drive,signal,record});
        return response;
      },
      emit:event=>{if(event.kind==="reading") working("Reading "+photos[event.index].label.toLowerCase());}});
    return chatEvidence(result,sample);
  }

  async function send(e) {
    e.preventDefault();
    open();
    if (busy) return;
    const key=$("guideKey").value.trim();
    const model=picker.value;
    let parsed;
    try {parsed=splitVin(input.value);} catch(e) {return error(e.message);}
    if (typedVin && parsed.vin && typedVin!==parsed.vin) return error("The attached and typed VINs differ. Choose one to check.");
    const vin=typedVin || parsed.vin;
    const photos=[...files.values()];
    if (!parsed.text && !vin && !photos.length) return input.focus();
    const text=parsed.vin?parsed.text.replaceAll("[VIN]","").trim():parsed.text;
    // The home page's car stage listens: its agent turns to the body type this message asks for.
    if (text) window.dispatchEvent(new CustomEvent("yourownauto:agent-intent",{detail:{text}}));
    const onlyVin=!!vin && !text && !photos.length;
    if (!onlyVin && !config?.chat && !key) {$("guideKey").focus();return error("Enter your OpenRouter key to use "+models[model]+".");}
    const display=text || (vin?"Check this VIN":photos.map(p=>p.label).join(" · "));
    const bubble=userBubble(text,photos,vin);
    const trace=[];
    const record=event=>trace.push(event);
    let evidence="";
    busy=true;
    error();attachments(false);updateButtons();
    const original=input.value;
    input.value="";resize();$("staged").hidden=true;
    try {
      if (vin || photos.length) {
        evidence=await inspect(vin,photos,key,record);
        thread.append(el("div",evidence,"check-result"));
      }
      if (onlyVin) {
        const previous=turns.at(-1)?.reply;
        const reply={message:"",cars:[],memory:previous?.memory,preferences:previous?.preferences};
        if (trace.length) replyBubble(reply,model,trace);
        turns.push({display,evidence,reply,model,trace});
        remember();
        typedVin="";stage();working();
        return;
      }
      working(models[model]+" is thinking");
      const params=new URLSearchParams(location.search);
      const context=["year","make","model"].map(k=>params.get(k)).filter(Boolean).join(" ");
      const history=turns.slice(-6).flatMap(t=>[
        {role:"user",content:[t.display,t.evidence].filter(Boolean).join("\n").slice(0,1400)},
        {role:"assistant",content:historyText(t.reply) || "The check was displayed without an interpretation."}
      ]);
      const last=turns.at(-1)?.reply;
      const reply=await guideTurn({model,history,message:text,evidence,context,memory:last?.memory,preferences:last?.preferences},config,key,record);
      const answer=replyBubble(reply,model,trace,evidence);
      turns.push({display,evidence,reply,model,trace});
      remember();
      files.clear();typedVin="";stage();working();
      if (answer.offsetHeight>scroller.clientHeight) answer.scrollIntoView({block:"start"});
    } catch(e) {
      working();
      if (evidence) {
        // A chat outage must not silently repeat a vision call or a VIN lookup.
        const reply={message:"",cars:[],memory:turns.at(-1)?.reply.memory,preferences:turns.at(-1)?.reply.preferences};
        turns.push({display,evidence,model,reply,trace});
        if (trace.length) replyBubble(reply,model,trace);
        remember();
        files.clear();typedVin="";stage();
      } else {
        bubble.remove();input.value=original;resize();stage();
      }
      error((e.name==="TimeoutError"?"The request timed out.":e.message)+" "+(evidence?"Your check is above. Ask a follow-up to continue.":"You can edit your message and try again."));
    } finally {
      busy=false;updateButtons();
      if (!body.hidden && matchMedia("(pointer:fine)").matches) input.focus({preventScroll:true});
    }
  }
  $("composer").onsubmit=send;
  stage();
  updateButtons();
  if (input.matches(":focus")) open();
  return {open,close,preferences:()=>turns.at(-1)?.reply.preferences};
}
