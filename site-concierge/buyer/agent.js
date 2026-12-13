import { models, prompt } from "./policy.js";

export function decisionMessages(state) {
  return [
    {role:"system",content:`You are CarProof's buyer agent. Return JSON only. Return action, reason (one short sentence in English), and on the intent turn required and flexible (short lists of buyer priorities).
Choose ONE exact allowed action. Never invent a VIN or an observation.
search opens the dealer inventory. At listing stage no document has been requested yet. A typo could explain a conflict. Prioritize evidence that shows the VIN directly on the vehicle. vin_photo asks for that image. build_sheet asks for a VIN-linked factory document.
verify asks the buyer for permission to decode a different VIN. If newVin is true, that number has not been checked yet. Use the new result instead of the old one after verification.
shortlist needs matching identity and explicit AWD. 4x2 contradicts AWD. A badge or 4WD category alone cannot establish AWD. If the main choice is unresolved use the buyer's fallback. alternatives compares other vehicles. choose_N selects candidate number N for investigation. For unclear candidates state that proof is still needed.
review pauses for human review. stop ends all research, including alternatives. Do not end early if useful evidence is available.`},
    {role:"user",content: JSON.stringify({request:prompt,...state})}
  ];
}

export function parseDecision(content, state) {
  const parsed=JSON.parse(content);
  if (!state.allowed.includes(parsed?.action) || typeof parsed.reason!=="string" || !parsed.reason.trim()) {
    throw Error("The model did not return an allowed decision.");
  }
  const list = items=>Array.isArray(items) ? items.filter(x=>typeof x==="string").slice(0,5) : [];
  return {action:parsed.action,reason:parsed.reason.slice(0,320),
    required:list(parsed.required),flexible:list(parsed.flexible)};
}

// Optional direct BYOK for static deployments. The key is never stored or included in receipts.
export async function decideWithKey(model, state, key) {
  if (!Object.hasOwn(models,model) || !key) throw Error("Check your model and OpenRouter key.");
  const response=await fetch("https://openrouter.ai/api/v1/chat/completions",{
    method:"POST",redirect:"error",credentials:"omit",referrerPolicy:"no-referrer",
    signal:AbortSignal.timeout(45000),
    headers:{"Content-Type":"application/json","Authorization":"Bearer "+key},
    body:JSON.stringify({model,messages:decisionMessages(state),max_tokens:4096,
      response_format:{type:"json_object"},reasoning:model.startsWith("qwen/")?{enabled:false}:{effort:"low"}})
  });
  if (!response.ok) throw Error("OpenRouter HTTP "+response.status);
  const r=await response.json();
  return {...parseDecision(r.choices?.[0]?.message?.content,state),
    usage:{model:r.model,cost:r.usage?.cost??null,tokens:r.usage?.total_tokens??null}};
}
