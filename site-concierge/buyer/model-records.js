// The Guide's NHTSA and EPA reads. modelQuestion() finds the model years a message asks about;
// readRecords() reads them with website_research_model (one) or website_compare_models (two to four).
// The code chooses these reads, not the chat model. The result goes to the model as facts for its answer
// and to the chat as a card, so the numbers on screen come from the record and never from the model.
import { BRANDS } from "../data/brands.js";
import { CATALOG } from "../data/catalog.js";
import { VehicleResearch } from "../lib/vehicle-research.js";
import { loadRecords } from "../nhtsa-record.js";
import { catalogLink } from "./advisor.js";

const MAX=4;
// NHTSA takes 3-7 seconds for a popular model year.
const TIMEOUT_MS=20000;
const fold=text=>String(text ?? "").toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replaceAll("ı","i");
const key=text=>fold(text).replace(/[^a-z0-9]/g,"");

const topic=/\b(?:recall\w*|complain\w*|problems?|issues?|reliab\w*|dependab\w*|trouble\w*|faults?|defects?|fail(?:s|ures?)?|crash\w*|safe|safer|safest|safety|ratings?|stars?|mpg|fuel (?:economy|cost|consumption)|gas mileage|horsepower|hp|specs?|specifications?|sorun\w*|ariza\w*|kronik\w*|guveni?li\w*|guvenilir\w*|sikayet\w*|geri cagir\w*|yakit\w*|beygir\w*)\b/;
const versus=/\b(?:vs|versus|or|compare\w*|comparison|better|difference\w*|between|than|karsilastir\w*|yoksa|hangisi|farki?)\b/;
const pointer=/\b(?:it|its|this|that|them|they|their|these|those|both|either|which|one|first|second|cars?|bu|bunun|bunlar\w*|onun|onlar\w*|hangisi\w*|ikisi\w*)\b/;
const several=/\b(?:them|they|their|these|those|both|either|which|compare\w*|safer|safest|better|bunlar\w*|onlar\w*|hangisi\w*|ikisi\w*)\b/;
const joint=/^(?:and|or|vs|versus|to|ve|ile|veya)$/i;
const yearOf=word=>/^(?:19[89]\d|20[0-2]\d)$/.test(word || "")?Number(word):null;

// Model names that are everyday words: without their brand they need a capital inside a sentence.
const ordinary=new Set("accent acclaim aura avenger beat bolt breeze cabrio caliber century challenger charger city cobalt compass concorde crown cruze cube dart defender discovery echo eclipse edge element encore endeavor envision envoy equinox escape escort eos excursion expedition explorer express fit five flex focus forte freestyle frontier fusion gladiator highlander hummer impact insight intrigue journey juke kicks leaf legacy liberty magnum marauder matrix mirage montana mustang navigator neon note nitro nomad optima outback outlander passport pathfinder patriot pilot prelude prologue quest ranger rendezvous renegade rio rogue seltos sentinel soul spark sonic spectra stinger storm sunny sunrise terrain titan transit traverse tribute vibe venture venue verge volt wind wrangler".split(" "));

const brands=new Map();
for (const b of BRANDS) for (const name of [b.name,b.make]) brands.set(key(name),b);
for (const [alias,make] of [["chevy","Chevrolet"],["vw","Volkswagen"],["mercedes","Mercedes-Benz"],["benz","Mercedes-Benz"]]) {
  const b=BRANDS.find(x=>x.name===make);
  if (b) brands.set(alias,b);
}
const names=new Map();
for (const b of BRANDS) for (const [model] of CATALOG.makes[b.make] || []) names.set(key(model),[...(names.get(key(model)) || []),{brand:b,model}]);

function entryOf(brand,model) {
  const row=(CATALOG.makes[brand.make] || []).find(([n])=>key(n)===key(model));
  return row && VehicleResearch.expandCatalog(brand.make,[row],CATALOG).models[0];
}

/** Models named in a text, in order, each with the years written next to it. any: "escape" alone counts too. */
export function findModels(text,any=false) {
  const tokens=[...String(text ?? "").matchAll(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu)].map(m=>({word:m[0],
    opens:/(?:^|[.!?]\s*)$/.test(text.slice(0,m.index))}));
  const joined=(i,n)=>i+n<=tokens.length?key(tokens.slice(i,i+n).map(t=>t.word).join("")):"";
  const found=[];
  for (let i=0;i<tokens.length;i++) {
    let hit=null;
    const span=[2,1].find(n=>brands.has(joined(i,n)));
    if (span) {
      const brand=brands.get(joined(i,span)),at=i+span;
      for (let n=4;n>0 && !hit;n--) for (const k of [joined(at,n),joined(at,n).replace(/s$/,"")]) {
        const same=k && (names.get(k) || []).find(x=>x.brand===brand);
        if (same) {hit={brand,model:same.model,end:at+n};break;}
      }
      // "BMW 3 Series", "Mercedes C 300"
      for (const n of [2,1]) {
        if (hit || at+n>tokens.length || yearOf(tokens[at].word)) break;
        const link=catalogLink({make:brand.name,model:tokens.slice(at,at+n).map(t=>t.word).join(" ")});
        if (link) hit={brand,model:link.model,end:at+n};
      }
    } else {
      for (let n=3;n>0 && !hit;n--) for (const k of [joined(i,n),joined(i,n).replace(/s$/,"")]) {
        const rows=names.get(k);
        if (!rows || rows.some(x=>x.brand!==rows[0].brand) || !/[a-z]/.test(k) || k.length<(/\d/.test(k)?2:/[aeiou]/.test(k)?4:3)) continue; // X5, CR-V, Civic
        if (!any && n===1 && ordinary.has(k) && (tokens[i].opens || !/^\p{Lu}/u.test(tokens[i].word))) continue;
        hit={...rows[0],end:i+n};
        break;
      }
    }
    if (hit) {
      found.push({...hit,start:i});
      i=hit.end-1;
    }
  }
  const starts=new Set(found.map(f=>f.start));
  for (const f of found) {
    const years=[];
    // "2018 vs 2020 CR-V"
    for (let i=f.start-1;i>=0;i--) {
      const y=yearOf(tokens[i].word);
      if (y) years.unshift(y);
      else if (!(joint.test(tokens[i].word) && years.length && yearOf(tokens[i-1]?.word) && !found.some(x=>x.end===i-1))) break;
    }
    // "CR-V 2018 and 2020", but not the year of the next car in "CR-V 2019 or 2020 RAV4"
    if (!years.length) for (let i=f.end;i<tokens.length;i++) {
      const y=yearOf(tokens[i].word);
      if (y && !starts.has(i+1)) years.push(y);
      else if (y || !(joint.test(tokens[i].word) && years.length)) break;
    }
    f.years=years;
  }
  return {found,years:tokens.map(t=>yearOf(t.word)).filter(Boolean)};
}

/**
 * The model years a message asks public-record questions about: recalls, problems, safety, fuel
 * economy, specifications, or one car against another. Null when it asks nothing of the kind.
 * @param shown cars of the last answer, for "are they safe?": [{make,model,year}]
 * @param context the model page that is open, e.g. "2019 HONDA CR-V"
 * @returns {Array<{make,model,year,assumed}>|null} assumed: the buyer named no year
 */
export function modelQuestion({message,shown=[],context=""}={}) {
  const text=fold(message);
  const asks=topic.test(text);
  const page=findModels(context).found[0];
  let {found,years}=findModels(message);
  if (!asks && !((found.length>1 || found.some(f=>f.years.length>1)) && versus.test(text))) return null;
  if (!found.length) {
    if (!pointer.test(text)) return null;
    const last=shown.map(car=>{
      const link=catalogLink(car);
      return link && {brand:BRANDS.find(b=>b.name===link.make),model:link.model,years:car.year?[car.year]:[]};
    }).filter(Boolean);
    found=last.length>1 && several.test(text)?last:last.length?[last[/\bsecond\b/.test(text)?1:0] || last[0]]:page?[page]:[];
  }
  const items=itemsOf(found,years,[...shown,...(page?[{make:page.brand.name,model:page.model,year:page.years[0]}]:[])]);
  return items.length?items:null;
}

/** The model years named in the home page's box, at most four; assumed: no year was written. */
export function vehiclesIn(text) {
  const {found,years}=findModels(text,String(text).length<=60);
  return itemsOf(found,years);
}

function itemsOf(found,years,seen=[]) {
  const items=[];
  for (const {brand,model,years:own} of found) {
    const entry=entryOf(brand,model);
    if (!entry) continue;
    const near=seen.find(car=>car.year && key(car.make)===key(brand.name) && key(car.model)===key(model))?.year;
    const given=own.length?own:new Set(years).size===1?[years[0]]:near?[near]:[];
    // Without a year: a used car of about four years, old enough to have a record.
    const last=Number(CATALOG.generatedAt?.slice(0,4)) || new Date().getFullYear();
    const older=entry.years.filter(y=>y<=last-4);
    const usual=older.length?Math.max(...older):Math.min(...entry.years);
    for (const year of given.length?given:[usual]) {
      if (year && !items.some(i=>i.make===brand.name && i.model===entry.model && i.year===year))
        items.push({make:brand.name,model:entry.model,year,assumed:!given.length});
    }
  }
  return items.slice(0,MAX);
}

const span=values=>{
  const list=values.filter(v=>v>0);
  return list.length?{min:Math.min(...list),max:Math.max(...list)}:null;
};

// A source that did not answer counts as 0 in the report; its warning says so. 0 and unknown differ.
const counts=(r,recalls,complaints)=>{
  const down=name=>(r.warnings || []).some(w=>w.startsWith(name+" unavailable"));
  return {recalls:down("Recalls")?null:recalls,complaints:down("Complaints")?null:complaints};
};
const tidy=text=>String(text || "").replace(/\s+/g," ").trim();

function fromReport(r) {
  return {...counts(r,r.recalls.total,r.complaints.total),urgentRecalls:(r.recalls.parkIt || 0)+(r.recalls.parkOutside || 0),
    crashes:r.complaints.crashes,fires:r.complaints.fires,
    topProblems:(r.complaints.topComponents || []).slice(0,3).map(t=>t.component),
    recallSummaries:(r.recalls.campaigns || []).slice(0,4).map(c=>tidy(c.component+": "+c.summary)),
    crashRating:span((r.safetyRatings || []).map(v=>Number(v.overall)))?.max ?? null,
    mpg:span((r.fuelEconomy || []).map(v=>v.combinedMpg)),
    horsepower:span((r.specs?.powertrains || []).map(p=>p.horsepower))};
}

function fromRow(r) {
  return {...counts(r,r.totalRecalls,r.totalComplaints),urgentRecalls:r.parkItRecalls || 0,crashes:r.crashes,fires:r.fires,
    topProblems:r.topComplaintArea?[r.topComplaintArea]:[],crashRating:r.bestOverallSafety,mpg:r.combinedMpg};
}

/**
 * One fact sheet per model year. When the live read fails, the dated counts that ship with the site;
 * when EPA gives no mpg, the estimate from its lab tests (mpgEstimated).
 */
export async function readRecords(read,items,timeout=TIMEOUT_MS) {
  const ask=items.map(({make,model,year})=>({make,model,year}));
  let live=[],timer;
  try {
    const result=await Promise.race([
      ask.length===1?read("website_research_model",ask[0]):read("website_compare_models",{items:ask}),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("NHTSA took too long.")),timeout);})
    ]);
    if (ask.length===1) live=[result.ok?fromReport(result):null];
    else live=(result.rows || []).map(row=>row.ok?fromRow(row):null);
  } catch {} finally {clearTimeout(timer);}
  const saved=await loadRecords();
  const facts=items.map((item,i)=>{
    const now=live[i],r=saved({claimed:item});
    if (!now) return r?{...item,source:"saved",asOf:r.date,recalls:r.recalls,urgentRecalls:r.urgent,complaints:r.complaints,crashes:r.crashes,fires:r.fires}
      :{...item,source:"none"};
    // The live search misses some names (a C-Class recall filed under C300): nothing found there is
    // not "none" when NHTSA's own file has some.
    const fact={...item,source:"live",...now};
    if (!now.recalls && r?.recalls) Object.assign(fact,{recalls:r.recalls,urgentRecalls:r.urgent,asOf:r.date});
    if (!now.complaints && r?.complaints) Object.assign(fact,{complaints:r.complaints,crashes:r.crashes,fires:r.fires,asOf:r.date});
    return fact;
  });
  if (facts.some(f=>!f.mpg)) {
    const {estimatedMpg}=await import("./engines.js");
    for (const f of facts) {
      const mpg=f.mpg?null:estimatedMpg(f.make,f.model,f.year);
      if (mpg) Object.assign(f,{mpg,mpgEstimated:true});
    }
  }
  return facts;
}
