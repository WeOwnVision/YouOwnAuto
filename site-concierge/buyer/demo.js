// The catalog and both seller responses are sample data. No external sellers are contacted.
export const inventory=[
  {"id":"C101","vin":"5N1AT2MTXKC000001","bodyStyle":"SUV","askingPrice":16900,"mileage":57800,"city":"Cleveland, OH","claimed":{"year":2019,"make":"Nissan","model":"Rogue","trim":"SV","drivetrain":"AWD"}},
  {"id":"C102","vin":"1C4PJMCB6KD000001","bodyStyle":"SUV","askingPrice":17200,"mileage":61300,"city":"Grand Rapids, MI","claimed":{"year":2019,"make":"Jeep","model":"Cherokee","trim":"Latitude","drivetrain":"4WD"}},
  {"id":"C103","vin":"KM8J3CA43KU000001","bodyStyle":"SUV","askingPrice":18600,"mileage":54900,"city":"Pittsburgh, PA","claimed":{"year":2019,"make":"Hyundai","model":"Tucson","trim":"SEL","drivetrain":"AWD"}},
  {"id":"C104","vin":"JM3KFBCM6K0000001","bodyStyle":"SUV","askingPrice":19800,"mileage":48200,"city":"Ann Arbor, MI","claimed":{"year":2019,"make":"Mazda","model":"CX-5","trim":"Touring","drivetrain":"AWD"}},
  {"id":"C105","vin":"2HKRW1H50JH000001","bodyStyle":"SUV","askingPrice":20400,"mileage":52100,"city":"Columbus, OH","claimed":{"year":2018,"make":"Honda","model":"CR-V","trim":"Touring","drivetrain":"AWD"}},
  {"id":"C106","vin":"JTMRFREV8JJ000001","bodyStyle":"SUV","askingPrice":21500,"mileage":58400,"city":"Madison, WI","claimed":{"year":2018,"make":"Toyota","model":"RAV4","trim":"Adventure","drivetrain":"AWD"}},
  {"id":"C107","vin":"KM8K3CA35PU000018","bodyStyle":"SUV","askingPrice":21800,"mileage":19400,"city":"Orlando, FL","claimed":{"year":2023,"make":"Hyundai","model":"Kona","trim":"SEL","drivetrain":"AWD"}},
  {"id":"C108","vin":"4S4BSANCXK3000001","bodyStyle":"SUV","askingPrice":21900,"mileage":63500,"city":"Burlington, VT","claimed":{"year":2019,"make":"Subaru","model":"Outback","trim":"Limited","drivetrain":"AWD"}}
];

const branches = new Map([["a","photo"],["b","badge"],["c","none"]]);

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
  if (operation === "search_listings" && body) return {ok:true,truncated:false,results:inventory};
  if (operation === "request_evidence" && tools.includes(operation) && body?.id === inventory[0].id) {
    const receipt = {ok:true,id:body.id,simulated:true};
    if (body.document === "vin_photo") return response === "photo"
      ? {...receipt,type:"vin_photo",transcription:"5N1AT2MV8KC000001"}
      : {...receipt,type:"badge",label:"AWD"};
    if (body.document === "build_sheet") return {...receipt,type:"unavailable"};
  }
}

const examples = new Map([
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
