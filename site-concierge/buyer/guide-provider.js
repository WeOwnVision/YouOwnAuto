import { createProviderWidget } from "./provider-widget.js";

export function setupGuideProvider($,storageKey,error,updatePrivacy,usedKeys=new Set()) {
  return createProviderWidget({
    select:$("guideProviderSelect"),
    base:$("guideBaseUrl"),
    key:$("guideCustomKey"),
    model:$("guideCustomModel"),
    list:$("guideModelSuggestions"),
    storageKey,
    error,
    onUpdate:updatePrivacy,
    usedKeys,
    autoDefaultModel:true,
  });
}
