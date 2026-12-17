import { validateProvider } from "./advisor.js";
import { checkKeyHost, isKeyModel, isLocalProvider, normalizeBaseUrl, normalizeKey, providerConnection, providerForKey, providerModels, providers } from "./providers.js";

export function setupGuideProvider($,storageKey,error,updatePrivacy,usedKeys=new Set()) {
  const select=$("guideProviderSelect"),base=$("guideBaseUrl"),key=$("guideCustomKey");
  const model=$("guideCustomModel"),list=$("guideModelSuggestions");
  let manual=false,boundKey="",keyOrigin="",addressChanged=false,suggestions;
  // Pin keys used or displaced by an origin change, without caching each typed prefix.
  const origins=new Map();
  for (const [id,provider] of Object.entries(providers)) select.append(new Option(provider.label,id));

  function currentBase() {
    try {return normalizeBaseUrl(base.value);} catch {return "";}
  }
  function identifyBase(url) {
    select.value=Object.keys(providers).find(id=>providers[id].baseUrl===url) || "other";
    key.placeholder=isLocalProvider(url)?"Optional for local models":"Your provider’s key";
  }
  try {
    const saved=JSON.parse(sessionStorage.getItem(storageKey));
    if (saved) {
      const settings=validateProvider(saved);
      base.value=settings.baseUrl;
      model.value=settings.model;
    }
  } catch {}
  identifyBase(currentBase());
  manual=!!base.value && select.value==="other";

  function invalidate() {
    suggestions=undefined;
    list.replaceChildren();
    error();
    const url=currentBase();
    identifyBase(url);
    if (url) {
      try {
        const token=normalizeKey(key.value);
        const origin=new URL(url).origin;
        if (boundKey && origin!==keyOrigin) origins.set(boundKey,keyOrigin);
        if (token && origins.has(token) && origins.get(token)!==origin) {
          key.value="";
          addressChanged=true;
        } else if (token) {
          boundKey=token;
          keyOrigin=origin;
          addressChanged=false;
          checkKeyHost(url,token);
        }
      } catch(e) {error(e.message);}
    }
    updatePrivacy();
  }
  select.onchange=()=>{
    manual=false;
    base.value=providers[select.value].baseUrl;
    invalidate();
  };
  base.oninput=()=>{
    manual=true;
    invalidate();
  };
  key.oninput=()=>{
    let token;
    try {token=normalizeKey(key.value);} catch {return invalidate();}
    const id=providerForKey(token);
    if (!manual && id) base.value=providers[id].baseUrl;
    addressChanged=false;
    invalidate();
  };

  function bindRequest(url,token) {
    if (addressChanged) return false;
    if (!token) return true;
    const origin=new URL(url).origin;
    if ((keyOrigin && keyOrigin!==origin) || (origins.has(token) && origins.get(token)!==origin)) return false;
    origins.set(token,origin);
    usedKeys.add(token);
    return true;
  }
  function rejectKeyModel(token) {
    if (!isKeyModel(model.value,token,...usedKeys)) return;
    model.value="";
    try {sessionStorage.removeItem(storageKey);} catch {}
    throw Error("Enter a model name. Keep the API key in its own field.");
  }
  model.oninput=()=>{
    error();
    try {rejectKeyModel(normalizeKey(key.value));} catch(e) {error(e.message);}
  };
  model.onfocus=async()=>{
    const url=currentBase();
    if (!url || suggestions) return;
    try {if (!bindRequest(url,normalizeKey(key.value))) return;} catch {return;}
    const request=suggestions=providerModels(url,key.value);
    try {
      const ids=await request;
      // A previous provider may finish after the key or address has changed.
      if (suggestions===request) list.replaceChildren(...ids.filter(id=>!isKeyModel(id,...usedKeys)).map(id=>new Option(id,id)));
    } catch { /* Missing or mismatched credentials. Manual model entry still works. */ }
  };

  function read() {
    if (!model.value) {
      model.focus();
      throw Error("Enter your API key and model to use your provider.");
    }
    const token=normalizeKey(key.value);
    rejectKeyModel(token);
    const custom=validateProvider({baseUrl:base.value,model:model.value},token);
    if (!bindRequest(custom.baseUrl,token)) {
      key.value="";addressChanged=false;invalidate();key.focus();
      throw Error("The provider address changed. Enter the API key for the new address.");
    }
    try {providerConnection(custom.baseUrl,token);} catch(e) {key.focus();throw e;}
    return {custom,key:token};
  }
  function setBusy(busy) {
    select.disabled=busy;
    base.readOnly=model.readOnly=key.readOnly=busy;
  }
  function host() {
    const url=currentBase();
    return url?" ("+new URL(url).host+")":"";
  }
  return {read,setBusy,host};
}
