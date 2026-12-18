import { validateProvider } from "./advisor.js";
import {
  checkKeyHost,
  isKeyModel,
  isLocalProvider,
  normalizeBaseUrl,
  normalizeKey,
  providerConnection,
  providerForKey,
  providerModels,
  providerSupportsVision,
  providers,
} from "./providers.js";

const genericSkProviders=new Set(["deepseek","mistral","together","other"]);

export function createProviderWidget({
  select,
  base,
  key,
  model,
  list,
  storageKey,
  error=()=>{},
  onUpdate=()=>{},
  usedKeys=new Set(),
  autoDefaultModel=false,
}) {
  const keyStorageKey=storageKey+".key";
  let manual=false,boundKey="",keyOrigin="",addressChanged=false,suggestions,lastAutoModel="";
  // Pin keys used on submit or displaced by an origin change, without caching typed prefixes.
  const origins=new Map();

  select.replaceChildren?.(...Object.entries(providers).map(([id,provider])=>new Option(provider.label,id)));
  if (!select.replaceChildren) {
    for (const [id,provider] of Object.entries(providers)) select.append(new Option(provider.label,id));
  }

  function currentBase() {
    try {return normalizeBaseUrl(base.value);} catch {return "";}
  }
  function identifyBase(url) {
    select.value=Object.keys(providers).find(id=>providers[id].baseUrl===url) || "other";
    key.placeholder=isLocalProvider(url)?"Optional (leave blank for local)":"Your provider’s key";
  }
  function persistKey(token) {
    try {token?sessionStorage.setItem(keyStorageKey,token):sessionStorage.removeItem(keyStorageKey);} catch {}
  }
  function persistProvider(url,modelId) {
    try {
      if (url) sessionStorage.setItem(storageKey,JSON.stringify({baseUrl:url,model:modelId || ""}));
      else sessionStorage.removeItem(storageKey);
    } catch {}
  }
  function maybeFillDefaultModel(id) {
    if (!autoDefaultModel) return;
    const next=providers[id]?.defaultModel || "";
    if (!model.value || model.value===lastAutoModel) {
      model.value=next;
      lastAutoModel=next;
    }
  }

  try {
    const saved=JSON.parse(sessionStorage.getItem(storageKey));
    if (saved?.baseUrl) {
      base.value=normalizeBaseUrl(saved.baseUrl);
      if (saved.model) model.value=validateProvider(saved).model;
    }
  } catch {}
  try {
    const savedKey=sessionStorage.getItem(keyStorageKey);
    if (savedKey) key.value=normalizeKey(savedKey);
  } catch {}
  identifyBase(currentBase());
  manual=!!base.value && select.value==="other";
  if (currentBase() && key.value) {
    try {
      const token=normalizeKey(key.value);
      checkKeyHost(currentBase(),token);
      boundKey=token;
      keyOrigin=new URL(currentBase()).origin;
    } catch {
      key.value="";
      persistKey("");
    }
  }

  function invalidate() {
    suggestions=undefined;
    list?.replaceChildren();
    error();
    const url=currentBase();
    identifyBase(url);
    if (url) {
      try {
        const token=normalizeKey(key.value);
        const origin=new URL(url).origin;
        if (boundKey && origin!==keyOrigin) {
          origins.set(boundKey,keyOrigin);
          persistKey("");
        }
        if (token && origins.has(token) && origins.get(token)!==origin) {
          key.value="";
          persistKey("");
          addressChanged=true;
        } else if (token) {
          boundKey=token;
          keyOrigin=origin;
          addressChanged=false;
          checkKeyHost(url,token);
          persistKey(token);
        } else {
          persistKey("");
        }
      } catch(e) {error(e.message);}
    } else if (!key.value) {
      persistKey("");
    }
    onUpdate();
  }

  select.onchange=()=>{
    manual=false;
    const id=select.value;
    base.value=providers[id].baseUrl;
    maybeFillDefaultModel(id);
    persistProvider(currentBase(),model.value);
    invalidate();
  };
  base.oninput=()=>{
    const url=currentBase();
    identifyBase(url);
    manual=!!url && select.value==="other";
    persistProvider(url,model.value);
    invalidate();
  };
  key.oninput=()=>{
    let token;
    try {token=normalizeKey(key.value);} catch {return invalidate();}
    if (!token) {
      boundKey="";
      keyOrigin="";
      addressChanged=false;
      persistKey("");
      return invalidate();
    }
    const strictId=providerForKey(token,{strict:true});
    const looseId=!strictId && !manual && !genericSkProviders.has(select.value)?providerForKey(token):null;
    const matchedId=strictId || looseId;
    if (matchedId && providers[matchedId]?.baseUrl) {
      const nextOrigin=new URL(providers[matchedId].baseUrl).origin;
      // Only auto-switch when we are not already locked to another origin for this exact key,
      // or when an unambiguous vendor key replaces an old preset/custom URL.
      if (!origins.has(token) || origins.get(token)===nextOrigin) {
        if (strictId) manual=false;
        base.value=providers[matchedId].baseUrl;
        identifyBase(currentBase());
        maybeFillDefaultModel(matchedId);
        keyOrigin=nextOrigin;
        boundKey=token;
        persistProvider(currentBase(),model.value);
      }
    }
    addressChanged=false;
    invalidate();
  };

  function canDiscover(url,token) {
    if (addressChanged) return false;
    if (!token) return true;
    const origin=new URL(url).origin;
    if ((keyOrigin && keyOrigin!==origin) || (origins.has(token) && origins.get(token)!==origin)) return false;
    return true;
  }
  function bindSubmit(url,token) {
    if (!canDiscover(url,token)) return false;
    if (!token) return true;
    const origin=new URL(url).origin;
    origins.set(token,origin);
    if (token.length>=6) usedKeys.add(token);
    boundKey=token;
    keyOrigin=origin;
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
    try {
      rejectKeyModel(normalizeKey(key.value));
      persistProvider(currentBase(),model.value);
    } catch(e) {error(e.message);}
  };
  model.onfocus=async()=>{
    const url=currentBase();
    if (!url || suggestions || !list) return;
    try {
      const token=normalizeKey(key.value);
      if (!canDiscover(url,token)) return;
      providerConnection(url,token);
    } catch {return;}
    const request=suggestions=providerModels(url,key.value);
    try {
      const ids=await request;
      if (suggestions===request) list.replaceChildren(...ids.filter(id=>!isKeyModel(id,...usedKeys)).map(id=>new Option(id,id)));
    } catch { /* Missing or mismatched credentials. Manual model entry still works. */ }
  };

  function loadSetup({baseUrl="",model:savedModel="",key:savedKey=""}={}, {persist=false}={}) {
    let url="";
    try {url=normalizeBaseUrl(baseUrl);} catch {return false;}
    base.value=url;
    identifyBase(url);
    manual=!!url && select.value==="other";
    if (savedModel) model.value=savedModel;
    else maybeFillDefaultModel(select.value);
    let token="";
    try {token=normalizeKey(savedKey);} catch {token="";}
    key.value=token;
    boundKey=token;
    keyOrigin=url?new URL(url).origin:"";
    addressChanged=false;
    suggestions=undefined;
    list?.replaceChildren();
    if (persist) {
      persistProvider(url,model.value);
      persistKey(token);
    }
    onUpdate();
    return true;
  }

  function clearKey() {
    key.value="";
    boundKey="";
    keyOrigin="";
    addressChanged=false;
    persistKey("");
    invalidate();
  }

  function read() {
    if (!model.value) {
      model.focus();
      throw Error("Enter your API key and model to use your provider.");
    }
    const token=normalizeKey(key.value);
    rejectKeyModel(token);
    const custom=validateProvider({baseUrl:base.value,model:model.value},token);
    if (!bindSubmit(custom.baseUrl,token)) {
      key.value="";persistKey("");addressChanged=false;invalidate();key.focus();
      throw Error("The provider address changed. Enter the API key for the new address.");
    }
    try {providerConnection(custom.baseUrl,token);} catch(e) {key.focus();throw e;}
    persistProvider(custom.baseUrl,custom.model);
    persistKey(token);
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
  function supportsVision() {
    const url=currentBase();
    return !!url && providerSupportsVision(url);
  }
  function hasSavedConfig() {
    return !!currentBase() && !!model.value;
  }
  return {
    read,
    host,
    setBusy,
    loadSetup,
    clearKey,
    currentBase,
    supportsVision,
    hasSavedConfig,
    providerId:()=>select.value,
    currentKey:()=>{try{return normalizeKey(key.value);}catch{return "";}},
    currentModel:()=>model.value.trim(),
  };
}
