import test from "node:test";
import assert from "node:assert/strict";
import {services,sendLive} from "../buyer/adapters.js";
import {buyerCars,carById,gallery,generatedVin,sampleBatch,sampleCars,sampleOnly,sampleVin} from "../buyer/demo.js";
import {vinOf,verifyReport} from "../lib/vin-evidence.js";
import {CATALOG} from "../data/catalog.js";
import {VehicleResearch} from "../lib/vehicle-research.js";
import {selectVehicle,marketModel} from "../buyer/sample-catalog.js";
import {listedYear} from "../buyer/market.js";
import {BRANDS} from "../data/brands.js";
import {personalDecision} from "../buyer/presentation.js";
import {engineOptions,matchesEngine} from "../lib/engine-options.js";
import {investigate} from "../buyer/flow.js";
import {photoMessages,parsePhoto,checkBuyerPhoto} from "../buyer/vision.js";
import {defaultModel,localDecision} from "../buyer/policy.js";

const consent={gallery:true,listingVins:true,model:true,photo:true};
// Realistic asking prices go well above the old demo's $22,000 cap, so sample-dealer tests lift the budget.
const anyBudget={budget:Number.MAX_SAFE_INTEGER};
const vin="5N1AT2MV8KC000001";
const photo=(number=vin)=>parsePhoto(JSON.stringify({kind:"vin",vin:number,comment:"Visible plate."}));
const badge=parsePhoto(JSON.stringify({kind:"badge",badge:"AWD",vin,comment:"Visible emblem."}));
const personal=overrides=>checkBuyerPhoto({image:"pixels-only",read:async()=>photo(),mode:"demo",consent:true,
  send:sampleBatch,approve:()=>true,...overrides});

test("the Qwen vision request contains only the picture and neutral instructions",()=>{
  const messages=photoMessages("pixels-only");
  const parts=messages.at(-1).content;
  assert.deepEqual(parts.filter(p=>p.type==="image_url"),[{type:"image_url",image_url:{url:"pixels-only"}}]);
  for(const n of [vin,...sampleCars.map(c=>c.vin)]) assert.ok(!JSON.stringify(messages).includes(n));
});

test("the seller returns the chosen vehicle’s photo reference without an OCR answer",()=>{
  for(const car of buyerCars) {
    const doc=gallery("/a/request_evidence",{id:car.id,document:"vin_photo",format:"image"});
    assert.equal(doc.id,car.id);
    assert.equal(doc.sample,"vin");
    assert.equal(doc.transcription,undefined);
  }
});

test("every model of the sample market is listed, and every listing is a real catalog model year with its own VIN",async()=>{
  const key=(make,model,year)=>[make.toUpperCase(),model,year].join("|");
  const models=new Set(),years=new Set();
  // The sample market skips commercial vehicles, concept cars and model years that cannot be used yet.
  for (const [make,rows] of Object.entries(CATALOG.makes)) {
    const name=BRANDS.find(b=>b.make===make).name;
    for (const {model,years:range,types} of VehicleResearch.expandCatalog(make,rows,CATALOG).models)
      if (marketModel(name,model,types)) {
        // A model sold only as a 2027 has no used listing yet.
        for (const year of range) if (listedYear(year)) {
          models.add(key(make,model,""));
          years.add(key(make,model,year));
        }
      }
  }
  // Popular models have several listings per model year and rare ones fewer, but no market model disappears.
  assert.equal(new Set(buyerCars.map(c=>key(c.claimed.make,c.claimed.model,""))).size,models.size);
  assert.equal(carById.size,buyerCars.length);
  assert.equal(new Set(buyerCars.map(c=>c.vin)).size,buyerCars.length);
  const records=await sampleBatch(buyerCars.map(c=>c.vin));
  const makes=Map.groupBy(buyerCars,c=>c.claimed.make);
  for (const [i,car] of buyerCars.entries()) {
    const {make,model,year}=car.claimed;
    assert.ok(years.has(key(make,model,year)),car.id);
    const picked=selectVehicle(makes.get(make),car.claimed,"car");
    assert.deepEqual([picked.claimed.model,picked.claimed.year],[model,year],car.id);
    assert.equal(vinOf(car.vin),car.vin);
    if (sampleOnly(car.id)) assert.ok(generatedVin(car.vin));
    const d=records.audits[i].decoded;
    assert.equal(key(d.make,d.model,d.year),key(make,model,year));
  }
});

test("a model is reachable from another year and a year change respects the requested year",()=>{
  const choice=selectVehicle(buyerCars,{make:"Kia",model:"Seltos",year:2000},"car");
  assert.equal(choice.claimed.model,"Seltos");
  assert.equal(choice.claimed.year,2021);
  assert.equal(selectVehicle(buyerCars,{...choice.claimed,year:2000},"year").claimed.year,2000);
});

test("sample dealer checks and receipts stay in the chosen vehicle class",async()=>{
  // Pickups are mostly sold as 4WD, so each class compares against its own drivetrain claim.
  for (const [style,drive] of [["SEDAN","AWD"],["PICKUP","4WD"],["MINIVAN","AWD"]]) {
    const car=buyerCars.find(c=>c.bodyStyle===style && c.claimed.drivetrain===drive && sampleOnly(c.id));
    assert.ok(car,style);
    const requireAwd=drive==="AWD";
    await assert.rejects(sendLive([car.vin]),/Sample data/);
    const api=services({branch:"a",model:"local",mode:"demo",targetId:car.id,photoKind:"vin_photo"});
    const r=await investigate({...api,consent,...anyBudget,requireAwd});
    assert.equal(r.focus.car.id,car.id);
    assert.equal(r.documents[0].doc.transcription,car.vin);
    // Seven peers when the class has that many models; AWD cars only compare with other AWD claims.
    const peers=new Set(buyerCars.filter(c=>c.bodyStyle===style && (!requireAwd || c.claimed.drivetrain==="AWD")).map(c=>c.claimed.make+c.claimed.model));
    assert.equal(r.rows.length,Math.min(7,peers.size));
    assert.ok(r.rows.every(row=>row.car.bodyStyle===style && row.audit.identity));
    assert.ok(await verifyReport(r.search,anyBudget.budget,r.reports[0].report,style,requireAwd));
    assert.ok(!await verifyReport(r.search,anyBudget.budget,r.reports[0].report,undefined,requireAwd));
  }
});

test("typed VIN requires separate consent and no model, photo or dealer",async()=>{
  const typed={images:[],listingVin:vin.toLowerCase(),read:()=>assert.fail()};
  const r=await personal(typed);
  assert.equal(r.match,"typed");
  assert.equal(r.record.model,"Rogue");
  assert.equal(personalDecision(r).ok,true);
  const declined=await personal({...typed,approve:()=>false,send:()=>assert.fail()});
  assert.equal(declined.record,undefined);
  await assert.rejects(personal({images:[]}),/Enter a VIN/);
});

test("sample VINs, including the original photo and listing, stay out of live lookups",async()=>{
  for (const n of [vin,...sampleCars.slice(0,7).map(c=>c.vin)]) {
    await assert.rejects(sendLive([n]),/Sample data/);
  }
});

test("the live VIN path verifies the approved number and the exact NHTSA response source",async()=>{
  const approved=[];
  const r=await personal({images:[],listingVin:vin,mode:"live",approve:n=>{approved.push(n);return true;},
    send:async numbers=>{
      assert.deepEqual(numbers,approved);
      const response=await sampleBatch(numbers);
      response.audits[0].source="https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/"+vin+"?format=json";
      return response;
    }});
  assert.equal(r.record.drivetrain,"AWD");
  assert.equal(approved.length,1);
});

test("a connected dealer receives the selected model, with no sample id or unrelated lookup",async()=>{
  const vehicle=buyerCars.find(c=>c.claimed.model==="GLC-Class" && c.claimed.year===2016);
  const api=services({url:"https://dealer.example/a",branch:"c",model:"local",mode:"live",vehicle});
  const fetchPeer=async(address,options={})=>{
    const path=new URL(address).pathname;
    const args=options.body && JSON.parse(options.body);
    if (args) assert.deepEqual(args,{bodyStyle:vehicle.bodyStyle,make:"Mercedes-Benz",model:"GLC-Class",year:2016});
    return Response.json(gallery(path,args));
  };
  await assert.rejects(investigate({...api,fetchPeer,consent,send:()=>assert.fail()}),/No eligible AWD listing/);
});

test("separate VIN and badge photos yield one lookup and never export pixels",async()=>{
  const reads=[],lookups=[];
  const r=await personal({images:["vin-pixels","badge-pixels"],listingVin:vin,
    read:async pixels=>{reads.push(pixels);return reads.length===1?photo():badge;},
    send:vins=>{lookups.push(vins);return sampleBatch(vins);}});
  assert.deepEqual(reads,["vin-pixels","badge-pixels"]);
  assert.deepEqual(lookups,[[vin]]);
  assert.equal(r.documents.length,2);
  assert.equal(r.match,"same");
  assert.ok(!JSON.stringify(r).includes("pixels"));
  assert.equal(personalDecision(r).title,"AWD supported");
});

test("a badge and a typed VIN can disagree and two distinct photo VINs stop the lookup",async()=>{
  const r=await personal({listingVin:sampleCars[0].vin,read:async()=>badge});
  assert.equal(r.record.drivetrain,"4x2");
  assert.equal(personalDecision(r).title,"Badge and VIN disagree");
  const two=await personal({images:["one","two"],read:async p=>photo(p==="one"?vin:sampleCars[0].vin),
    approve:()=>assert.fail(),send:()=>assert.fail()});
  assert.equal(two.match,"ambiguous");
  assert.equal(two.record,undefined);
});

test("sample VINs, listing IDs and model-year combinations are unique across the catalog",()=>{
  const count=key=>new Set(sampleCars.map(key)).size;
  assert.equal(count(c=>c.id),sampleCars.length);
  assert.equal(count(c=>c.vin),sampleCars.length);
  assert.equal(count(c=>[c.claimed.make,c.claimed.model,c.claimed.year].join("/")),sampleCars.length);
  assert.ok(count(c=>c.claimed.make)>=17);
  assert.ok(count(c=>c.claimed.model)>=41);
  assert.equal(count(c=>c.claimed.year),12);
  for (const car of sampleCars) {
    assert.equal(vinOf(car.vin),car.vin);
    assert.equal(car.vin[9],"ABCDEFGHJKLMNPRSTVWXY123456789"[car.claimed.year-2010]);
  }
});

test("engine options use distinct EPA records for the selected model year only",async()=>{
  const missing=[];
  for (const {claimed} of sampleCars) {
    const options=await engineOptions(claimed);
    if (!options.length) missing.push([claimed.year,claimed.make,claimed.model].join(" "));
    assert.equal(new Set(options.map(o=>o.label)).size,options.length);
    for (const option of options) assert.ok(option.source.startsWith("https://www.epa.gov/"));
  }
  assert.deepEqual(missing,["2021 Nissan Pathfinder"]);
  const rogue=await engineOptions({make:"Nissan",model:"Rogue",year:2019});
  assert.deepEqual(rogue.map(o=>o.hp),[145,170]); // Excludes the Rogue Sport
});

test("the picker also recognizes historical manufacturer groups and electric models",async()=>{
  for (const [make,model,year] of [["Ford","Escape",2009],["Lucid","Air",2024],["smart","Fortwo",2012],["Mercedes-Benz","GLC-Class",2016]]) {
    assert.ok((await engineOptions({make,model,year})).length,make+" "+model);
  }
});

test("manual engine notes stay out of agent messages",async()=>{
  const api=services({branch:"c",model:"local",mode:"demo",targetId:"C103"});
  const enginePreference={manual:true,label:"My own engine note"};
  const r=await investigate({...api,consent,enginePreference});
  assert.equal(r.enginePreference.label,enginePreference.label);
  assert.ok(!JSON.stringify(r.decisions).includes(enginePreference.label));
});

test("research narrows powertrains and fuel rows using the specifications available",async()=>{
  const kia=await engineOptions({make:"Kia",model:"Seltos",year:2026});
  const engine=kia.find(o=>o.hp===190);
  assert.ok(matchesEngine(engine,{engine:"1.6 L 4-cylinder",horsepower:"190"}));
  assert.ok(matchesEngine(engine,{engineDisplacementL:1.6,cylinders:4}));
  assert.ok(!matchesEngine(engine,{engineDisplacementL:2,cylinders:4}));
  assert.ok(!matchesEngine(engine,{engine:"1.6 L 4-cylinder",horsepower:"145"}));
  assert.ok(!matchesEngine(engine,{engine:"1.6 L 4-cylinder",powertrain:"Hybrid"}));
  const [motor]=await engineOptions({make:"Tesla",model:"Model Y",year:2023});
  assert.ok(matchesEngine(motor,{powertrain:"EV"}));
  assert.ok(!matchesEngine(motor,{engine:"1.6 L",powertrain:"Gasoline"}));
});

test("an engine preference reaches the buyer agent and receipts without changing VIN evidence",async()=>{
  const target=sampleCars.find(c=>c.id==="S16-2021");
  const engines=await engineOptions(target.claimed);
  assert.deepEqual(engines.map(o=>o.hp),[181,248,382,473]);
  const enginePreference=engines[2];
  const api=services({branch:"c",model:"local",mode:"demo",targetId:target.id});
  const r=await investigate({...api,consent,...anyBudget,enginePreference});
  assert.equal(r.decisions[0].state.preferredEngine,enginePreference.label);
  assert.deepEqual(r.enginePreference,enginePreference);
  assert.equal(r.focus.audit.drive,"4x2");
  assert.equal(r.status,"alternative");
});

test("generated VINs stay in the sample provider, including the final year of a new model",async()=>{
  const target=sampleCars.find(({claimed:c})=>c.make==="Kia" && c.model==="Seltos" && c.year===2026);
  assert.ok(sampleOnly(target.id));
  await assert.rejects(sendLive([target.vin]),/Sample data/);
  const response=await sampleBatch([target.vin]);
  assert.equal(response.audits[0].decoded.year,2026);
  const r=await investigate({...services({branch:"b",model:"local",mode:"demo",targetId:target.id,photoKind:"badge_photo"}),consent,...anyBudget});
  assert.equal(r.focus.car.id,target.id);
  assert.equal(r.documents[0].doc.type,"badge");
  assert.equal(new Set(r.rows.map(row=>row.car.claimed.model)).size,7);
});

test("all listings request their own photo and stay inside the original check budget",async()=>{
  for(const car of sampleCars) {
    const api=services({branch:"a",model:defaultModel,mode:"demo",targetId:car.id,photoKind:"vin_photo",
      resolvePhoto:()=>{throw Error("No external calls in tests");}});
    let reads=0;
    const result=await investigate({...api,consent,...anyBudget,decide:localDecision,approveNew:()=>true,
      inspectPhoto:async(doc,selected)=>{
        assert.equal(doc.sample,"vin");
        assert.equal(selected.id,car.id);
        reads++;
        return photo(sampleVin(selected));
      }});
    assert.equal(reads,1);
    assert.equal(result.focus.car.id,car.id);
    assert.equal(result.documents[0].doc.transcription,sampleVin(car));
    assert.equal(Boolean(result.corrected),car.id==="C101");
    assert.equal(result.focus.audit.identity,true);
    assert.equal(result.reports[0].report.summary.matched,7);
    assert.deepEqual(result.reports[0].report.receipts.map(b=>b.vins.length),[5,2]);
    const verified=sampleOnly(car.id)?result.focus.audit.drive==="AWD":["C101","C103","C106","C108"].includes(car.id);
    const alternative=result.rows.some(row=>row!==result.focus && row.audit.drive==="AWD");
    assert.equal(result.status,verified?"shortlist":alternative?"alternative":"pending",car.id);
  }
});

test("no substitution of a missing listing and no vision without permission",async()=>{
  const api=services({branch:"a",model:"local",mode:"demo",targetId:"unknown"});
  await assert.rejects(investigate({...api,consent}),/selected listing/);
  await assert.rejects(investigate({...api,consent:{...consent,photo:false},inspectPhoto:async()=>badge}),/permission/);
  await assert.rejects(personal({consent:false}),/permission/);
});

test("a badge cannot override 4x2 and never triggers another VIN lookup",async()=>{
  const api=services({branch:"b",model:"local",mode:"demo",targetId:"C105",photoKind:"badge_photo"});
  const result=await investigate({...api,consent,inspectPhoto:async doc=>{
    assert.equal(doc.sample,"badge");return badge;
  },approveNew:()=>assert.fail("Unexpected VIN")});
  assert.equal(result.status,"alternative");
  assert.equal(result.focus.car.id,"C105");
  assert.equal(result.documents[0].doc.label,"AWD");
  assert.equal(result.corrected,undefined);
});

test("C103 cannot be shortlisted when its badge conflicts with the AWD record",async()=>{
  const api=services({branch:"b",model:"local",mode:"demo",targetId:"C103",photoKind:"badge_photo"});
  for (const [label,expected] of [[" fwd ","FWD"],["2WD","2WD"],["AWD","AWD"]]) {
    const result=await investigate({...api,consent,inspectPhoto:async()=>({type:"badge",label})});
    const state=result.decisions.find(d=>d.state.stage==="seller").state;
    assert.equal(result.focus.audit.comparison,"confirmed");
    assert.equal(result.status==="shortlist",expected==="AWD",label);
    assert.equal(state.badge,expected);
    assert.equal(state.allowed.includes("shortlist"),expected==="AWD");
    if (expected!=="AWD") assert.notEqual(result.chosen?.car.id,"C103");
  }
});

test("an image failure cannot silently fall back to the sample VIN",async()=>{
  const api=services({branch:"a",model:"local",mode:"demo",photoKind:"vin_photo"});
  const result=await investigate({...api,consent,inspectPhoto:async()=>{throw Error("Photo reader unavailable");}});
  assert.equal(result.status,"error");
  assert.equal(result.documents.length,0);
  assert.equal(result.chosen,undefined);
});

test("unreadable, bad checksum, multiple or badge-only readings never reach the auditor",async()=>{
  for(const doc of [photo("5N1AT2MV9KC000001"),photo(vin+" "+vin),photo("too short"),badge,
    parsePhoto('{"kind":"other","vin":"5N1AT2MV8KC000001"}')]) {
    assert.equal(doc.transcription,undefined);
    const r=await personal({read:async()=>doc,approve:()=>assert.fail(),send:()=>assert.fail()});
    assert.equal(r.record,undefined);
  }
});

test("the buyer can decline a new VIN without disclosing the number or storing pixels",async()=>{
  const r=await personal({listingVin:sampleCars[0].vin,approve:()=>false,send:()=>assert.fail()});
  assert.equal(r.match,"different");
  assert.equal(r.approved,false);
  assert.ok(!JSON.stringify(r).includes("pixels-only"));
});

test("the buyer may verify a photo alone or compare it with a listing",async()=>{
  for (const listingVin of [undefined,vin,sampleCars[0].vin]) {
    const r=await personal({listingVin});
    assert.equal(r.match,!listingVin?"unlisted":listingVin===vin?"same":"different");
    assert.equal(r.record.drivetrain,"AWD");
    assert.equal(r.record.model,"Rogue");
  }
  await assert.rejects(personal({listingVin:"invalid",read:()=>assert.fail()}),/invalid/);
});

test("personal photos require one exact matching record from the selected provider",async()=>{
  assert.equal((await personal({mode:"live"})).record,undefined);
  const duplicate=await personal({send:()=>sampleBatch([vin,vin])});
  assert.equal(duplicate.record,undefined);
  const wrong=await personal({send:()=>sampleBatch([sampleCars[0].vin])});
  assert.equal(wrong.record,undefined);
});
