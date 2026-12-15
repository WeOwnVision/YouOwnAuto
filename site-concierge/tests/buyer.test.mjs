import test from "node:test";
import assert from "node:assert/strict";
import { investigate } from "../buyer/flow.js";
import { services } from "../buyer/adapters.js";
import { sampleBatch, inventory } from "../buyer/demo.js";
import { parseDecision } from "../buyer/agent.js";
import { connect } from "../buyer/peer.js";
import { budget, defaultModel, models } from "../buyer/policy.js";
import { activity, previews, sellerReply } from "../buyer/presentation.js";
import { targets, verifyReport, supported } from "../lib/vin-evidence.js";

const run=(branch="a",overrides={})=>investigate({
  ...services({branch,mode:"demo",model:"local"}),
  consent:{gallery:true,listingVins:true},approveNew:()=>true,...overrides
});

test("the hosted default requires model consent even with simulated VINs",async()=>{
  assert.equal(defaultModel,"qwen/qwen3.8-flash");
  assert.equal(models[defaultModel],"Qwen 3.8 Flash");
  await assert.rejects(run("a",{model:defaultModel}),/Permission/);
});

test("photo branch checks the new VIN separately and keeps both records",async()=>{
  let request;
  const r=await run("a",{approveNew:(...vins)=>{request=vins;return true;}});
  assert.equal(r.status,"shortlist");
  assert.equal(r.focus.audit.comparison,"conflict");
  assert.deepEqual(r.reports.map(x=>x.report.receipts.map(b=>b.vins.length)),[[5,2],[1]]);
  assert.deepEqual(request,["5N1AT2MV8KC000001",inventory[0].vin]);
  assert.equal(r.chosen.car.vin,request[0]);
  assert.ok(supported(r.corrected.audit));
  assert.deepEqual(r.excluded.map(x=>x.reason),["drive"]);
});

for (const [branch,label] of [["b","badge"],["c","no document action"]]) {
  test(label+" cannot override the decoded drivetrain",async()=>{
    const r=await run(branch);
    assert.equal(r.documents.length,branch==="b" ? 1 : 0);
    assert.equal(r.corrected,undefined);
    assert.equal(r.status,"alternative");
    assert.equal(r.chosen.car.askingPrice,18600);
    assert.ok(supported(r.chosen.audit));
  });
}

test("no gallery, VIN or model access before the applicable permission",async()=>{
  let calls=0;
  for (const consent of [{gallery:true},{listingVins:true},{gallery:true,listingVins:true}]) {
    await assert.rejects(run("a",{consent,model:"openai/gpt-6-luna",fetchPeer:()=>calls++}),/Permission/);
  }
  assert.equal(calls,0);
});

test("declining a different VIN prevents it from reaching the auditor",async()=>{
  const sent=[];
  const r=await run("a",{approveNew:()=>false,send:vins=>{sent.push(...vins);return sampleBatch(vins);}});
  assert.equal(sent.length,7);
  assert.ok(!sent.includes("5N1AT2MV8KC000001"));
  assert.equal(r.status,"alternative");
  assert.equal(r.reports.length,1);
  assert.equal(sellerReply(r).value,"Declined");
});

test("seller tiles preview distinct scenarios and report the actual reply even for the same pick",async()=>{
  assert.equal(new Set([previews.a,previews.b,previews.c]).size,3);
  const photo=await run("a"), badge=await run("b"), none=await run("c");
  assert.deepEqual(sellerReply(photo),{label:"New VIN",value:"AWD",detail:photo.corrected.car.vin});
  assert.equal(badge.chosen.car.vin,none.chosen.car.vin);
  assert.equal(sellerReply(badge).value,"AWD badge");
  assert.equal(sellerReply(none).value,"No documents");
});

test("an unavailable build sheet does not display a simulated photo",async()=>{
  const r=await run("a",{decide:({stage})=>({action:({intent:"search",listing:"build_sheet",seller:"review"})[stage]})});
  assert.equal(sellerReply(r).value,"Unavailable");
});

test("only high-level activity is displayed while the full audit stays in the receipts",async()=>{
  const r=await run("b");
  assert.deepEqual(r.events.map(activity).filter(Boolean),[
    "Checking VIN records","Reviewing AWD evidence","Asking for a VIN photo","Comparing other SUVs"
  ]);
  assert.deepEqual(r.events.filter(e=>e.kind==="batch").map(e=>e.matched),[5,7]);
  assert.ok(r.events.some(e=>e.kind==="decision" && e.decision.reason));
});

test("a partial response retries only missing VINs and receipts reproduce the count",async()=>{
  const batches=[];
  const r=await run("c",{retryMissing:true,send:vins=>{
    batches.push(vins);
    return sampleBatch(batches.length===2 ? vins.slice(0,1) : vins);
  }});
  assert.deepEqual(batches.map(b=>b.length),[5,2,1]);
  assert.deepEqual(batches[2],batches[1].slice(1));
  const {report}=r.reports[0];
  assert.equal(report.summary.matched,7);
  assert.equal(await verifyReport(r.search,budget,report),true);
  report.summary.matched=8;
  assert.equal(await verifyReport(r.search,budget,report),false);
});

test("bounded checks leave unsent cars visible",async()=>{
  const r=await run("c",{maxBatches:1});
  const {summary}=r.reports[0].report;
  assert.equal(summary.matched,5);
  assert.equal(summary.complete,false);
  assert.equal(summary.results.filter(x=>x.status==="unsent").length,2);
});

test("price ceiling, check digit and duplicate VIN are enforced",()=>{
  const car=inventory[0];
  const plan=targets({results:[car,{...car},{...car,askingPrice:22000},{...car,vin:"5N1AT2MT0KC000001"}],truncated:false},budget);
  assert.equal(plan.cars.length,1);
  assert.deepEqual(plan.excluded.map(e=>e.reason),["duplicate","price","vin"]);
  assert.equal(plan.open,true);
});

test("neither the model nor the dealer may bypass the allowed actions",async()=>{
  assert.throws(()=>parseDecision('{"action":"shortlist","reason":"ok"}',{allowed:["stop"]}),/allowed/);
  await assert.rejects(run("a",{decide:({stage})=>({action:stage==="intent"?"search":"shortlist"})}),/consent/);
  await assert.rejects(connect("https://dealer.example/sales",true,async()=>Response.json({
    actions:{agentTools:["search_listings"],read:{search_listings:"https://other.example/listings"}}
  })),/outside/);
});

test("a provider failure preserves evidence without switching to a local decision",async()=>{
  const r=await run("a",{decide:({stage})=>{
    if (stage==="intent") return {action:"search"};
    throw Error("HTTP 504");
  }});
  assert.equal(r.status,"error");
  assert.equal(r.error,"HTTP 504");
  assert.equal(r.reports[0].report.summary.matched,7);
  assert.equal(r.chosen,undefined);
});

test("sample results cannot be presented as live",async()=>{
  await assert.rejects(run("a",{mode:"live"}),/Unexpected source/);
});
