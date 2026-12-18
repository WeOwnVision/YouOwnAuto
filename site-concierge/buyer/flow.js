import { auditSession, targets, supported, verifyReport, vinOf,compareAwd } from "../lib/vin-evidence.js";
import { connect } from "./peer.js";
import { budget as demoBudget,models } from "./policy.js";
import { badgeLabel } from "./vision.js";

export function matchesNeeds(audit,claim,requireAwd) {
  if (requireAwd) return supported(audit);
  if (!audit?.identity || audit.status!=="matched") return false;
  const stated=compareAwd(claim);
  // An optional drivetrain does not erase a contradiction in the seller's claim.
  return !((stated==="confirmed" && audit.comparison==="conflict") ||
    (stated==="conflict" && audit.comparison==="confirmed"));
}

const evidence = row => !row ? "absent" : row.status !== "matched" ? row.status :
  !row.identity ? "identity_mismatch" : row.comparison;
function record(row) {
  const drive = row?.drive?.split("/")[0];
  return {awd:evidence(row), identity:row?.identity===true,
    drive:["AWD","4WD","4x2","FWD","RWD"].includes(drive) ? drive : null};
}

export async function investigate({
  url, consent, mode, model, decide, send, approveNew=()=>false, emit=()=>{}, bodyStyle="SUV", requestedVehicle,
  budget=demoBudget,requireAwd=true,
  retryMissing=false, maxBatches=3, fetchPeer=fetch, targetId, sampleDealer=false, photoKind, inspectPhoto, enginePreference, allowDocuments=true
}) {
  if (!consent?.gallery || !consent.listingVins || (model !== "local" && !consent.model)) throw Error("Permission is required.");
  if (!["demo","live"].includes(mode) || !(model==="local" || model==="custom" || Object.hasOwn(models,model))) throw Error("Unknown mode.");
  if (!Number.isInteger(maxBatches) || maxBatches<0 || maxBatches>4) throw Error("Invalid request limit.");
  if (photoKind && !["vin_photo","badge_photo"].includes(photoKind)) throw Error("Unknown photo type.");
  if (inspectPhoto && !consent.photo) throw Error("Photo permission is required.");
  if (typeof requireAwd!=="boolean" || !Number.isFinite(budget) || budget<=0) throw Error("Invalid buyer preferences.");
  const events = [], decisions = [], documents = [], reports = [];
  let batches = 0, listingBatches = 0, search, focus, rows = [], excluded = [], corrected, chosen, peer, error;
  const log = (kind,data={}) => {
    const event = {kind,...data};
    events.push(event);
    emit(structuredClone(event));
  };
  function finish(status) {
    if (error) status="error";
    log("finish",{status,chosen});
    return {mode,model,status,error,chosen,focus,corrected,rows,excluded,peer,search,documents,reports,decisions,events,enginePreference,bodyStyle,budget,requireAwd};
  }
  async function ask(stage,options,info={}) {
    if (decisions.length >= 7) throw Error("Decision limit reached.");
    const state = {stage,allowed:[...options,"stop"],bodyStyle,requireAwd,underUsd:budget===Number.MAX_SAFE_INTEGER?null:budget,...info};
    log("thinking",{stage});
    let decision;
    try { decision = await decide(structuredClone(state)); }
    catch (e) {
      // Preserve the receipts even when the provider fails midway.
      error=e.message || "No model response.";
      log("failure",{stage,error});
      return "stop";
    }
    if (!state.allowed.includes(decision?.action)) throw Error("Evidence or consent does not support this action.");
    decisions.push({state,decision});
    log("decision",{stage,decision});
    return decision.action;
  }
  async function audit(input,phase) {
    const session = auditSession(input,budget,bodyStyle,requireAwd);
    const options = {
      allow: (vins,retry) => {
        if (batches >= maxBatches) return false;
        if (phase==="listings" && !retry && ++listingBatches>2) return false;
        batches++;
        return true;
      },
      onBatch: (receipt,summary)=>log("batch",{phase,number:batches,size:receipt.vins.length,
        retry:receipt.retry,matched:summary.matched,total:summary.results.length})
    };
    let report = await session.run(send,options);
    if (retryMissing && report.summary.results.some(r=>r.status==="missing")) {
      report = await session.run(send,{...options,retry:true});
    }
    if (!await verifyReport(input,budget,report,bodyStyle,requireAwd)) throw Error("The audit receipts do not match this search.");
    if (report.summary.results.some(row=>row.status==="matched" && (mode==="demo" ? row.source!=="demo" :
      row.source!=="https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/"+row.vin+"?format=json"))) {
      throw Error("Unexpected source for this audit mode.");
    }
    reports.push({phase,report});
    return report.summary;
  }

  const dealer = await connect(url,consent.gallery,fetchPeer);
  peer = {brand:dealer.brand,base:dealer.base,tools:dealer.tools};
  const canAsk = allowDocuments && dealer.tools.includes("request_evidence");
  log("peer",{peer,canAsk});
  if (await ask("intent",["search"],{tools:peer.tools,preferredEngine:enginePreference?.manual?undefined:enginePreference?.label})==="stop") return finish("stopped");
  search = await dealer.search(sampleDealer?targetId:undefined,bodyStyle,requestedVehicle);
  const plan = targets(search,budget,bodyStyle,requireAwd);
  if (requestedVehicle) {
    const wanted=plan.cars.find(car=>(!targetId || targetId===car.id) &&
      ["year","make","model"].every(key=>String(car.claimed[key]).toUpperCase()===String(requestedVehicle[key]).toUpperCase()));
    if (!wanted) throw Error("No eligible "+(requireAwd?"AWD ":"")+"listing for the selected vehicle within these preferences. Check the dealer or enter a VIN directly.");
    targetId=wanted.id;
  }
  excluded = plan.excluded;
  log("inventory",{total:plan.cars.length,excluded:excluded.length,open:plan.open});
  const summary = await audit(search,"listings");
  rows = plan.cars.map((car,i)=>({car,audit:summary.results[i]}));
  focus=targetId ? rows.find(r=>r.car.id===targetId) : rows[0];
  if (targetId && !focus) throw Error("The selected listing is unavailable or outside the search criteria.");
  log("coverage",{summary,focus,rows,excluded});
  const qualifies=(row,car=focus?.car)=>matchesNeeds(row,car?.claimed?.drivetrain,requireAwd);
  // Badge evidence belongs to the selected car, never to an alternative.
  const canShortlist=row=>qualifies(row) && documents.every(({doc})=>
    doc.type!=="badge" || matchesNeeds(row,badgeLabel(doc.label),false));
  const options = row => canShortlist(row) ? ["shortlist","review"] : ["alternatives","review"];
  const initial = record(focus?.audit);
  // At a contradiction, first give the dealer a chance to resolve the identity.
  // The agent chooses the evidence. A stop is available at every stage.
  const allowed = focus && canAsk && photoKind ? [photoKind] : focus && canAsk && !qualifies(focus.audit)
    ? ["vin_photo","build_sheet"] : options(focus?.audit);
  let action = await ask("listing",allowed,{current:initial,documents:canAsk,requestedPhoto:photoKind});
  while (action==="vin_photo" || action==="build_sheet" || action==="badge_photo") {
    const requested=action;
    log("request",{requested});
    let doc;
    try { doc = await dealer.document(focus.car.id,requested,!!inspectPhoto); }
    catch { doc = {type:"unavailable"}; }
    if (doc.type==="photo") {
      log("reading");
      try {
        doc=await inspectPhoto(doc,focus.car);
        log("photo",{doc});
      } catch(e) {
        error=e.message || "Could not read the photo.";
        log("failure",{stage:"photo",error});
        return finish("error");
      }
    }
    documents.push({requested,doc});
    const vin = doc.type==="vin_photo" ? vinOf(doc.transcription) : null;
    const changed = Boolean(vin && !search.results.some(x=>vinOf(x.vin)===vin));
    const canVerify = changed && batches<maxBatches;
    log("document",{doc,changed,canVerify});
    const same=vin===focus.car.vin;
    const next = canVerify ? ["verify","alternatives"] : (same || doc.type==="badge") && canShortlist(focus.audit)
      ? ["shortlist","review"] : ["alternatives","review"];
    if (!photoKind && documents.length < 2) {
      const other = requested==="vin_photo" ? "build_sheet" : "vin_photo";
      if (doc.type!==other) next.push(other);
    }
    const badge=doc.type==="badge"?badgeLabel(doc.label):undefined;
    action = await ask("seller",next,{current:initial,requested:documents.map(d=>d.requested),received:doc.type,badge,newVin:changed,sameVin:same});
    if (action==="verify") {
      const approved = (await approveNew(vin,focus.car.vin))===true;
      log("permission",{approved,vin});
      if (!approved) {
        action = await ask("refused",["alternatives","review"],{current:initial});
        break;
      }
      const car = {...focus.car,vin};
      const nextSummary = await audit({results:[car],truncated:false},"correction");
      corrected = {car,audit:nextSummary.results[0]};
      log("correction",{corrected});
      action = await ask("correction",options(corrected.audit),{current:record(corrected.audit),newVinChecked:true});
    }
  }
  if (action==="shortlist") {
    const pick = corrected || focus;
    if (!canShortlist(pick?.audit)) throw Error("Insufficient vehicle evidence.");
    chosen = pick;
    return finish("shortlist");
  }
  if (action==="alternatives") {
    const eligible=r=>qualifies(r.audit,r.car);
    const alternatives = rows.filter(r=>r!==focus && r.audit.identity && (requireAwd?r.audit.comparison!=="conflict":eligible(r)))
      .sort((a,b)=>Number(eligible(b))-Number(eligible(a)) || a.car.askingPrice-b.car.askingPrice);
    const confirmed = alternatives.filter(eligible);
    const pool = (confirmed.length ? confirmed : alternatives).slice(0,7);
    log("alternatives",{total:alternatives.length,confirmed:confirmed.length,bodyStyle});
    if (!pool.length) return finish("pending");
    const candidates = pool.map((r,i)=>({number:i+1,price:r.car.askingPrice,...record(r.audit)}));
    action = await ask("alternative",candidates.map(x=>"choose_"+x.number),{candidates});
    if (action!=="stop") {
      chosen = pool[Number(action.split("_")[1])-1];
      return finish(eligible(chosen) ? "alternative" : "pending");
    }
  }
  return finish(action==="stop" ? "stopped" : "pending");
}
