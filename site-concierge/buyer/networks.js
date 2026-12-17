import { Engine } from "../runtime/engine.js";
import { ORIGINS } from "../lib/origins.config.js";
import { compareAwd,vinOf } from "../lib/vin-evidence.js";
import { askGuide,catalogLink } from "./advisor.js";
import { checkResponse } from "./model-response.js";

const main="carproof_concierge", peer="carproof_audit_node";
const base=new URL("../",import.meta.url).href;

const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
export const auditNotConfigured = "The public VIN audit site is not configured. Use Sample data for this demo.";

// A public build must never send a VIN or open a bridge to a visitor's local machine.
export function auditPeerAvailable(siteUrl=base, auditOrigin=ORIGINS.auditNodeOrigin) {
  try {
    const site=new URL(siteUrl), audit=new URL(auditOrigin);
    if (audit.origin!==auditOrigin || site.origin===audit.origin) return false;
    if (loopback.has(audit.hostname)) return loopback.has(site.hostname);
    return audit.protocol==="https:";
  } catch {
    return false;
  }
}


// A bounded runner for the guide. The published network determines available agents
// and website actions. Only the browser owns the approval, key and raw VINs.
async function runNetwork({question,answer,audit,signal,record=()=>{}}) {
  if (audit && !auditPeerAvailable(globalThis.location?.href ?? base)) throw Error(auditNotConfigured);
  const engine=new Engine({originUrl:base,sandboxWorkerUrl:new URL("runtime/sandbox-worker.js",base).href});
  let consent=false;
  engine.onConsent=info=>{
    const allow=!!audit && !consent && info.kind==="network" &&
      info.peerOrigin===new URL(ORIGINS.auditNodeOrigin).host && !signal?.aborted;
    consent=allow;
    return allow?"allow":"decline";
  };
  engine.agentRunner=async(ctx,agent,text,parent,chain,{buildToolTable,dispatchToolCall})=>{
    const name=ctx.network.name;
    const top=ctx.isTop && name===main && agent==="concierge_assistant";
    if (!top && !(consent && !ctx.isTop && name===peer && agent==="vin_audit_specialist" &&
        ctx.baseOrigin===ORIGINS.auditNodeOrigin)) throw Error("Unexpected CarProof network.");
    const spec=ctx.network.getAgentSpec(agent);
    const {toolByName}=await buildToolTable(ctx,spec,chain,parent);
    async function read(tool,args={}) {
      signal?.throwIfAborted();
      const entry=toolByName.get(tool);
      if (entry?.kind!=="website" || ctx.actions.entries.get(entry.ref)?.effect!=="read")
        throw Error("Missing published read action: "+tool);
      if (tool==="website_batch_audit_vins" &&
          !ctx.actions.entries.get(entry.ref).inputSchema?.properties?.scope?.enum?.includes("drivetrain"))
        throw Error("The audit site needs the drivetrain batch update.");
      // Record the name and completion only. Raw VINs and receipts stay out of the trace.
      const span=ctx.trace.start("tool",{parent,network:name,agent,tool});
      try {
        const receipt=await dispatchToolCall(ctx,entry,args,span,chain);
        signal?.throwIfAborted();
        if (receipt?.status!=="succeeded" || !receipt.result) throw Error("Read failed: "+tool);
        ctx.trace.end(span,{});
        return receipt.result;
      } catch (error) {ctx.trace.fail(span,error);throw error;}
    }
    if (!top) {
      const result=await read(audit.tool,audit.args);
      // The caller receives the actual result via this one-turn closure, never
      // via model text. Only a safe summary passes through runtime history.
      audit.result=result;
      return audit.tool==="website_batch_audit_vins"
        ?"Returned "+(result.audits?.length || 0)+" VIN audit results."
        :"Sample drivetrain comparison: "+result.comparison;
    }
    if (audit) {
      const remote=toolByName.get(peer);
      if (remote?.kind!=="remote" || remote.url!==ORIGINS.auditNodeNetworkUrl)
        throw Error("The published audit partner does not match the configured origin.");
      const response=await dispatchToolCall(ctx,remote,{request:question},parent,chain);
      if (!consent || !audit.result || !response?.text) {
        const failed=ctx.trace.events.find(e=>e.kind==="remote_call" && e.status==="error");
        const detail=failed?.error?.match(/Missing published read action: website_\w+|Read failed: website_\w+|Unexpected CarProof network\./)?.[0];
        throw Error(detail || "The audit network did not return a result.");
      }
      return response.text;
    }
    return answer(read,text);
  };
  engine.trace.addEventListener("event",({detail:ev})=>{
    if (ev.phase==="end" && ev.status==="ok" && ev.kind==="tool")
      record({network:ev.network,agent:ev.agent,tool:ev.tool,id:ev.id});
    if (ev.phase==="end" && ev.status==="ok" && ev.kind==="remote_call")
      record({network:ev.network,tool:ev.method,id:ev.id});
  });
  return engine.runTurn(question);
}

// Up to three synthetic sample listings of a suggested model: no or minor damage, newest and least driven first,
// inside the buyer's stated budget and AWD need. The code picks this read, not the model, so it
// adds no model call. A failed read leaves the card without listings instead of failing the reply.
async function sampleListings(read,car,preferences) {
  const args={make:car.make,model:car.model,maxDamage:"minor",sort:"recommended",limit:3};
  if (Number.isInteger(car.year) && car.year>=2000 && car.year<=2026) Object.assign(args,{minYear:car.year,maxYear:car.year});
  if (preferences?.maxUsd) args.maxPrice=preferences.maxUsd;
  if (preferences?.requireAwd) args.drivetrain="AWD";
  try {
    const found=await read("website_search_listings",args);
    if (!found?.ok) return null;
    const results=(found.results || []).map(({id,year,price,mileage,city,claimedDrivetrain,engine,mpg,damage,url})=>
      ({id,year,price,mileage,city,claimedDrivetrain,engine,mpg,damage,url}));
    // The same needs as filters of the Listings page, for its "See all" link.
    const filters={make:car.make,model:car.model,damage:"mild"};
    if (args.maxPrice) filters.price=String(args.maxPrice);
    if (args.drivetrain) filters.drive=args.drivetrain;
    if (args.minYear) filters.year=String(args.minYear);
    return {total:found.total,results,filters};
  } catch {
    return null;
  }
}

export async function guideTurn(input,config,key,record,usedKeys=[]) {
  let reply;
  const turn=await runNetwork({question:input.message || "Explain the attached vehicle check.",record,
    answer:async read=>{
      const state=await read("website_get_site_state");
      const selected=state.shownOnPage?.kind==="model"?state.shownOnPage.vehicle:null;
      const context=input.context || (selected?[selected.year,selected.make,selected.model].filter(Boolean).join(" "):"");
      reply=checkResponse(await askGuide({...input,context,catalog:state.modelCatalog?.date},config,key),usedKeys);
      for (const car of reply.cars) {
        car.catalogMatch=false;
        // The catalog name behind the chat model's wording ("Mustang GT" is the Mustang).
        const info=car.model.length>40 || car.make.length>40?null:catalogLink(car);
        if (!info) continue;
        const rows=await read("website_search_models",{make:info.make,query:info.model,...(info.year?{year:info.year}:{})});
        const normalize=s=>s.toLowerCase().replace(/[\s-]/g,"");
        car.catalogMatch=!!rows.ok && rows.models.some(row=>normalize(row.model)===normalize(info.model));
        if (car.catalogMatch) car.listings=await sampleListings(read,{...car,make:info.make,model:info.model,year:info.year},reply.preferences || input.preferences);
      }
      return reply.message;
    }});
  if (!reply || !turn.text) throw Error("No response from YourOwnAuto Guide.");
  return checkResponse({...reply,message:turn.text},usedKeys);
}

// Called only after the exact lookup shown to the user was approved.
// Demo records stay in the browser. Only their drivetrain label goes to the peer.
export async function approvedAudit({vins,drive,signal,record}) {
  const live=Array.isArray(vins);
  if (live && (!vins.length || vins.length>5 || vins.some(v=>!vinOf(v)))) throw Error("Invalid VIN batch.");
  if (!live && typeof drive!=="string") throw Error("Missing sample drivetrain.");
  const audit=live?{tool:"website_batch_audit_vins",args:{
    scope:"drivetrain",items:vins.map(vin=>({vin,claimed:{drivetrain:"AWD"}}))
  }}:{tool:"website_compare_drivetrain",args:{drive}};
  const question=live?"Check the approved VIN batch for AWD.":"Check the sample drivetrain label for AWD.";
  await runNetwork({question,audit,signal,record});
  if (!live && (audit.result.source!=="label" || audit.result.comparison!==compareAwd(drive)))
    throw Error("The sample drivetrain comparison disagrees with the local check.");
  return audit.result;
}
