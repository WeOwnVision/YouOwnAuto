import { catalogSamples, comparisonGroup, moreSamples } from "./sample-catalog.js";
import { damageFor, unit } from "./damage.js";
import { engineInfo, enginesFor, pickEngine } from "./engines.js";

// Preserve the original Cleveland comparison, including its excluded 4WD listing.
const scenario=[
  {"id":"C101","vin":"5N1AT2MTXKC000001","bodyStyle":"SUV","askingPrice":16900,"mileage":57800,"city":"Cleveland, OH","claimed":{"year":2019,"make":"Nissan","model":"Rogue","trim":"SV","drivetrain":"AWD"}},
  {"id":"C102","vin":"1C4PJMCB6KD000001","bodyStyle":"SUV","askingPrice":17200,"mileage":61300,"city":"Grand Rapids, MI","claimed":{"year":2019,"make":"Jeep","model":"Cherokee","trim":"Latitude","drivetrain":"4WD"}},
  {"id":"C103","vin":"KM8J3CA43KU000001","bodyStyle":"SUV","askingPrice":18600,"mileage":54900,"city":"Pittsburgh, PA","claimed":{"year":2019,"make":"Hyundai","model":"Tucson","trim":"SEL","drivetrain":"AWD"}},
  {"id":"C104","vin":"JM3KFBCM6K0000001","bodyStyle":"SUV","askingPrice":19800,"mileage":48200,"city":"Ann Arbor, MI","claimed":{"year":2019,"make":"Mazda","model":"CX-5","trim":"Touring","drivetrain":"AWD"}},
  {"id":"C105","vin":"2HKRW1H50JH000001","bodyStyle":"SUV","askingPrice":20400,"mileage":52100,"city":"Columbus, OH","claimed":{"year":2018,"make":"Honda","model":"CR-V","trim":"Touring","drivetrain":"AWD"}},
  {"id":"C106","vin":"JTMRFREV8JJ000001","bodyStyle":"SUV","askingPrice":21500,"mileage":58400,"city":"Madison, WI","claimed":{"year":2018,"make":"Toyota","model":"RAV4","trim":"Adventure","drivetrain":"AWD"}},
  {"id":"C107","vin":"KM8K3CA35PU000018","bodyStyle":"SUV","askingPrice":21800,"mileage":19400,"city":"Orlando, FL","claimed":{"year":2023,"make":"Hyundai","model":"Kona","trim":"SEL","drivetrain":"AWD"}},
  {"id":"C108","vin":"4S4BSANCXK3000001","bodyStyle":"SUV","askingPrice":21900,"mileage":63500,"city":"Burlington, VT","claimed":{"year":2019,"make":"Subaru","model":"Outback","trim":"Limited","drivetrain":"AWD"}}
];

// The hand-written scenario trims are all gasoline cars.
function scenarioEngines(make,model,year) {
  const all=enginesFor(make,model,year);
  const gasoline=all.filter(e=>!e.kind);
  return gasoline.length?gasoline:all;
}

// The original Cleveland scenario keeps its hand-written prices. Only the damage record is added.
export const inventory=scenario.map(car=>{
  const code=Number(car.id.slice(1));
  const {damageLevel,bodyWork}=damageFor(salt=>unit(code,car.claimed.year,200+salt),2026-car.claimed.year);
  const {make,model,year}=car.claimed;
  return {...car,damageLevel,bodyWork,engine:engineInfo(pickEngine(scenarioEngines(make,model,year),unit(code,year,107)))};
});

const branches = new Map([["a","photo"],["b","badge"],["c","none"]]);
const originalCars=inventory.filter(c=>c.claimed.drivetrain==="AWD");
const additions=moreSamples(originalCars);
export const sampleCars=[...originalCars,...additions.map(s=>s.car)];
const expanded=catalogSamples(sampleCars);
const fixtures=[...additions,...expanded];
export const buyerCars=[...sampleCars,...expanded.map(s=>s.car)];
export const carById=new Map(buyerCars.map(c=>[c.id,c]));
const groups=Map.groupBy(buyerCars,c=>c.bodyStyle);
const addedById=new Map(fixtures.map(({car})=>[car.id,car]));
export const sampleOnly=id=>addedById.has(id);
const generatedVins=new Set([...buyerCars,...inventory].map(car=>car.vin));
generatedVins.add("5N1AT2MV8KC000001");
export const generatedVin=vin=>generatedVins.has(vin);
export const sampleVin=car=>car.id==="C101"?"5N1AT2MV8KC000001":car.vin;

export function gallery(path, body) {
  const [,branch,operation] = path.split("/");
  if (!branches.has(branch)) return;
  const response = branches.get(branch);
  const tools = response === "none" ? ["search_listings"] : ["search_listings","request_evidence"];
  if (operation === "agent-manifest.json" && !body) return {
    brand:"Lakefront Motors",
    networks:[{name:"lakefront",front_man:"sales",hocon:"./lakefront.network.json"}],
    actions:{version:1,agentTools:tools,read:Object.fromEntries(tools.map(k=>[k,"./"+k]))}
  };
  if (operation === "lakefront.network.json" && !body) return {tools:[{name:"sales", tools}]};
  if (operation === "links.json" && !body) return {links:[]};
  if (operation === "search_listings" && body) {
    const focus=addedById.get(body.sampleId);
    return {ok:true,truncated:false,results:focus?comparisonGroup(focus,groups.get(focus.bodyStyle)):inventory};
  }
  const car=carById.get(body?.id);
  if (operation === "request_evidence" && tools.includes(operation) && car) {
    const receipt = {ok:true,id:body.id,simulated:true};
    if (body.format==="image" && ["vin_photo","badge_photo"].includes(body.document)) {
      // The browser resolves these fixture references to pixels. Do not supply an OCR answer.
      return {...receipt,type:"photo",sample:response==="photo"?"vin":"badge"};
    }
    if (body.document==="badge_photo" && response==="badge") return {...receipt,type:"badge",label:"AWD"};
    if (body.document === "vin_photo") return response === "photo"
      ? {...receipt,type:"vin_photo",transcription:sampleVin(car)}
      : {...receipt,type:"badge",label:"AWD"};
    if (body.document === "build_sheet") return {...receipt,type:"unavailable"};
  }
}

const examples = new Map([
  ...fixtures.map(({car:{vin,claimed:c},drive})=>[vin,[c.year,c.make,c.model,drive]]),
  ["5N1AT2MTXKC000001",[2019,"Nissan","Rogue","4x2"]],
  ["KM8J3CA43KU000001",[2019,"Hyundai","Tucson","AWD"]],
  ["JM3KFBCM6K0000001",[2019,"Mazda","CX-5","4WD/4-Wheel Drive/4x4"]],
  ["2HKRW1H50JH000001",[2018,"Honda","CR-V","4x2"]],
  ["JTMRFREV8JJ000001",[2018,"Toyota","RAV4","AWD"]],
  ["KM8K3CA35PU000018",[2023,"Hyundai","Kona","4WD"]],
  ["4S4BSANCXK3000001",[2019,"Subaru","Outback","AWD"]],
  ["5N1AT2MV8KC000001",[2019,"Nissan","Rogue","AWD"]]
]);

function example(vin) {
  const spec = examples.get(vin);
  if (!spec) return {ok:false,vin,reason:"example-missing"};
  const [year,make,model,drivetrain] = spec;
  return {ok:true,vin,decoded:{vin,year,make,model,drivetrain,errorCode:"0"},source:"demo",at:new Date().toISOString()};
}

export const sampleBatch = async vins=>({ok:true,audits:vins.map(example)});
