import { catalogLink, guidePlan, historyText, splitVin } from "./advisor.js";
import { listingLabel, listingLine, listingReference } from "./listing-reference.js";
import { setupGuideProvider } from "./guide-provider.js";
import { checkKeyHost, isKeyModel, isLocalProvider, normalizeBaseUrl, normalizeKey, providerForKey, providers, validateOpenRouterModel } from "./providers.js";
import { checkResponse } from "./model-response.js";
import { guideTurn, approvedAudit,auditPeerAvailable,auditNotConfigured } from "./networks.js";
import { services } from "./adapters.js";
import { defaultModel,freeModel,models } from "./policy.js";
import { normalizePhoto,samplePhoto } from "./photos.js";
import { carById, generatedVin, sampleVin } from "./demo.js";
import { vinOf } from "../lib/vin-evidence.js";
import { checkBuyerPhoto } from "./vision.js";
import { chatEvidence } from "./presentation.js";
import { ORIGINS } from "../lib/origins.config.js";
import { OpenRouterConnect } from "../runtime/openrouter-connect.js";
import { OtariConnect } from "../runtime/otari-connect.js";
import { loadTabByokSetup } from "../runtime/byok.js";

// site.js delegates to runtime.boot only on pages with the agent panel.
let signIn;
export function finishGuideSignIn() {
  if (document.querySelector("#agent-app")) return null;
  if (!signIn) {
    let otariPending=false;
    try {otariPending=!!sessionStorage.getItem(OtariConnect.PENDING_ITEM);} catch {}
    signIn=(otariPending?OtariConnect.finish():OpenRouterConnect.finish()).catch(()=>({status:"failed"}));
  }
  return signIn;
}

function savedTabSetup() {
  try {
    // The runtime resolves the tab setup and selected profile as a unit.
    const {router,model,key}=loadTabByokSetup();
    const token=String(key || "").trim();
    if (!router && !token) return null;
    if (router===OpenRouterConnect.ROUTER) return token?{kind:"openrouter",key:token,model:model || ""}:null;
    const baseUrl=normalizeBaseUrl(router);
    return {kind:"custom",baseUrl,model:model || "",key:token};
  } catch { /* Storage can be blocked or router non-HTTP. Manual entry still works. */ }
  return null;
}

function el(tag,text="",style="") {
  const n=document.createElement(tag);
  n.textContent=text;
  if (style) n.className=style;
  return n;
}

export function setupGuide($,config,openTools,signInResult) {
  const guide=$("guide"), body=$("chatBody"), input=$("chatInput"), thread=$("thread");
  const scroller=$("transcript"), menu=$("attachBox");
  const storageKey="carproof.guide.v1";
  const usedKeys=new Set();
  const picker=$("chatModel");
  const quickProvider=$("guideQuickProviderSelect");
  const preference=storageKey+".model";
  const photoSignIn=storageKey+".photoSignIn";
  const files=new Map();
  let turns=[],typedVin="",busy=false,pendingReview=false;
  const provider=setupGuideProvider($,storageKey+".provider",error,updatePrivacy,usedKeys);
  const routerKey=$("guideKey"),routerModel=$("guideRouterModel");
  const connect=$("guideConnect"),otariConnect=$("guideOtariConnect"),disconnect=$("guideDisconnect"),override=$("guideOverride");
  const otherRouter=()=>picker.value==="openrouter-other";
  const directChat=()=>!config?.chat || otherRouter();
  const canConnect=()=>directChat() && OpenRouterConnect.isAvailable();
  const tabSetup=savedTabSetup();
  let connectedKey=tabSetup?.kind==="openrouter"?tabSetup.key:"";
  let showOverride=false;
  // Set when a sign-in leaves this page, so that the chat opens again when the visitor is back.
  const leftForSignIn=storageKey+".signIn", draft=storageKey+".draft", keyForm=storageKey+".keyForm";
  // Without a provider the chat shows two choices. The form comes only after "I have an API key".
  let wantsKeyForm=false,returning=false;
  try {wantsKeyForm=sessionStorage.getItem(keyForm)==="1";} catch {}
  const choosing=()=>!config?.chat && !wantsKeyForm && !returning && !hasProviderReady();
  function showKeyForm(on) {
    wantsKeyForm=on;
    try {on?sessionStorage.setItem(keyForm,"1"):sessionStorage.removeItem(keyForm);} catch {}
    if (on) $("guideSettings").open=true;
  }
  // The unsent message comes back after the sign-in. A message with a VIN is not stored.
  function leaveForSignIn() {
    try {
      sessionStorage.setItem(leftForSignIn,"1");
      sessionStorage.removeItem(draft);
      const {vin,text}=splitVin(input.value);
      if (text && !vin) sessionStorage.setItem(draft,text);
    } catch {}
  }
  function signInReport(message,level) {
    if (level==="warn") try {sessionStorage.removeItem(leftForSignIn);} catch {}
    error(message);
  }
  const openRouterKey=()=>routerKey.value.trim() || (directChat()?connectedKey:"");
  const photoKeyError=()=>canConnect()
    ?"Qwen photo analysis may require credits. Connect with OpenRouter, paste a key or remove the photos."
    :picker.value==="custom"
    ?"Photo analysis uses Qwen via OpenRouter for text-only providers. Enter a separate OpenRouter key or remove the photos."
    :"Photo analysis uses Qwen. Enter an OpenRouter key or remove the photos.";
  picker.add(new Option(models[defaultModel],defaultModel));
  for (const [id,label] of Object.entries(models)) {
    if (id!==defaultModel) picker.add(new Option(label,id));
  }
  picker.add(new Option("Other OpenRouter model…","openrouter-other"));
  picker.add(new Option("Your own API","custom"));
  if (quickProvider) {
    for (const [id,p] of Object.entries(providers)) {
      quickProvider.append(new Option(p.label,id));
    }
  }
  let lastOpenRouterChoice=connectedKey && !config?.chat?freeModel:defaultModel;
  if (connectedKey && !config?.chat) picker.value=freeModel;
  let hasStoredCustom=false;
  try {hasStoredCustom=!!sessionStorage.getItem(storageKey+".provider");} catch {}
  let savedPref=null;
  try {
    const saved=sessionStorage.getItem(preference);
    savedPref=saved;
    const forPhotos=sessionStorage.getItem(photoSignIn)==="custom";
    if (signInResult) sessionStorage.removeItem(photoSignIn);
    if (saved==="openrouter-other" || (saved==="custom" && forPhotos)) picker.value=saved;
    else if (!config?.chat && connectedKey && signInResult?.status==="connected") sessionStorage.setItem(preference,freeModel);
    else if (saved==="custom" || Object.hasOwn(models,saved)) picker.value=saved;
    if (!config?.chat && tabSetup?.kind==="custom") {
      if (!hasStoredCustom) provider.loadSetup({baseUrl:tabSetup.baseUrl,model:tabSetup.model,key:tabSetup.key});
      else if (!provider.currentKey() && tabSetup.key && provider.currentBase()===tabSetup.baseUrl) {
        provider.loadSetup({baseUrl:tabSetup.baseUrl,model:provider.currentModel() || tabSetup.model,key:tabSetup.key});
      }
      if (!saved || (saved!=="openrouter-other" && !hasStoredCustom)) picker.value="custom";
    }
    if (picker.value!=="custom") lastOpenRouterChoice=picker.value;
    const id=sessionStorage.getItem(storageKey+".routerModel");
    if (id) routerModel.value=validateOpenRouterModel(id);
  } catch {}
  if (!config?.chat && !connectedKey && !savedPref && !tabSetup) {
    picker.value="custom";
    if (!hasStoredCustom && $("guideProviderSelect")) {
      $("guideProviderSelect").value="otari";
      $("guideProviderSelect").onchange?.();
    }
  }
  connect.onclick=async()=>{
    if (!canConnect() || connect.disabled) return;
    connect.disabled=true;
    try {
      if (picker.value==="custom" && needsPhotoKey()) sessionStorage.setItem(photoSignIn,"custom");
      else sessionStorage.removeItem(photoSignIn);
      leaveForSignIn();
      await OpenRouterConnect.connect(OpenRouterConnect.keyLabel("YourOwnAuto Guide"),signInReport);
    } catch {
      try {sessionStorage.removeItem(leftForSignIn);} catch {}
      error("Could not start OpenRouter sign-in. Try again or paste your key.");
    } finally {connect.disabled=busy;}
  };
  if (otariConnect) {
    otariConnect.onclick=async()=>{
      if (!directChat() || otariConnect.disabled || !OtariConnect.isAvailable()) return;
      otariConnect.disabled=true;
      try {
        leaveForSignIn();
        await OtariConnect.connect(signInReport,provider.providerId()==="otari_eu"?"eu":"us");
      } catch {
        try {sessionStorage.removeItem(leftForSignIn);} catch {}
        error("Could not start Otari sign-in. Try again or paste your key.");
      } finally {otariConnect.disabled=busy;}
    };
  }
  function selectProvider(id) {
    quickProvider.value=id;
    quickProvider.onchange();
  }
  $("startOpenRouter").onclick=()=>{
    if (canConnect()) return connect.onclick();
    selectProvider("openrouter");
    routerKey.focus();
    error("Sign-in cannot open from this page. Create a free key at openrouter.ai/settings/keys and paste it here.");
  };
  $("startKey").onclick=()=>{
    error();
    showKeyForm(true);
    stage();
    $("guideCustomKey").focus();
  };
  $("startOtari").onclick=()=>{
    if (!["otari","otari_eu"].includes(provider.providerId())) {
      $("guideProviderSelect").value="otari";
      $("guideProviderSelect").onchange();
    }
    return otariConnect.onclick();
  };
  $("guideBack").onclick=()=>{
    error();
    showKeyForm(false);
    stage();
    $("startOpenRouter").focus();
  };
  disconnect.onclick=()=>{
    connectedKey="";
    showKeyForm(false);
    if (picker.value==="custom") provider.clearKey();
    error();
    stage();
    routerKey.focus();
  };
  override.onclick=()=>{
    showOverride=true;
    updatePrivacy();
    routerKey.focus();
  };
  routerModel.oninput=()=>{
    error();
    try {
      const token=normalizeKey(openRouterKey());
      if (isKeyModel(routerModel.value,token,...usedKeys)) routerModel.value="";
      const id=validateOpenRouterModel(routerModel.value,token);
      sessionStorage.setItem(storageKey+".routerModel",id);
    } catch {
      try {sessionStorage.removeItem(storageKey+".routerModel");} catch {}
    }
    updatePrivacy();
  };
  routerKey.oninput=()=>{
    try {
      const rawToken=normalizeKey(routerKey.value);
      const detected=rawToken?providerForKey(rawToken,{strict:true}):null;
      if (picker.value!=="custom" && detected && detected!=="openrouter") {
        lastOpenRouterChoice=picker.value;
        picker.value="custom";
        try {sessionStorage.setItem(preference,"custom");} catch {}
        routerKey.value="";
        $("guideProviderSelect").value=detected;
        $("guideProviderSelect").onchange();
        const customKey=$("guideCustomKey");
        customKey.value=rawToken;
        customKey.oninput();
        stage();
        customKey.focus?.();
        customKey.setSelectionRange?.(rawToken.length,rawToken.length);
        return;
      }
    } catch {}
    routerModel.oninput();
  };
  if (quickProvider) {
    quickProvider.onchange=()=>{
      const val=quickProvider.value;
      if (val==="openrouter") {
        if (picker.value==="custom") picker.value=lastOpenRouterChoice;
      } else {
        if (picker.value!=="custom") lastOpenRouterChoice=picker.value;
        picker.value="custom";
        $("guideProviderSelect").value=val;
        $("guideProviderSelect").onchange();
      }
      try {sessionStorage.setItem(preference,picker.value);} catch {}
      showKeyForm(true);
      error();
      stage();
    };
  }
  picker.onchange=()=>{
    if (picker.value!=="custom") lastOpenRouterChoice=picker.value;
    try {sessionStorage.setItem(preference,picker.value);} catch {}
    if (!config?.chat) showKeyForm(true);
    error();
    stage();
  };

  // Before the first message the top of the welcome text matters, not its end.
  function scroll() { scroller.scrollTop=thread.childElementCount || !$("working").hidden?scroller.scrollHeight:0; }
  function error(message="") {
    try {checkResponse(message,usedKeys);} catch {message="The service returned an unsafe response.";}
    $("guideError").textContent=message;
    $("guideError").hidden=!message;
  }
  function attachments(visible) {
    menu.hidden=!visible;
    $("attach").setAttribute("aria-expanded",String(visible));
    if (!visible) $("numberBox").hidden=true;
    scroll();
  }
  // The page makes room for the open chat: hero.css moves the car stage beside or above it.
  function dock(visible) { document.documentElement?.classList?.toggle("guide-open",visible); }
  function hasProviderReady() {
    if (config?.chat && !otherRouter()) return true;
    if (picker.value==="custom") {
      if (!provider.hasSavedConfig()) return false;
      try {return !!provider.currentKey() || isLocalProvider(provider.currentBase());} catch {return false;}
    }
    return !!openRouterKey();
  }
  function idlePlaceholder(expanded=false) {
    if (!hasProviderReady()) return "Connect a model to chat…";
    return expanded?"Message YourOwnAuto…":"Ask YourOwnAuto to find a car…";
  }
  function syncPlaceholder() {
    if (pendingReview) input.placeholder="Review the VIN to continue…";
    else if (busy) input.placeholder="Working on your message…";
    else if (files.size || typedVin) input.placeholder="Continue with attachments…";
    else if (!body.hidden) input.placeholder=idlePlaceholder(true);
    else input.placeholder=turns.length && hasProviderReady()?"Continue your conversation…":idlePlaceholder(false);
  }
  function open() {
    if (guide.hidden) return;
    if (body.hidden) {
      body.hidden=false;
      guide.classList.add("expanded");
      dock(true);
      syncPlaceholder();
      scroll();
    }
  }
  function close() {
    attachments(false);
    body.hidden=true;
    guide.classList.remove("expanded");
    dock(false);
    syncPlaceholder();
    input.blur();
  }
  function resize() {
    input.style.height="auto";
    input.style.height=Math.min(input.scrollHeight,92)+"px";
  }
  function updateButtons() {
    for (const id of ["tools","resetChat","sendChat","attach","chatModel","guideConnect","guideOtariConnect","guideDisconnect","guideOverride","guideQuickProviderSelect","startOpenRouter","startKey","startOtari","guideBack"]) {
      if ($(id)) $(id).disabled=busy;
    }
    provider.setBusy(busy);
    routerModel.readOnly=routerKey.readOnly=busy;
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
  function customVisionReady() {return picker.value==="custom" && provider.hasSavedConfig() && provider.supportsVision();}
  function needsPhotoKey() {return files.size>0 && !config?.vision && !customVisionReady();}
  function updatePrivacy() {
    const custom=picker.value==="custom";
    const start=choosing();
    $("guideStart").hidden=!start;
    $("startOtari").hidden=!OtariConnect.isAvailable();
    $("guideSettings").hidden=start || returning;
    picker.hidden=start || returning;
    $("guideBack").hidden=!!config?.chat || hasProviderReady();
    // The menu above already names the provider, and a known provider's address needs no typing.
    $("guideProviderField").hidden=!config?.chat;
    $("guideBaseField").hidden=!["other","ollama"].includes(provider.providerId());
    if ($("guideQuickProvider")) $("guideQuickProvider").hidden=!!config?.chat;
    if (quickProvider) {
      const pid=provider.providerId();
      quickProvider.value=custom?(pid==="openrouter"?"other":pid):"openrouter";
    }
    $("guideProvider").hidden=!custom;
    $("guideRouterField").hidden=!otherRouter();
    const otariSelected=custom && ["otari","otari_eu"].includes(provider.providerId());
    if (otariConnect) {
      otariConnect.hidden=!otariSelected || !!provider.currentKey() || !OtariConnect.isAvailable() || !directChat();
    }
    const needsRouter=needsPhotoKey() || (!custom && directChat());
    const connected=needsRouter && directChat() && !!connectedKey;
    connect.hidden=!needsRouter || !canConnect() || connected;
    $("guideConnection").hidden=!connected;
    override.hidden=showOverride;
    $("guideAuth").hidden=!needsRouter || (connected && !showOverride);
    const privacy=$("privacy");
    const summaryLabel=$("guideSettingsLabel");
    if (custom) {
      const customReadsPhotos=files.size>0 && provider.supportsVision();
      privacy.textContent=(files.size
        ?(customReadsPhotos?"Your provider"+provider.host()+" reads photos (including visible VINs) and recent chat."
          :"Qwen reads photos, including visible VINs, via OpenRouter. Your provider"+provider.host()+" gets recent chat and the check summary.")
        :"Your provider"+provider.host()+" gets recent chat"+(typedVin?" and the check summary":"")+".")+" VIN lookups require approval.";
      if (summaryLabel) {
        const providerTitle=providers[provider.providerId()]?.label || "Custom";
        const modelTitle=provider.currentModel() || "choose model";
        summaryLabel.textContent=[providerTitle+provider.host(),modelTitle].filter(Boolean).join(" · ");
      }
    } else {
      let label=models[picker.value];
      if (otherRouter()) {
        try {label=validateOpenRouterModel(routerModel.value,normalizeKey(openRouterKey()));} catch {}
      }
      privacy.textContent=files.size
        ?"Qwen reads photos, including visible VINs. "+(label || "Your model")+" gets the check summary via OpenRouter. Lookups need approval."
        :"OpenRouter shares recent chat with "+(label || "your chosen model")+". VIN lookups require approval.";
      if ((otherRouter()?label:picker.value)===freeModel) privacy.textContent+=" If Gemma is busy, it goes to NVIDIA’s free Nemotron, and NVIDIA logs it to improve its products.";
      if (otherRouter() && label && !label.endsWith(":free")) privacy.textContent+=" Paid model: needs OpenRouter credits.";
      if (summaryLabel) {
        summaryLabel.textContent=(config?.chat && !otherRouter()?"Hosted":connected?"OpenRouter (connected)":"OpenRouter")+" · "+(label || "choose model");
      }
    }
    if (connected) {
      privacy.textContent+=routerKey.value.trim()
        ?" Your pasted key overrides the saved OpenRouter key."
        :" This guide uses your OpenRouter key saved in this browser. Disconnect stops its use on this page.";
      if (needsPhotoKey() || (!custom && !otherRouter() && !picker.value.endsWith(":free"))) privacy.textContent+=" OpenRouter charges may apply.";
    }
    syncPlaceholder();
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
    updatePrivacy();
    if (needsPhotoKey() && !openRouterKey()) error(photoKeyError());
    scroll();
  }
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
    // Beside the car stage the chat is a column of the page: turning the cars or opening a brand keeps it open.
    if (e.target?.closest?.(".hero-intro") || (document.querySelector("#hero") && matchMedia("(min-width:1000px)").matches)) return;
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
  // The agent's choice comes first, outlined, with the facts it was chosen for.
  function listingBlock({total=0,results=[],filters={},pick}) {
    const box=el("div","","sample-listings");
    const head=el("p");
    head.append(el("b",total?total+" sample listing"+(total===1?"":"s"):"No sample listings"),
      total?pick?" · the agent chose one of them":" · no or minor damage, newest and lowest mileage first":" for these needs");
    box.append(head);
    const list=el("ul");
    for (const r of pick?[pick,...results.filter(r=>r.id!==pick.id).slice(0,2)]:results) {
      if (!/^\.\/listing\.html\?id=[\w-]+$/.test(String(r.url))) continue;
      const item=el("li");
      const link=el("a",[r.year,"$"+Number(r.price).toLocaleString("en-US"),Number(r.mileage).toLocaleString("en-US")+" mi",r.city].join(" · "));
      link.href=r.url;
      item.append(link,el("span",[r.claimedDrivetrain,Number.isInteger(r.mpg)?r.mpg+" mpg":"",r.damage==="none"?"no damage":"minor damage"].filter(Boolean).join(" · ")));
      if (r===pick) {
        item.className="agent-pick";
        item.prepend(el("b","Agent","agent-tag"));
        item.append(el("span","Why this one: "+(pick.reasons || []).join(", ")+"."));
        const {nhtsa,insteadOf:other}=pick,count=(n,word)=>Number(n).toLocaleString("en-US")+" "+word+(n===1?"":"s");
        if (other?.compared?.length) item.append(el("span","Compared with the "+other.year+" at $"+Number(other.price).toLocaleString("en-US")+": "+other.compared.join(", ")+"."));
        if (nhtsa) item.append(el("span","NHTSA on every "+nhtsa.modelYear+" of this model: "+count(nhtsa.recalls,"recall")+", "+count(nhtsa.ownerComplaints,"owner complaint")+"."));
      }
      list.append(item);
    }
    if (list.children.length) box.append(list);
    const all=el("a",total?"See all on the Listings page →":"Browse the Listings page →");
    all.href="./listings.html?"+new URLSearchParams(Object.entries({...filters,pick:pick?.id}).filter(([,v])=>typeof v==="string"));
    box.append(all);
    return box;
  }

  // On a page with the car stage, hero.js turns to a suggested car and opens its listings under the brands.
  // Only catalog names and the listing filters go there, never the model's own text or links.
  function showOnStage(cars,car,show=true) {
    const listed=cars.filter(c=>c.listings?.total);
    if (!listed.length) return;
    const picks=listed.map(({listings:{filters}})=>({make:filters.make,model:filters.model,filters}));
    globalThis.dispatchEvent?.(new CustomEvent("yourownauto:agent-picks",{detail:{picks,index:Math.max(0,listed.indexOf(car)),show}}));
  }
  const wide=()=>globalThis.matchMedia?.("(min-width:1000px)").matches===true;

  // The public record behind an answer, straight from the read: one fact list, or a table to compare.
  function recordBlock(records) {
    const box=el("section","","model-records");
    const count=n=>Number.isFinite(n)?n.toLocaleString("en-US"):"–";
    const span=r=>r?(r.min===r.max?String(r.min):r.min+"–"+r.max):"–";
    const rows=[["Recalls",r=>count(r.recalls)+(r.urgentRecalls?" ("+r.urgentRecalls+" urgent)":"")],["Owner complaints",r=>count(r.complaints)],
      ["Most complaints",r=>r.topProblems?.[0]?r.topProblems[0].toLowerCase().replaceAll("/"," / ").replace(/^./,c=>c.toUpperCase()):"–"],
      ["Crash tests",r=>r.crashRating?r.crashRating+" of 5 stars":"–"],["Combined mpg",r=>span(r.mpg)+(r.mpg && r.mpgEstimated?" est.":"")]]
      .filter(([,value])=>records.some(r=>value(r)!=="–"));
    const table=el("table"),head=el("tr");
    head.append(el("th",""));
    for (const r of records) {
      const cell=el("th"),link=el("a",[r.year,r.make,r.model].join(" "));
      link.href="./model.html?"+new URLSearchParams({make:r.make,model:r.model,year:r.year});
      cell.append(link);head.append(cell);
    }
    table.append(head);
    for (const [name,value] of rows) {
      const row=el("tr");
      row.append(el("th",name));
      for (const r of records) row.append(el("td",value(r)));
      table.append(row);
    }
    box.append(table);
    const live=records.filter(r=>r.source==="live");
    const saved=records.find(r=>r.asOf)?.asOf;
    const none=records.filter(r=>r.source==="none").map(r=>r.year+" "+r.model);
    box.append(el("small",[live.length?(live.some(r=>r.mpg && !r.mpgEstimated)?"NHTSA and EPA, read live.":"NHTSA, read live."):"",
      records.some(r=>r.mpgEstimated)?"est.: estimate from EPA lab tests, because EPA's live record gave no mpg.":live.some(r=>!r.mpg)?"EPA gave no mpg figure"+(records.length>1?" for every car.":"."):"",
      saved?"NHTSA counts of "+saved+(records.every(r=>r.source==="saved")?": the live record did not answer.":" where the live record had none."):"",
      none.length?"No NHTSA record found for "+none.join(", ")+".":"",
      "Counts cover every US car of the model year."].filter(Boolean).join(" "),"guide-note"));
    return box;
  }

  function replyBubble(reply,label,trace=[],evidence="",display="") {
    const group=el("div","","bubble answer");
    if (reply.message) group.append(el("small",label,"answer-model"),el("p",reply.message));
    if (reply.records?.length && !reply.cars.length) group.append(recordBlock(reply.records));
    const sampleLabel=listingLabel([display,...turns.map(t=>t.display).reverse()],reply.preferences);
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
      if (car.listings) {
        card.append(listingBlock(car.listings));
        if (car.listings.total && document.querySelector("#hero")) {
          const show=el("button","Show on the page","show-pick");
          show.type="button";
          show.setAttribute("aria-label","Show "+name+" listings on the page");
          // On a small screen the chat covers the page, so it steps aside.
          show.onclick=()=>{if (!wide()) close();showOnStage(reply.cars,car);};
          card.append(show);
        }
      }
      else {
        // No catalog match or no listing read: still give a way to look for this car.
        const search=el("a","Search the Listings page for "+name+" →","sample-search");
        search.href="./listings.html?"+new URLSearchParams({make:info?.make || car.make,...(info?{model:info.model}:{q:car.model})});
        card.append(search);
      }
      // Turkish synthetic dataset reference, built by code from data/listing-refs.js.
      const sample=listingReference({make:car.make,model:car.model})?.series[0];
      if (sample) {
        card.append(el("small",listingLine(sample,sampleLabel),"guide-note"));
        if (sample.askSeller.length) {
          const details=el("details","","guide-note");
          const question=el("div",sample.askSeller[0]);
          question.lang="tr";
          details.append(el("summary","What to ask (Turkish)"),question);
          card.append(details);
        }
      }
      group.append(card);
    }
    if (reply.records?.length && reply.cars.length) {
      const block=recordBlock(reply.records);
      block.prepend(el("b","Checked before recommending"));
      group.append(block);
    }
    if (reply.cars.length) group.append(el("small",reply.cars.some(c=>c.listings?.results?.length)
      ?"Suggestions only. The listings are synthetic samples, not real cars for sale."
      :"Suggestions only. Check local prices, availability and equipment.","guide-note"));
    if (reply.followUp) group.append(el("p",reply.followUp,"follow-up"));
    if (!reply.cars.length && reply.message && !evidence && !reply.records) {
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
      if (typeof turn.clarification!=="boolean") {
        turn.clarification=!turn.reply.cars.length && historyText(turn.reply).endsWith("?") &&
          guidePlan({message:turn.display || "",evidence:turn.evidence})==="clarify";
      }
      userBubble(turn.display);
      if (turn.evidence) thread.append(el("div",turn.evidence,"check-result"));
      if (turn.reply.message || turn.trace?.length) replyBubble(turn.reply,turn.label || models[turn.model] || models[defaultModel],turn.trace,turn.evidence,turn.display);
      turns.push(turn);
    }
  } catch {turns=[];thread.replaceChildren();}
  $("resetChat").onclick=()=>{
    thread.replaceChildren();turns=[];files.clear();typedVin="";
    $("guideVin").value=input.value="";
    globalThis.dispatchEvent?.(new CustomEvent("yourownauto:clear-picks"));
    try {
      for (const k of Object.keys(sessionStorage)) if (k.startsWith("carproof.hero.picks.v1:")) sessionStorage.removeItem(k);
    } catch {}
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

  async function inspect(vin,photos,photoAuth,record) {
    const sample=photos.some(file=>file.sample);
    const api=mode=>services({
      mode,
      model:photoAuth?.custom?"custom":defaultModel,
      custom:photoAuth?.custom,
      config,
      key:photoAuth?.key || "",
    });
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
        if (mode==="demo" && drive && auditPeerAvailable(location.href)) {
          try { await approvedAudit({drive,signal,record}); }
          catch (err) {
            if (!["localhost","127.0.0.1","[::1]"].includes(new URL(ORIGINS.auditNodeOrigin).hostname)) throw err;
            record({network:"VIN lookup",tool:"Sample only · peer unavailable"});
          }
        }
        return response;
      },
      emit:event=>{if(event.kind==="reading") working("Reading "+photos[event.index].label.toLowerCase());}});
    return chatEvidence(result,sample);
  }

  async function send(e) {
    e.preventDefault();
    open();
    if (busy) return;
    const model=picker.value;
    let routerToken=openRouterKey();
    let custom,openRouterModel,key=routerToken,photoAuth={key:routerToken};
    let parsed;
    try {parsed=splitVin(input.value);} catch(e) {return error(e.message);}
    if (typedVin && parsed.vin && typedVin!==parsed.vin) return error("The attached and typed VINs differ. Choose one to check.");
    const vin=typedVin || parsed.vin;
    const photos=[...files.values()];
    if (!parsed.text && !vin && !photos.length) return input.focus();
    const text=parsed.vin?parsed.text.replaceAll("[VIN]","").trim():parsed.text;
    // The home page's car stage listens: its agent turns to the body type this message asks for.
    if (text) globalThis.dispatchEvent?.(new CustomEvent("yourownauto:agent-intent",{detail:{text}}));
    const onlyVin=!!vin && !text && !photos.length;
    let label=models[model];
    if (!onlyVin && choosing()) return error("Connect an AI model first. Your message stays here.");
    if (!onlyVin) {
      try {
        if (routerToken) {
          try {usedKeys.add(normalizeKey(routerToken));} catch {}
        }
        if (model==="custom") {
          ({custom,key}=provider.read());
          if (photos.length && !config?.vision) {
            if (provider.supportsVision()) photoAuth={custom,key};
            else {
              if (!routerToken) {routerKey.focus();return error(photoKeyError());}
              routerToken=checkKeyHost(OpenRouterConnect.ROUTER,routerToken);
              usedKeys.add(routerToken);
              photoAuth={key:routerToken};
            }
          }
        } else {
          if (needsPhotoKey() && !routerToken) {routerKey.focus();return error(photoKeyError());}
          if (needsPhotoKey() || directChat()) {
            routerToken=checkKeyHost(OpenRouterConnect.ROUTER,routerToken);
            if (routerToken) usedKeys.add(routerToken);
            key=routerToken;
            photoAuth={key:routerToken};
          }
        }
        if (otherRouter()) openRouterModel=validateOpenRouterModel(routerModel.value,routerToken);
      } catch(e) {return error(e.message);}
      label=custom?.model ?? openRouterModel ?? models[model];
      if (model!=="custom" && directChat() && !key) {
        if (canConnect()) {
          connect.focus();
          return error("Connect with OpenRouter (free) or paste your OpenRouter key to chat.");
        }
        routerKey.focus();return error("Enter your OpenRouter key to use "+label+".");
      }
    }
    if (custom) {
      try {sessionStorage.setItem(storageKey+".provider",JSON.stringify(custom));} catch {}
    }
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
        evidence=checkResponse(await inspect(vin,photos,photoAuth,record),usedKeys);
        thread.append(el("div",evidence,"check-result"));
      }
      if (onlyVin) {
        const previous=turns.at(-1)?.reply;
        const reply={message:"",cars:[],memory:previous?.memory,preferences:previous?.preferences};
        if (trace.length) replyBubble(reply,label,trace);
        turns.push({display,evidence,reply,model,label,trace,clarification:false});
        remember();
        typedVin="";stage();working();
        return;
      }
      working(label+" is thinking");
      const params=new URLSearchParams(location.search);
      const context=["year","make","model"].map(k=>params.get(k)).filter(Boolean).join(" ");
      const shortlist=turns.findLast(t=>t.reply.cars.length);
      const opening=shortlist?[shortlist]:turns.filter(t=>t.clarification===true).slice(-3);
      const recent=turns.filter(t=>!opening.includes(t)).slice(opening.length-6);
      const history=turns.filter(t=>opening.includes(t) || recent.includes(t)).flatMap(t=>[
        {role:"user",content:[t.display,t.evidence].filter(Boolean).join("\n").slice(0,1400),check:!!t.evidence},
        {role:"assistant",content:historyText(t.reply) || "The check was displayed without an interpretation.",
          hasCars:!!t.reply.cars.length,check:!!t.evidence,clarification:t.clarification}
      ]);
      const last=turns.at(-1)?.reply;
      const request={model,openRouterModel,custom,history,message:text,evidence,context,memory:last?.memory,preferences:last?.preferences};
      // What "it" or "them" can mean in this message: the cars of the last answer that had any.
      const before=turns.findLast(t=>t.reply.records?.length || t.reply.cars.length)?.reply;
      const shown=before?.records?.length?before.records.map(({make,model,year})=>({make,model,year}))
        :(before?.cars || []).map(car=>({make:car.make,model:car.model,year:car.year || car.listings?.pick?.year || null}));
      const reading=cars=>working(cars?"Reading NHTSA and EPA records: "+cars.map(c=>c.year+" "+c.model).join(", "):label+" is thinking");
      const reply=await guideTurn({...request,shown},config,key,record,usedKeys,reading);
      const clarification=guidePlan({...request,records:reply.records})==="clarify";
      // A backup model may have answered for the busy free model: name the one that did.
      label=reply.answeredBy || label;
      const answer=replyBubble(reply,label,trace,evidence,display);
      // Beside the chat the boxes come into view; under a phone's chat they wait for "Show on the page".
      const sameCar=(a,b)=>String(a).toLowerCase().replace(/[\s-]+/g,"")===String(b).toLowerCase().replace(/[\s-]+/g,"");
      const featured=reply.cars.find(c=>c.listings?.total && !before?.cars?.some(p=>sameCar(p.make,c.make) && sameCar(p.model,c.model))) || reply.cars[0];
      showOnStage(reply.cars,featured,wide());
      turns.push({display,evidence,reply,model,label,trace,clarification});
      remember();
      files.clear();typedVin="";stage();working();
      if ($("guideSettings")) $("guideSettings").open=false;
      if (answer.offsetHeight>scroller.clientHeight) answer.scrollIntoView({block:"start"});
    } catch(e) {
      working();
      if (evidence) {
        // A chat outage must not silently repeat a vision call or a VIN lookup.
        const reply={message:"",cars:[],memory:turns.at(-1)?.reply.memory,preferences:turns.at(-1)?.reply.preferences};
        turns.push({display,evidence,model,label,reply,trace,clarification:false});
        if (trace.length) replyBubble(reply,label,trace);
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
  let left=false;
  try {
    left=!config?.chat && !!sessionStorage.getItem(leftForSignIn);
    sessionStorage.removeItem(leftForSignIn);
    const text=sessionStorage.getItem(draft);
    sessionStorage.removeItem(draft);
    if (text && !input.value) {input.value=text;resize();}
  } catch {}
  // The agent panel of the home page finishes the sign-in itself and then says so (site.js).
  function pickUpSignIn() {
    returning=false;
    working();
    const setup=savedTabSetup();
    let photos=false;
    try {photos=sessionStorage.getItem(photoSignIn)==="custom";sessionStorage.removeItem(photoSignIn);} catch {}
    if (setup?.kind==="openrouter") {
      connectedKey=setup.key;
      if (!photos) {
        picker.value=lastOpenRouterChoice=freeModel;
        try {sessionStorage.setItem(preference,freeModel);} catch {}
      }
    } else if (setup?.kind==="custom") {
      provider.loadSetup({baseUrl:setup.baseUrl,model:setup.model,key:setup.key});
      picker.value="custom";
    }
    stage();
    updateButtons();
    error(hasProviderReady()?"":"Sign-in was not finished. You can try again.");
    resize();
  }
  if (left && !signInResult) {
    open();
    if (savedTabSetup() || document.documentElement?.dataset?.assistantReady) pickUpSignIn();
    else {
      returning=true;
      working("Finishing your sign-in…");
      globalThis.addEventListener?.("yourownauto:assistant-ready",pickUpSignIn,{once:true});
    }
  }
  stage();
  updateButtons();
  if (signInResult && directChat()) {
    open();
    const hasCustomSetup=picker.value==="custom" && !!provider.currentKey();
    if (signInResult.status==="cancelled") error(signInResult.message || "Sign-in was cancelled. You can try again.");
    else if (signInResult.status!=="connected" || (!connectedKey && !hasCustomSetup)) {
      error(signInResult.message || "Could not complete sign-in. Try again or paste your key.");
    }
  }
  if (input.matches(":focus")) open();
  return {open,close,preferences:()=>turns.at(-1)?.reply.preferences};
}
