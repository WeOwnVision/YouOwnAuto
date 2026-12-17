import { OpenRouterConnect } from "../runtime/openrouter-connect.js";
import { anthropicHeaders } from "./anthropic.js";

export const providers=Object.freeze({
  xai:{label:"xAI (Grok)",baseUrl:"https://api.x.ai/v1",prefixes:["xai-"]},
  groq:{label:"Groq",baseUrl:"https://api.groq.com/openai/v1",prefixes:["gsk_"]},
  openai:{label:"OpenAI",baseUrl:"https://api.openai.com/v1"},
  gemini:{label:"Google Gemini",baseUrl:"https://generativelanguage.googleapis.com/v1beta/openai",prefixes:["AIza","AQ."]},
  anthropic:{label:"Anthropic (Claude)",baseUrl:"https://api.anthropic.com",prefixes:["sk-ant-"]},
  mistral:{label:"Mistral",baseUrl:"https://api.mistral.ai/v1"},
  deepseek:{label:"DeepSeek",baseUrl:"https://api.deepseek.com"},
  together:{label:"Together",baseUrl:"https://api.together.xyz/v1"},
  openrouter:{label:"OpenRouter",baseUrl:OpenRouterConnect.ROUTER,prefixes:["sk-or-"]},
  ollama:{label:"Ollama (local)",baseUrl:"http://localhost:11434/v1"},
  other:{label:"Other",baseUrl:""}
});

export function normalizeKey(value="") {
  const unquote=s=>s.trim().replace(/^(["'])(.*)\1$/,"$2").trim();
  const token=unquote(unquote(value).replace(/^Bearer\s+/i,""));
  if (value.trim() && (!token || /^Bearer$/i.test(token) || /^["']|["']$|[\s\p{Cc}\p{Cf}]/u.test(token)))
    throw Error("Check the API key format.");
  return token;
}

export function providerForKey(key) {
  return Object.keys(providers).find(id=>providers[id].prefixes?.some(prefix=>key.startsWith(prefix)));
}

export function isKeyModel(model,...keys) {
  if (typeof model!=="string") return false;
  const id=model.trim().replace(/^["']|["']$/g,"");
  return !!providerForKey(id) || /^(?:sk-|Bearer\s)/i.test(id) ||
    keys.some(key=>key && id.includes(key));
}

export function normalizeBaseUrl(value) {
  const invalid="Enter an HTTPS base URL without credentials, query or fragment. HTTP is allowed only on localhost or 127.0.0.1.";
  if (typeof value!=="string" || /[\\?#\s\p{Cc}]/u.test(value)) throw Error(invalid);
  const authority=value.match(/^https?:\/\/([^/]+)/i)?.[1];
  if (!authority || authority.includes("@")) throw Error(invalid);
  let url;
  try {url=new URL(value);} catch {throw Error(invalid);}
  if (url.protocol==="http:" && !/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(authority)) throw Error(invalid);
  const path=url.pathname.replace(/\/+$/,"").replace(/(?:\/+chat\/completions)+$/i,"").replace(/\/+$/,"");
  return url.origin+path;
}

export function checkKeyHost(baseUrl,key) {
  const token=normalizeKey(key);
  const id=providerForKey(token);
  if (id && new URL(baseUrl).origin!==new URL(providers[id].baseUrl).origin)
    throw Error("This key belongs to "+providers[id].label+". Check the provider and base URL.");
  return token;
}

export function isLocalProvider(baseUrl) {
  return !!baseUrl && ["localhost","127.0.0.1","[::1]"].includes(new URL(baseUrl).hostname);
}

// The same credential checks apply to model discovery and chat.
export function providerConnection(baseUrl,key="") {
  baseUrl=normalizeBaseUrl(baseUrl);
  const {origin}=new URL(baseUrl);
  const token=checkKeyHost(baseUrl,key);
  if (!token && !isLocalProvider(baseUrl)) throw Error("Enter your API key and model.");
  if (origin===providers.anthropic.baseUrl) {
    if (baseUrl!==origin && baseUrl!==origin+"/v1") throw Error("Use "+origin+" as the Anthropic base URL.");
    return {baseUrl:origin+"/v1",headers:anthropicHeaders(token),anthropic:true};
  }
  const headers={"Content-Type":"application/json"};
  if (token) headers.Authorization="Bearer "+token;
  return {baseUrl,headers};
}

async function fetchModelIds(baseUrl,headers={}) {
  try {
    const response=await fetch(baseUrl+"/models",{
      method:"GET",credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",
      signal:AbortSignal.timeout(8000),headers
    });
    if (!response.ok) return null;
    const {data}=await response.json();
    if (!Array.isArray(data)) return null;
    return new Set(data.map(row=>row?.id).filter(id=>typeof id==="string" && id.length>0));
  } catch {return null;}
}

export async function providerModels(baseUrl,key="") {
  const connection=providerConnection(baseUrl,key);
  const ids=await fetchModelIds(connection.baseUrl,connection.headers);
  const token=normalizeKey(key);
  if (!ids) return [];
  return [...ids].filter(id=>!isKeyModel(id,token)).sort((a,b)=>a.localeCompare(b,"en")).slice(0,200);
}

export function validateOpenRouterModel(id,token) {
  if (isKeyModel(id,token)) throw Error("Enter an OpenRouter model ID, not an API key.");
  if (typeof id!=="string" || id.length>120 || !/^[a-z0-9._-]+\/[a-z0-9._-]+(?::[a-z0-9._-]+)?$/.test(id))
    throw Error("Enter an OpenRouter model ID like vendor/model or vendor/model:free (up to 120 characters).");
  return id;
}

// Share the public request across turns, including concurrent checks and network failures.
let publicModels;
export function resetOpenRouterModelsForTest() {
  publicModels=undefined;
}

export async function checkOpenRouterModel(id) {
  validateOpenRouterModel(id);
  publicModels??=fetchModelIds(providers.openrouter.baseUrl);
  const ids=await publicModels;
  if (ids && !ids.has(id)) throw Error("OpenRouter has no model named "+id);
}
