export const prompt = "I would drive three hours to see the Rogue in Cleveland. AWD is essential. If you cannot verify it, find another SUV under $22,000.";
export const budget = 22000;
export const defaultModel = "qwen/qwen3.8-flash";
export const models = {
  "openai/gpt-6-luna":"GPT-6 Luna",
  "meta/muse-ember-1.1:free":"Muse Ember 1.1",
  "anthropic/claude-haiku-5.5":"Claude Haiku 5.5",
  [defaultModel]:"Qwen 3.8 Flash"
};

// The local demo uses these explicit rules. API errors never switch to this policy.
export function localDecision({allowed,candidates}) {
  const options = [
    ["search","Compare seller AWD claims for SUVs below the budget."],
    ["shortlist","The VIN record matches the vehicle and explicitly lists AWD."],
    ["verify","The VIN differs from the listing. Request consent to check the new number."],
    ["vin_photo","Compare the number on the vehicle with the one on the listing."],
    ["alternatives","The Rogue lacks AWD evidence. Compare the remaining SUVs."],
    [candidates?.length ? "choose_1" : "", "Consider the lowest price among the best supported candidates."],
    ["review","Request additional evidence tied to this vehicle."],
    ["stop","There is no reliable choice yet."]
  ];
  const [action,reason] = options.find(([key])=>allowed.includes(key));
  return {action,reason,required:["AWD","SUV","budget"],flexible:["model","city"]};
}
