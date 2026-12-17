export function anthropicHeaders(token) {
  return {
    "Content-Type":"application/json",
    "x-api-key":token,
    "anthropic-version":"2023-06-01",
    "anthropic-dangerous-direct-browser-access":"true"
  };
}

export function anthropicBody(model,[system,...messages]) {
  return {model,max_tokens:4096,system:system.content,messages};
}

export function anthropicText(data) {
  return data.content.filter(part=>part.type==="text").map(part=>part.text).join("");
}

export async function anthropicError(response) {
  const {status}=response;
  if (status===401) return Error("Check your Anthropic API key.");
  if (status===404) return Error("Anthropic model not found. Check the model ID.");
  if (status===429) return Error("Anthropic rate limit reached. Wait a moment and try again.");
  // Only use the error type. A provider's message may echo credentials.
  if (status===529 || ["overloaded","overloaded_error"].includes((await response.json().catch(()=>null))?.error?.type))
    return Error("Anthropic is overloaded. Please try again later.");
  return Error("Anthropic is unavailable (HTTP "+status+").");
}
