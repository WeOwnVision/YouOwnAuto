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
  const profilesStorageKey=storageKey+".profiles";
  const profileKeysStorageKey=storageKey+".profileKeys";
  const historyStorageKey=storageKey+".history";
  let manual=false,boundKey="",keyOrigin="",addressChanged=false,suggestions,lastAutoModel="",switchingProvider=false;
  // Pin keys used on submit or displaced by an origin change, without caching typed prefixes.
  const origins=new Map();

  function readMap(k) {
    try {
      const parsed=JSON.parse(sessionStorage.getItem(k) || "{}");
      return parsed && typeof parsed==="object" && !Array.isArray(parsed)?parsed:{};
    } catch {return {};}
  }
  function writeMap(k,value) {
    try {
      if (value && Object.keys(value).length) sessionStorage.setItem(k,JSON.stringify(value));
      else sessionStorage.removeItem(k);
    } catch {}
  }
  function saveProfile(id,url,modelId) {
    if (!id) return;
    const profiles=readMap(profilesStorageKey);
    if (url || modelId) profiles[id]={baseUrl:url || "",model:modelId || ""};
    else delete profiles[id];
    writeMap(profilesStorageKey,profiles);
  }
  function saveProfileKey(id,origin,token) {
    if (!id) return;
    const saved=readMap(profileKeysStorageKey);
    if (origin && token) saved[id]={origin,key:token};
    else delete saved[id];
    writeMap(profileKeysStorageKey,saved);
  }
  function dropProfileKeysForToken(token) {
    if (!token) return;
    const saved=readMap(profileKeysStorageKey);
    let changed=false;
    for (const [id,entry] of Object.entries(saved)) {
      if (entry?.key===token) {delete saved[id];changed=true;}
    }
    if (changed) writeMap(profileKeysStorageKey,saved);
  }
  function recentModelsFor(id,token="") {
    const history=readMap(historyStorageKey);
    const items=Array.isArray(history[id])?history[id]:[];
    return items.filter(m=>typeof m==="string" && m && !isKeyModel(m,token,...usedKeys));
  }
  function recordRecentModel(id,modelId,token="") {
    if (!id || !modelId || isKeyModel(modelId,token,...usedKeys)) return;
    const history=readMap(historyStorageKey);
    const prev=Array.isArray(history[id])?history[id]:[];
    history[id]=[modelId,...prev.filter(x=>x!==modelId)].slice(0,10);
    writeMap(historyStorageKey,history);
  }
  function renderModelList(apiIds=[]) {
    if (!list) return;
    const token=key.value.trim();
    const recent=recentModelsFor(select.value,token);
    const seen=new Set(recent);
    const merged=[...recent,...apiIds.filter(id=>!seen.has(id) && !isKeyModel(id,token,...usedKeys))];
    list.replaceChildren(...merged.map(id=>new Option(id,id)));
  }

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
    const url=currentBase();
    const origin=url?new URL(url).origin:"";
    saveProfileKey(select.value,origin,token);
  }
  function persistProvider(url,modelId) {
    try {
      if (url) sessionStorage.setItem(storageKey,JSON.stringify({baseUrl:url,model:modelId || ""}));
      else sessionStorage.removeItem(storageKey);
    } catch {}
    saveProfile(select.value,url,modelId);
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
    renderModelList([]);
    error();
    const url=currentBase();
    identifyBase(url);
    if (url) {
      try {
        const token=normalizeKey(key.value);
        const origin=new URL(url).origin;
        if (boundKey && origin!==keyOrigin) {
          origins.set(boundKey,keyOrigin);
          if (!switchingProvider) {
            dropProfileKeysForToken(boundKey);
            saveProfileKey(select.value,"","");
          }
          try {sessionStorage.removeItem(keyStorageKey);} catch {}
        }
        if (token && origins.has(token) && origins.get(token)!==origin) {
          dropProfileKeysForToken(token);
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
    switchingProvider=true;
    const id=select.value;
    const savedProfile=readMap(profilesStorageKey)[id];
    const savedKeyEntry=readMap(profileKeysStorageKey)[id];
    const nextUrl=savedProfile?.baseUrl || providers[id].baseUrl;
    base.value=nextUrl;
    if (savedProfile?.model) {
      model.value=savedProfile.model;
      lastAutoModel="";
    } else {
      model.value="";
      lastAutoModel="";
      maybeFillDefaultModel(id);
    }
    let nextOrigin="";
    try {nextOrigin=nextUrl?new URL(normalizeBaseUrl(nextUrl)).origin:"";} catch {}
    if (savedKeyEntry && (savedKeyEntry.key || savedProfile)) {
      const k=savedKeyEntry.key || "";
      if (!k || (nextOrigin && savedKeyEntry.origin===nextOrigin && (!origins.has(k) || origins.get(k)===nextOrigin))) {
        key.value=k;
        boundKey=k;
        keyOrigin=nextOrigin;
        addressChanged=false;
      }
    } else if (savedProfile && (!key.value || isLocalProvider(nextUrl))) {
      if (boundKey && keyOrigin) origins.set(boundKey,keyOrigin);
      key.value="";
      boundKey="";
      keyOrigin=nextOrigin;
      addressChanged=false;
    }
    persistProvider(currentBase(),model.value);
    invalidate();
    switchingProvider=false;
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
    renderModelList([]);
    try {
      const token=normalizeKey(key.value);
      if (!canDiscover(url,token)) return;
      providerConnection(url,token);
    } catch {return;}
    const request=suggestions=providerModels(url,key.value);
    try {
      const ids=await request;
      if (suggestions===request) renderModelList(ids);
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
    recordRecentModel(select.value,custom.model,token);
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
