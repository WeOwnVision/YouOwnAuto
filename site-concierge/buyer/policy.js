import { OpenRouterConnect } from "../runtime/openrouter-connect.js";

export const prompt = "Check the selected vehicle before I travel. AWD is essential. If you cannot verify it, find another SUV under $22,000.";
export const budget = 22000;
export const defaultModel = "qwen/qwen3.8-flash";
export const openRouterChatUrl = OpenRouterConnect.ROUTER+"/chat/completions";
export const freeModel = OpenRouterConnect.MODEL;
// OpenRouter answers with one of these when the free model is busy. They are not in the picker.
export const backupModels = {
  "nvidia/nemotron-3.5-super-vl:free":"Nemotron 3.5 Super VL (free)",
  "nvidia/nemotron-3.5-lightning:free":"Nemotron 3.5 Lightning (free)"
};
export const models = {
  "openai/gpt-6-luna":"GPT-6 Luna",
  "meta/muse-ember-1.1":"Muse Ember 1.1",
  "anthropic/claude-haiku-5.5":"Claude Haiku 5.5",
  [defaultModel]:"Qwen 3.8 Flash",
  [freeModel]:"Gemma 4 31B (free)"
};

// The local demo uses these explicit rules. API errors never switch to this policy.
export function localDecision({allowed,candidates,bodyStyle="SUV",requireAwd=true,underUsd=budget}) {
  const options = [
    ["search","Compare listings against the buyer’s preferences."],
    ["shortlist",requireAwd?"The VIN record matches the vehicle and explicitly lists AWD.":"The vehicle identity matches the VIN record."],
    ["verify","The VIN differs from the listing. Request consent to check the new number."],
    ["vin_photo","Compare the number on the vehicle with the one on the listing."],
    ["badge_photo","Request a clear picture of the drivetrain badge."],
    ["alternatives","The vehicle lacks AWD evidence. Compare the remaining vehicles."],
    [candidates?.length ? "choose_1" : "", "Consider the lowest price among the best supported candidates."],
    ["review","Request additional evidence tied to this vehicle."],
    ["stop","There is no reliable choice yet."]
  ];
  const [action,reason] = options.find(([key])=>allowed.includes(key));
  return {action,reason,required:[requireAwd && "AWD",bodyStyle,underUsd && "budget"].filter(Boolean),flexible:["model","city"]};
}
