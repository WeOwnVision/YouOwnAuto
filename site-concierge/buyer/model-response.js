import { OpenRouterConnect } from "../runtime/openrouter-connect.js";
import { backupModels,defaultModel,freeModel,models } from "./policy.js";

// Gemma's free endpoint accepts the JSON prompt but no structured output or reasoning options.
// It is often rate-limited by its provider, so OpenRouter gets free models to fall back on.
export function openRouterOptions(model) {
  if (model===freeModel) return OpenRouterConnect.fallbackFields(model,OpenRouterConnect.ROUTER);
  return {response_format:{type:"json_object"},reasoning:model===defaultModel?{enabled:false}:{effort:"low"}};
}

// The backup's name when it answered in place of the free model, otherwise "".
export function backupLabel(requested,answered) {
  return requested===freeModel && Object.hasOwn(backupModels,answered)?backupModels[answered]:"";
}

// True when a model's provider was full, not the visitor's own quota. The reply's text is never shown.
export async function providerBusy(response) {
  if (response.status!==429) return false;
  const reply=await response.json().catch(()=>null);
  return !!reply?.error?.metadata?.provider_name;
}

export function openRouterError(status,model,busy=false) {
  if (status===402) return Error("This model needs OpenRouter credits. Pick Gemma 4 31B (free) or add credits.");
  if (status===429 && model===freeModel && busy)
    return Error("The free models are busy right now. Try again in a minute or pick another provider.");
  if (status===429 && model===freeModel)
    return Error("The free model allows about 20 requests a minute and 50 a day. Wait a moment or add your own key.");
  if (status===429) return Error("OpenRouter rate limit reached. Wait a moment and try again.");
  if (status===404) return Error("OpenRouter model not found: "+model+".");
  return Error((models[model] ?? model)+" is unavailable (HTTP "+status+").");
}

export function modelUsage(model,usage) {
  const cost=usage?.cost,tokens=usage?.total_tokens;
  return {model,cost:Number.isFinite(cost) && cost>=0?cost:null,
    tokens:Number.isSafeInteger(tokens) && tokens>=0?tokens:null};
}

// Inspect decoded strings before they are truncated, displayed or used by tools.
export function checkResponse(value,keys) {
  if (typeof value==="string") {
    for (const key of keys) if (key && key.length>=6 && value.includes(key)) throw Error("Unexpected credentials in response.");
  } else if (value && typeof value==="object") {
    for (const part of Object.values(value)) checkResponse(part,keys);
  }
  return value;
}

export function parseModelJson(content,token="") {
  try {
    const json=content.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i,"$1");
    return checkResponse(JSON.parse(json),[token]);
  } catch {
    throw Error("The model did not return a valid JSON response.");
  }
}
