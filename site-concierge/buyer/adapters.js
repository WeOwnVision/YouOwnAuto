import { ActionBridgeClient, sameOriginAsset } from "../runtime/action-transport.js";
import { ORIGINS } from "../lib/origins.config.js";
import { gallery, sampleBatch } from "./demo.js";
import { localDecision } from "./policy.js";
import { decideWithKey } from "./agent.js";

// Only the configured audit site receives VINs. Each batch uses a fresh request ID.
export async function sendLive(vins,signal) {
  const origin=ORIGINS.auditNodeOrigin;
  const r=await fetch(origin+"/agent-manifest.json",{credentials:"omit",redirect:"error",signal});
  if (!r.ok) throw Error("Audit site is unavailable.");
  const manifest=await r.json();
  if (!manifest.actions?.agentTools?.includes("batch_audit_vins")) throw Error("No VIN batch capability.");
  const url=sameOriginAsset(origin,manifest.actions.bridge);
  const bridge=new ActionBridgeClient(url,manifest.brand);
  const cancel=()=>bridge.dispose();
  signal.addEventListener("abort",cancel,{once:true});
  try {
    signal.throwIfAborted();
    await bridge.connect(false,signal);
    const catalog=await bridge.request("catalog");
    if (!catalog.some(a=>a.name==="batch_audit_vins" && a.effect==="read" && a.inputSchema?.properties?.scope?.enum?.includes("drivetrain"))) {
      throw Error("The audit site needs the drivetrain batch update.");
    }
    signal.throwIfAborted();
    const response=await bridge.request("execute",{
      name:"batch_audit_vins",requestId:crypto.randomUUID(),
      args:{scope:"drivetrain",items:vins.map(vin=>({vin,claimed:{drivetrain:"AWD"}}))}
    });
    // Timeouts can be retried. Explicit errors and ambiguous decodes remain visible.
    if (Array.isArray(response?.audits)) {
      response.audits=response.audits.filter(a=>a.ok || !/Could not reach|HTTP (429|5\d\d)/.test(a.reason));
    }
    return response;
  } finally {
    signal.removeEventListener("abort",cancel);
    bridge.dispose();
  }
}

export async function localConfig() {
  if (location.hostname!=="127.0.0.1" && location.hostname!=="localhost") return null;
  try {
    const r=await fetch("./api/buyer/config",{redirect:"error",signal:AbortSignal.timeout(2000)});
    if (r.ok) return await r.json();
  } catch { /* Local server integration is optional. */ }
  return null;
}

export function services({config,branch,model,key,mode,url}) {
  const decide = model==="local" ? localDecision : !config?.models
    ? state=>decideWithKey(model,state,key)
    : async state=>{
      const r=await fetch("./api/buyer/decision",{method:"POST",redirect:"error",
        headers:{"Content-Type":"application/json"},body:JSON.stringify({model,state})});
      if (!r.ok) throw Error((await r.json()).error || "Model service unavailable.");
      return r.json();
    };
  const bundled=!url && !config?.dealer;
  const fetchPeer=bundled ? async (address,options={})=>{
    const payload=gallery(new URL(address).pathname,options.body && JSON.parse(options.body));
    return payload ? Response.json(payload) : new Response(null,{status:404});
  } : fetch;
  return {model,mode,decide,fetchPeer,send:mode==="live"?sendLive:sampleBatch,
    url:url || (bundled?"https://example.invalid":config.dealer)+"/"+branch};
}
