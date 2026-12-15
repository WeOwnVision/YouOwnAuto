import { DynamicPeerResolver } from "../lib/dynamic-peer-resolver.js";

export function galleryRoot(input) {
  const url = new URL(input);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1","localhost"].includes(url.hostname))) {
    throw Error("Use HTTPS or a local dealer address.");
  }
  if (url.username || url.password || url.search || url.hash) throw Error("Use a dealer URL without credentials, parameters or a fragment.");
  return DynamicPeerResolver.parseTarget(url.href).baseUrl + "/";
}

export async function connect(input, allowed, fetchImpl=fetch) {
  const base = galleryRoot(input);
  if (!allowed) throw Error("Dealer access was not granted.");
  // No server-side fetch of arbitrary gallery URLs. Never import seller code.
  function local(path) {
    const url = new URL(path,base);
    if (!url.href.startsWith(base) || url.username || url.password || url.search || url.hash) {
      throw Error("Blocked a URL outside the approved dealer.");
    }
    return url.href;
  }
  const request = (url,options={}) => fetchImpl(local(url),{
    ...options, credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(10000)
  });
  const {ok,data} = await DynamicPeerResolver.fetchJson(base+"agent-manifest.json",request);
  if (!ok) throw Error("Could not read the dealer manifest. Check the URL and CORS settings.");
  const actions = data?.actions, endpoints = new Map();
  for (const name of ["search_listings","request_evidence"]) {
    if (Array.isArray(actions?.agentTools) && actions.agentTools.includes(name) &&
        typeof actions.read?.[name] === "string") endpoints.set(name,local(actions.read[name]));
  }
  if (!endpoints.has("search_listings")) throw Error("The dealer does not support listing searches.");
  const brand = typeof data.brand === "string" ? data.brand.slice(0,64) : new URL(base).hostname;
  async function read(name,args) {
    if (!endpoints.has(name)) throw Error("The dealer cannot provide documents.");
    const response = await request(endpoints.get(name),{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(args)
    });
    if (!response.ok) throw Error("No reply from the dealer.");
    const value = await response.json();
    if (value?.ok !== true) throw Error("Invalid dealer response.");
    return value;
  }
  return {
    base,brand,tools:[...endpoints.keys()],
    async search(sampleId,bodyStyle="SUV",vehicle) {
      const r = await read("search_listings",{bodyStyle,...(sampleId?{sampleId}:{}),...vehicle});
      if (!Array.isArray(r.results) || r.results.length>100) throw Error("Invalid listing results.");
      const ids = new Set();
      for (const car of r.results) {
        if (typeof car?.id!=="string" || !/^[\w-]{1,64}$/.test(car.id) || ids.has(car.id) || !car.claimed ||
            ![car.city,car.claimed.make,car.claimed.model].every(x=>typeof x==="string" && x.length<=64)) {
          throw Error("Invalid listing ID or vehicle description.");
        }
        ids.add(car.id);
      }
      return {truncated:r.truncated !== false, results:r.results};
    },
    async document(id,document,image=false) {
      const r = await read("request_evidence",image?{id,document,format:"image"}:{id,document});
      if (r.id !== id || !["vin_photo","badge","unavailable","build_sheet",...(image?["photo"]:[])].includes(r.type)) {
        throw Error("The document cannot be linked to the listing.");
      }
      if (r.type==="photo") return {type:r.type,sample:r.sample,image:r.image};
      if (r.type==="vin_photo") return {type:r.type,transcription:typeof r.transcription==="string"?r.transcription.slice(0,40):null};
      return {type:r.type};
    }
  };
}
