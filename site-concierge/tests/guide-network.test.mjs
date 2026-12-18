import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Engine } from "../runtime/engine.js";
import { ActionBridgeClient } from "../runtime/action-transport.js";
import { ORIGINS } from "../lib/origins.config.js";
import { registerActions } from "../../site-audit-node/bridge/bridge-actions.js";
import { approvedAudit,auditPeerAvailable,guideTurn } from "../buyer/networks.js";
import { checkBuyerPhoto } from "../buyer/vision.js";
import { investigate,matchesNeeds } from "../buyer/flow.js";
import { services } from "../buyer/adapters.js";
import { sellerPreferences } from "../buyer/advisor.js";
import { verifyReport } from "../lib/vin-evidence.js";

const base="http://127.0.0.1:8080";
const partner=ORIGINS.auditNodeOrigin;
const vin="5N1AT2MV8KC000001";
const corolla={make:"Toyota",model:"Corolla",fit:"Small",tradeoff:"Cargo space"};
let chatCars=[corolla];

// Run the published networks and action registry in Node. Replace browser module
// loading, the iframe transport and external services with in-memory fixtures.
function setup(t,missing,siteUrl=base) {
  const previous=Object.getOwnPropertyDescriptor(globalThis,"location");
  Object.defineProperty(globalThis,"location",{configurable:true,value:{href:siteUrl}});
  t.after(()=>previous?Object.defineProperty(globalThis,"location",previous):delete globalThis.location);
  const files=[],calls=[],trace=[],bridge=new Map(),listingArgs=[];
  registerActions({register:def=>bridge.set(def.name,def)});
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    if (url==="./api/buyer/chat") {
      const input=JSON.parse(options.body);
      assert.equal(input.catalog,"2026-12-01");
      assert.ok(!options.body.includes(vin));
      return Response.json({message:"One compact option.",memory:"",cars:chatCars});
    }
    const {origin,pathname}=new URL(url);
    assert.ok([base,partner].includes(origin));
    files.push(new URL(url).href);
    if (pathname===missing) return new Response(null,{status:404});
    const dir=origin===base?"site-concierge":"site-audit-node";
    return new Response(await readFile(new URL("../../"+dir+pathname,import.meta.url)));
  });
  t.mock.method(Engine.prototype,"loadTop",async function(){
    const manifest=await (await fetch(base+"/agent-manifest.json")).json();
    const compiled=await this._compile(base,manifest,manifest.networks[0],{isTop:true});
    this.top={...compiled,manifest,base};
    const scope={base,network:compiled.network.name};
    const text={type:"string"},number={type:"integer"};
    for (const [name,result,properties=({make:text,query:text})] of [
      ["get_site_state",{modelCatalog:{date:"2026-12-01"},privateVin:vin}],
      ["search_models",{ok:true,models:[{model:"Corolla"}]}],
      ["search_listings",{ok:true,synthetic:true,total:4,results:[
        {id:"D1-2020",year:2020,price:15995,mileage:61000,city:"Dayton, OH",claimedDrivetrain:"FWD",engine:"1.8 L 4-cyl · 139 hp",damage:"none",url:"./listing.html?id=D1-2020"},
        {id:"D1-2019",year:2019,price:14495,mileage:70000,city:"Tulsa, OK",claimedDrivetrain:"FWD",engine:null,damage:"minor",url:"javascript:alert(1)"}],
        pick:{id:"D1-2020",year:2020,price:15995,mileage:61000,url:"./listing.html?id=D1-2020",reasons:["no damage"],insteadOf:{id:"D1-2019",year:2019,price:14495,compared:[]}}},
        {make:text,model:text,maxDamage:text,sort:text,limit:number,maxPrice:number,drivetrain:text,minYear:number,maxYear:number}],
      ["match_models",{ok:true,models:[{make:"Toyota",model:"Corolla",listings:4,pick:{id:"D1-2020",year:2020,price:15995,mileage:61000,mpg:34}}]},{maxPrice:number,limit:number,priority:text}],
      ["compare_models",{ok:true,rows:[{ok:true,totalRecalls:3,totalComplaints:90},{ok:true,totalRecalls:4,totalComplaints:120}]},{items:{type:"array",items:{type:"object",properties:{make:text,model:text,year:number}}}}]
    ]) this.actions.register(scope,{name,description:name,effect:"read",
      inputSchema:{type:"object",properties,additionalProperties:false},
      execute:args=>{if (name==="search_listings") listingArgs.push(args);return result;}});
  });
  t.mock.method(ActionBridgeClient.prototype,"connect",async()=>{});
  t.mock.method(ActionBridgeClient.prototype,"dispose",()=>{});
  t.mock.method(ActionBridgeClient.prototype,"request",async (op,payload)=>{
    if (op==="catalog") return [...bridge.values()].map(({execute,...def})=>def);
    assert.equal(op,"execute");
    calls.push(payload);
    if (payload.name==="batch_audit_vins") return {ok:true,audits:[{vin:payload.args.items[0].vin,unique:"fixture-64"}]};
    return bridge.get(payload.name).execute(payload.args);
  });
  return {files,calls,trace,listingArgs,record:item=>trace.push(item)};
}

test("only the approved sample label goes through the published peer in the calling engine",async t=>{
  const {files,calls,record,trace}=setup(t);
  const result=await approvedAudit({drive:"4WD",record});
  assert.equal(result.comparison,"unclear");
  assert.ok(files.includes(partner+"/carproof_audit_node.network.json"));
  assert.deepEqual(calls.map(c=>c.args),[{drive:"4WD"}]);
  assert.deepEqual(trace.map(t=>t.tool),["website_compare_drivetrain","fetch-and-run-locally"]);
});

test("the real batch path accepts results from the reader and keeps the VIN out of the activity list",async t=>{
  const {calls,record,trace}=setup(t);
  const result=await approvedAudit({vins:[vin],record});
  assert.equal(result.audits[0].unique,"fixture-64");
  assert.equal(calls[0].name,"batch_audit_vins");
  assert.equal(calls[0].args.scope,"drivetrain");
  assert.equal(calls[0].args.items[0].vin,vin);
  assert.ok(!JSON.stringify(trace).includes(vin));
});

test("declining a VIN allows normal recommendations without contacting the partner",async t=>{
  const {files,calls,record,trace,listingArgs}=setup(t);
  const result=await checkBuyerPhoto({mode:"live",consent:true,listingVin:vin,reviewVin:async()=>null,
    send:vins=>approvedAudit({vins,record})});
  assert.equal(result.approved,false);
  // Under the short-chat rule a single need gets a question first, so this asks for cards outright.
  const reply=await guideTurn({message:"Recommend a car that's easy to park.",preferences:{maxUsd:18000,requireAwd:false}},{chat:true},"",record);
  assert.ok(reply.cars[0].catalogMatch);
  assert.ok(!files.some(url=>url.startsWith(partner)));
  assert.equal(calls.length,0);
  assert.deepEqual(trace.map(e=>e.tool),["website_get_site_state","website_match_models","website_search_models","website_search_listings","website_compare_models"]);
  // The code asks for the suggested model inside the buyer's budget; the model never chose this read.
  assert.deepEqual(listingArgs,[{make:"Toyota",model:"Corolla",maxDamage:"minor",sort:"recommended",limit:3,maxPrice:18000}]);
  const {listings}=reply.cars[0];
  assert.equal(listings.total,4);
  assert.deepEqual(listings.results.map(r=>r.id),["D1-2020","D1-2019"]);
  assert.deepEqual(listings.filters,{make:"Toyota",model:"Corolla",damage:"mild",price:"18000"});
  // The chosen car is checked live next to the year it was weighed against, before the answer is shown.
  assert.equal(reply.cars[0].year,2020);
  assert.deepEqual(reply.records.map(r=>[r.year,r.source,r.complaints]),[[2020,"live",90],[2019,"live",120]]);
});

test("a trim or year in the chat model's wording still gets the catalog check and listings",async t=>{
  const {record,trace,listingArgs}=setup(t);
  chatCars=[{...corolla,model:"Corolla Hybrid LE",year:1983}];
  t.after(()=>{chatCars=[corolla];});
  const reply=await guideTurn({message:"Recommend a car that's easy to park."},{chat:true},"",record);
  assert.equal(reply.cars[0].catalogMatch,true);
  assert.deepEqual(trace.map(e=>e.tool),["website_get_site_state","website_match_models","website_search_models","website_search_listings","website_compare_models"]);
  // The listing search uses the catalog name and drops a year the model was never sold in.
  assert.deepEqual(listingArgs,[{make:"Toyota",model:"Corolla",maxDamage:"minor",sort:"recommended",limit:3}]);
});

test("an early model-generated card does not trigger a catalog tool or enter the runtime answer",async t=>{
  const {record,trace}=setup(t);
  const reply=await guideTurn({message:"Bana araba lazım."},{chat:true},"",record);
  assert.deepEqual(reply.cars,[]);
  assert.match(reply.message,/\?$/);
  assert.deepEqual(trace.map(e=>e.tool),["website_get_site_state"]);
});

for (const file of ["carproof_concierge.network.json","carproof_audit_node.network.json"]) {
  test("cannot bypass a missing "+file+" with a direct bridge call",async t=>{
    const {calls,record}=setup(t,"/"+file);
    await assert.rejects(approvedAudit({drive:"AWD",record}),/fetch 404/);
    assert.equal(calls.length,0);
  });
}

test("buyer preferences replace the demo price cap and optional AWD is reflected in signed inputs",async()=>{
  const consent={gallery:true,listingVins:true};
  const api=services({mode:"demo",model:"local",branch:"c"});
  const settings={budget:18000.01,requireAwd:false};
  const result=await investigate({...api,consent,...settings});
  assert.deepEqual(result.rows.map(r=>r.car.id),["C101","C102"]);
  const report=result.reports[0].report;
  assert.ok(await verifyReport(result.search,settings.budget,report,"SUV",false));
  assert.ok(!await verifyReport(result.search,settings.budget,report,"SUV",true));
  const fwd={status:"matched",identity:true,drive:"FWD",comparison:"conflict"};
  assert.equal(matchesNeeds(fwd,"FWD",false),true);
  assert.equal(matchesNeeds(fwd,"AWD",false),false);
  assert.equal(matchesNeeds(fwd,"FWD",true),false);
  assert.deepEqual(sellerPreferences({maxUsd:"22000",requireAwd:"false"}),{maxUsd:null,requireAwd:false});
  assert.deepEqual(sellerPreferences({maxUsd:28000,requireAwd:true}),{maxUsd:28000,requireAwd:true});
});

test("public pages accept only a distinct HTTPS audit origin and reject loopback",()=>{
  const site="https://guide.example.test/index.html";
  for (const origin of ["http://localhost:8081","http://127.0.0.1:8081","http://[::1]:8081",
    "https://localhost:8081","http://audit.example.test","https://guide.example.test",
    "https://audit.example.test/path","invalid"]) assert.equal(auditPeerAvailable(site,origin),false,origin);
  assert.equal(auditPeerAvailable(site,"https://audit.example.test"),true);
  assert.equal(auditPeerAvailable("http://127.0.0.1:8080","http://localhost:8081"),true);
});

test("an approved request from a public page does not touch the local audit node",async t=>{
  if (!["localhost","127.0.0.1","[::1]"].includes(new URL(partner).hostname)) return t.skip("production-linked checkout");
  const {files,calls,record}=setup(t,undefined,"https://guide.example.test/");
  await assert.rejects(approvedAudit({vins:[vin],record}),/public VIN audit site is not configured/);
  await assert.rejects(approvedAudit({drive:"AWD",record}),/public VIN audit site is not configured/);
  assert.equal(files.length,0);
  assert.equal(calls.length,0);
});
