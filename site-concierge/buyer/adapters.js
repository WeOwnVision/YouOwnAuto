import { approvedAudit } from "./networks.js";
import { carById, gallery, generatedVin, sampleBatch } from "./demo.js";
import { defaultModel,localDecision } from "./policy.js";
import { decideWithKey } from "./agent.js";
import { readWithKey } from "./vision.js";
import { checkResponse,modelUsage } from "./model-response.js";
import { normalizeKey, providerSupportsVision } from "./providers.js";

// Only the configured audit site receives VINs. Each batch uses a fresh request ID.
export async function sendLive(vins,signal,record) {
  if (vins.some(generatedVin)) throw Error("Example VINs are only available in Sample data.");
  const response=await approvedAudit({vins,signal,record});
  if (Array.isArray(response?.audits)) {
    response.audits=response.audits.filter(a=>a.ok || !/Could not reach|HTTP (429|5\d\d)/.test(a.reason));
  }
  return response;
}

export async function localConfig() {
  if (location.hostname!=="127.0.0.1" && location.hostname!=="localhost") return null;
  try {
    const r=await fetch("./api/buyer/config",{redirect:"error",signal:AbortSignal.timeout(2000)});
    if (r.ok) return await r.json();
  } catch { /* Local server integration is optional. */ }
  return null;
}

export function services({config,branch,model,key,custom,mode,url,targetId,photoKind,resolvePhoto,vehicle}) {
  async function hostedResult(response,fallback) {
    let data;
    try {
      data=checkResponse(await response.json(),[normalizeKey(key)]);
    } catch {
      throw Error(fallback);
    }
    if (!response.ok) throw Error(data?.error || fallback);
    if (data?.usage) data.usage=modelUsage(model,{cost:data.usage.cost,total_tokens:data.usage.tokens});
    return data;
  }
  const customVision=model==="custom" && !!custom?.baseUrl && !!custom?.model && providerSupportsVision(custom.baseUrl);
  const canReadPhoto=model===defaultModel || customVision;
  async function read(image) {
    if (!canReadPhoto) throw Error("Select a vision-capable model (such as Qwen 3.8 Flash or your own vision API) to read a photo.");
    if (!config?.vision) return readWithKey(image,key,customVision?custom:undefined);
    const r=await fetch("./api/buyer/photo",{method:"POST",redirect:"error",signal:AbortSignal.timeout(110000),
      headers:{"Content-Type":"application/json"},body:JSON.stringify({image})});
    return hostedResult(r,"Photo service unavailable.");
  }
  const decide = model==="local" ? localDecision : (model==="custom" || !config?.models)
    ? state=>decideWithKey(model,state,key,model==="custom"?custom:undefined)
    : async state=>{
      const r=await fetch("./api/buyer/decision",{method:"POST",redirect:"error",
        headers:{"Content-Type":"application/json"},body:JSON.stringify({model,state})});
      return hostedResult(r,"Model service unavailable.");
    };
  const bundled=!url && !config?.dealer;
  const fetchPeer=bundled ? async (address,options={})=>{
    const payload=gallery(new URL(address).pathname,options.body && JSON.parse(options.body));
    return payload ? Response.json(payload) : new Response(null,{status:404});
  } : fetch;
  const inspectPhoto=photoKind && canReadPhoto && resolvePhoto
    ? async (doc,car)=>read(await resolvePhoto(doc,car)) : undefined;
  const bodyStyle=(url?vehicle:carById.get(targetId))?.bodyStyle || "SUV";
  const {year,make,model:vehicleModel}=vehicle?.claimed || {};
  const requestedVehicle=url && vehicle?{year,make,model:vehicleModel}:undefined;
  return {model,mode,decide,fetchPeer,read,targetId,bodyStyle,requestedVehicle,sampleDealer:!url,
    allowDocuments:branch!=="c",photoKind,inspectPhoto,send:mode==="live"?sendLive:sampleBatch,
    url:url || (bundled?"https://example.invalid":config.dealer)+"/"+branch};
}
