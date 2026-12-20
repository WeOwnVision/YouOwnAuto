import { LISTING_REFS } from "../data/listing-refs.js";

const fold=value=>typeof value==="string"?value.normalize("NFD").toLowerCase().replace(/\p{M}/gu,"").replaceAll("ı","i"):"";
const compact=value=>fold(value).replace(/[\s\p{Pd}]/gu,"");
const pattern=value=>[...compact(value)].join("[\\s\\p{Pd}]*");

const index=Object.entries(LISTING_REFS.series).map(([key,stats])=>{
  const [make,model]=key.split("|");
  const full=new RegExp("\\b"+pattern(make+model)+"\\b","u");
  const mention=new RegExp("\\b"+pattern(model)+"\\b","gu");
  const ambiguous=/^(?:\d+|Golf|Polo|Focus|Symbol|Civic|Duster)$/.test(model);
  return {make,model,brand:compact(make),name:compact(model),stats,full,mention,ambiguous};
});

function carContext(text,match) {
  const before=text.slice(0,match.index),after=text.slice(match.index+match[0].length);
  if (/[$€₺£]\s*$|\bplay(?:ing)?\s*$/.test(before) ||
      /^\s*(?:tl|usd|eur|lira|km|miles|on|shirt|club|course|duty)\b/.test(after)) return false;
  const neighbor=after.match(/^\s*,\s*(.+)/)?.[1];
  if (neighbor && index.some(entry=>!entry.ambiguous && neighbor.search(entry.mention)===0)) return true;
  return /\b(?:used|new|drive|driving|buy|lease|car|model|compare|vs|or|ikinci el|sifir|modeli|(?:19|20)\d\d)\s+(?:an? |the )?$/.test(before) ||
    /^\s+(?:cars?|suvs?|hatchbacks?|sedans?|model\w*|price|vs|or|mu|mi|arac\w*|araba\w*|fiyat\w*|aliyorum|bakiyorum|almak)\b/.test(after);
}

export function listingReference({make="",model="",text=""}={},explicitFirst=false) {
  const brand=compact(make),name=compact(model),query=fold(text).trim();
  const matches=[];
  for (const entry of index) {
    if (brand && entry.brand!==brand) continue;
    const exact=name===entry.name || name===entry.brand+entry.name;
    if (name && !exact) continue;
    const full=exact?0:query.search(entry.full);
    if (full>=0) {
      matches.push({entry,position:full,explicit:true});
      continue;
    }
    if (/^(19|20)\d\d$/.test(entry.model)) continue;
    for (const match of query.matchAll(entry.mention)) {
      if (brand || !entry.ambiguous || carContext(query,match)) {
        matches.push({entry,position:match.index,explicit:false});
        break;
      }
    }
  }
  if (!matches.length) return null;
  // Keep text order for direct lookups. The guide has room for only three references.
  matches.sort((a,b)=>(explicitFirst && b.explicit-a.explicit) || a.position-b.position);
  const series=matches.map(({entry:{make,model,stats}})=>{
    const {count,priceTry,medianKm,years,mainConflict}=stats;
    const askSeller=LISTING_REFS.askSeller[mainConflict] || [];
    return {make,model,count,priceTry,medianKm,years,askSeller};
  });
  return {label:LISTING_REFS.label,series};
}

// Use the latest explicit buyer context. Neither language nor the US catalog sets a budget.
export function listingLabel(messages,preferences) {
  for (const message of messages) {
    const text=fold(message);
    if (/₺|\b(?:turkiye\w*|turkey|turkish|lira\w*)\b|(?:\b|\d)tl\b/.test(text) || /\bTRY\b/.test(message))
      return LISTING_REFS.label;
    if (/\$|(?:\b|\d)usd\b|\b(?:dollars?|abd|usa|united states|america)\b/.test(text) || /\bU\.?S\b/.test(message))
      return "Turkish sample listings (synthetic)";
  }
  return preferences?.maxUsd?"Turkish sample listings (synthetic)":LISTING_REFS.label;
}

const tl=value=>value>=1000000?value/1000000+"M":value/1000+"k";

export function listingLine({count,priceTry,medianKm},label=LISTING_REFS.label) {
  return label+": "+count+" · "+tl(priceTry.min)+"–"+tl(priceTry.max)+" TL · ~"+Math.round(medianKm/1000)+"k km";
}

export function referenceListings(message,history,preferences) {
  const recent=history.slice().reverse();
  const buyer=[message,...recent.filter(turn=>turn.role==="user").map(turn=>turn.content)];
  const label=listingLabel(buyer,preferences);
  // A buyer shopping in dollars gets no Turkish TL samples: they would read as US prices.
  if (label!==LISTING_REFS.label) return [];
  // historyText includes the guide's prior cards, even when the buyer never named a model.
  const cards=recent.filter(turn=>turn.role==="assistant").map(turn=>turn.content);
  const selected=new Map();
  for (const text of [...buyer,...cards]) {
    for (const row of listingReference({text},true)?.series || []) {
      selected.set(row.make+" "+row.model,row);
      if (selected.size===3) break;
    }
    if (selected.size===3) break;
  }
  const lines=[];
  for (const [name,row] of selected) {
    const summary=name+" · "+listingLine(row,label)+" · "+row.years.join("–");
    if (JSON.stringify([...lines,summary]).length>600) break;
    const question=row.askSeller[0];
    const full=summary+" · Ask: "+question;
    lines.push(question && JSON.stringify([...lines,full]).length<=600?full:summary);
  }
  return lines;
}
