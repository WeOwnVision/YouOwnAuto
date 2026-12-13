import { auditSession, targets, supported, verifyReport, vinOf } from "../lib/vin-evidence.js";
import { connect } from "./peer.js";
import { budget,models } from "./policy.js";

const evidence = row => !row ? "absent" : row.status !== "matched" ? row.status :
  !row.identity ? "identity_mismatch" : row.comparison;
function record(row) {
  const drive = row?.drive?.split("/")[0];
  return {awd:evidence(row), identity:row?.identity===true,
    drive:["AWD","4WD","4x2","FWD","RWD"].includes(drive) ? drive : null};
}

export async function investigate({
  url, consent, mode, model, decide, send, approveNew=()=>false, emit=()=>{},
  retryMissing=false, maxBatches=3, fetchPeer=fetch
}) {
  if (!consent?.gallery || !consent.listingVins || (model !== "local" && !consent.model)) throw Error("Permission is required.");
  if (!["demo","live"].includes(mode) || !(model==="local" || Object.hasOwn(models,model))) throw Error("Unknown mode.");
  if (!Number.isInteger(maxBatches) || maxBatches<0 || maxBatches>4) throw Error("Invalid request limit.");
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
    return {mode,model,status,error,chosen,focus,corrected,rows,excluded,peer,search,documents,reports,decisions,events};
  }
  async function ask(stage,options,info={}) {
    if (decisions.length >= 7) throw Error("Decision limit reached.");
    const state = {stage,allowed:[...options,"stop"],...info};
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
    const session = auditSession(input,budget);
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
    if (!await verifyReport(input,budget,report)) throw Error("The audit receipts do not match this search.");
    if (report.summary.results.some(row=>row.status==="matched" && (mode==="demo" ? row.source!=="demo" :
      row.source!=="https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/"+row.vin+"?format=json"))) {
      throw Error("Unexpected source for this audit mode.");
    }
    reports.push({phase,report});
    return report.summary;
  }

  const dealer = await connect(url,consent.gallery,fetchPeer);
  peer = {brand:dealer.brand,base:dealer.base,tools:dealer.tools};
  const canAsk = dealer.tools.includes("request_evidence");
  log("peer",{peer,canAsk});
  if (await ask("intent",["search"],{tools:peer.tools})==="stop") return finish("stopped");
  search = await dealer.search();
  const plan = targets(search,budget);
  excluded = plan.excluded;
  log("inventory",{total:plan.cars.length,excluded:excluded.length,open:plan.open});
  const summary = await audit(search,"listings");
  rows = plan.cars.map((car,i)=>({car,audit:summary.results[i]}));
  const matches = rows.filter(({car})=>/^cleveland(?:,|$)/i.test(car.city) &&
    /^nissan$/i.test(car.claimed.make) && /^rogue$/i.test(car.claimed.model));
  if (matches.length===1) focus=matches[0];
  log("coverage",{summary,focus,rows,excluded});
  const options = row => supported(row) ? ["shortlist","review"] : ["alternatives","review"];
  const initial = record(focus?.audit);
  // At a contradiction, first give the dealer a chance to resolve the identity.
  // The agent chooses the evidence. A stop is available at every stage.
  const allowed = focus && canAsk && !supported(focus.audit)
    ? ["vin_photo","build_sheet"] : options(focus?.audit);
  let action = await ask("listing",allowed,{current:initial,documents:canAsk});
  while (action==="vin_photo" || action==="build_sheet") {
    const requested=action;
    log("request",{requested});
    let doc;
    try { doc = await dealer.document(focus.car.id,requested); }
    catch { doc = {type:"unavailable"}; }
    documents.push({requested,doc});
    const vin = doc.type==="vin_photo" ? vinOf(doc.transcription) : null;
    const changed = Boolean(vin && !search.results.some(x=>vinOf(x.vin)===vin));
    const canVerify = changed && batches<maxBatches;
    log("document",{doc,changed,canVerify});
    const next = canVerify ? ["verify","alternatives"] : ["alternatives","review"];
    if (documents.length < 2) {
      const other = requested==="vin_photo" ? "build_sheet" : "vin_photo";
      if (doc.type!==other) next.push(other);
    }
    action = await ask("seller",next,{current:initial,requested:documents.map(d=>d.requested),received:doc.type,newVin:changed});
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
    if (!supported(pick?.audit)) throw Error("Insufficient AWD evidence.");
    chosen = pick;
    return finish("shortlist");
  }
  if (action==="alternatives") {
    const alternatives = rows.filter(r=>r!==focus && r.audit.identity && r.audit.comparison!=="conflict")
      .sort((a,b)=>Number(supported(b.audit))-Number(supported(a.audit)) || a.car.askingPrice-b.car.askingPrice);
    const confirmed = alternatives.filter(r=>supported(r.audit));
    const pool = (confirmed.length ? confirmed : alternatives).slice(0,7);
    log("alternatives",{total:alternatives.length,confirmed:confirmed.length});
    if (!pool.length) return finish("pending");
    const candidates = pool.map((r,i)=>({number:i+1,price:r.car.askingPrice,...record(r.audit)}));
    action = await ask("alternative",candidates.map(x=>"choose_"+x.number),{candidates});
    if (action!=="stop") {
      chosen = pool[Number(action.split("_")[1])-1];
      return finish(supported(chosen.audit) ? "alternative" : "pending");
    }
  }
  return finish(action==="stop" ? "stopped" : "pending");
}
