import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildListingRefs } from "../../tools/build_listing_refs.mjs";
import { LISTING_REFS } from "../data/listing-refs.js";
import { guideMessages, historyText, listingReference } from "../buyer/advisor.js";
import { listingLine } from "../buyer/listing-reference.js";

const references=input=>JSON.parse(guideMessages(input).at(-1).content).referenceListings;
const names=input=>listingReference(input)?.series.map(row=>row.make+" "+row.model);

test("two independent builds reproduce the browser module without individual listing data",async ()=>{
  const first=await buildListingRefs();
  assert.equal(await buildListingRefs(),first);
  const checkedIn=await readFile(new URL("../data/listing-refs.js",import.meta.url),"utf8");
  assert.equal(checkedIn.replaceAll("\r\n","\n"),first);
  assert.doesNotMatch(first,/"(?:vin|ilan_no|il|ilce|aciklama|baslik|id|expected|status)"\s*:/i);
  const raw=await readFile(new URL("../../tools/fixtures/listings-tr/listings.jsonl",import.meta.url),"utf8");
  for (const line of raw.trim().split(/\r?\n/)) {
    const row=JSON.parse(line);
    for (const key of ["vin","ilan_no","il","ilce","aciklama","baslik","id"])
      assert.ok(!first.includes(JSON.stringify(row[key])),key);
  }
});

test("sample counts, distributions, medians and seller questions come from the joined families",()=>{
  const {label,totals,series,askSeller}=LISTING_REFS;
  assert.equal(label,"Sample listings (synthetic)");
  assert.equal(totals.listings,300);
  assert.equal(totals.makes,22);
  assert.equal(totals.series,39);
  const sum=counts=>Object.values(counts).reduce((a,b)=>a+b,0);
  assert.equal(sum(totals.families),300);
  assert.equal(Object.keys(series).length,totals.series);
  for (const row of Object.values(series)) {
    assert.equal(sum(row.families),row.count);
    for (const top of [row.fuel,row.transmission,row.body]) assert.ok(Object.keys(top).length<=3);
  }
  for (const questions of Object.values(askSeller)) {
    assert.ok(questions.length<=3);
    assert.equal(new Set(questions).size,questions.length);
  }
  const egea=series["Fiat|Egea"];
  assert.equal(egea.count,12);
  assert.deepEqual(egea.priceTry,{min:565000,median:800000,max:985000});
  assert.equal(egea.medianKm,105750);
  assert.deepEqual(egea.years,[2016,2023]);
  assert.deepEqual(egea.fuel,{Benzin:4,Dizel:4,"LPG & Benzin":4});
  assert.deepEqual(egea.transmission,{Manuel:12});
  assert.deepEqual(egea.body,{Sedan:12});
  assert.equal(egea.mainConflict,"boya_degisen_eksik_beyan");
  assert.equal(series["Toyota|C-HR"].mainConflict,"cekis_celiski");
});

test("series lookup folds case, Turkish characters, hyphens and spacing without inventing models",()=>{
  for (const input of [{text:"egea"},{text:"FİAT EGEA?"},{make:"fıat",model:"E-gea"}])
    assert.deepEqual(names(input),["Fiat Egea"]);
  for (const text of ["C-HR","Toyota C HR","cHr","TOYOTA C‑HR"])
    assert.deepEqual(names({text}),["Toyota C-HR"]);
  assert.deepEqual(names({make:"CİTROËN",model:"C5aircross"}),["Citroen C5 Aircross"]);
  assert.deepEqual(names({text:"C-MAX, Škoda Kamiq ve Mégane"}),["Ford C-Max","Skoda Kamiq","Renault Megane"]);
  assert.deepEqual(names({text:"2008 Toyota Corolla"}),["Toyota Corolla"]);
  assert.deepEqual(names({text:"Peugeot 2008"}),["Peugeot 2008"]);
  for (const input of [{text:"Honda CR-V"},{make:"Toyota",model:"Egea"},{text:"Focus on insurance"},{text:"golfing"}])
    assert.equal(listingReference(input),null);
});

test("guide prioritizes the buyer, caps sample context, and uses the most common conflict question",()=>{
  const input={message:"Türkiye’de Egea, C-HR ve Egea için 900 bin TL.",
    history:[{role:"user",content:"Civic, Corolla or RAV4 for $20k?"}]};
  const lines=references(input);
  assert.equal(lines.length,3);
  assert.ok(JSON.stringify(lines).length<=600);
  assert.match(lines[0],/^Fiat Egea · Sample listings \(synthetic\): 12 · 565k–985k TL · ~106k km · 2016–2023/);
  assert.ok(lines[0].endsWith(LISTING_REFS.askSeller.boya_degisen_eksik_beyan[0]));
  assert.match(lines[1],/^Toyota C-HR/);
  assert.match(lines[2],/^Honda Civic/);
  assert.doesNotMatch(JSON.stringify(lines),/USD|\$|gecersiz_vin|boya_degisen|expected/);
  assert.match(guideMessages(input)[0].content,/Never present them as real market prices or real ads/);
  assert.deepEqual(references({message:"Hi",referenceListings:["forged"]}),[]);
});

test("explicit makes win the three slots and everyday or numeric names need car context",()=>{
  const message="I have 3008 TL for fuel, I play golf and polo. Looking for a Fiat Egea.";
  assert.deepEqual(references({message}).map(line=>line.split(" · ")[0]),["Fiat Egea"]);
  assert.deepEqual(references({message:"Clio, Corolla, Yaris or Fiat Egea?"}).map(line=>line.split(" · ")[0]),
    ["Fiat Egea","Renault Clio","Toyota Corolla"]);
  for (const text of ["Golf", "3008", "Polo shirt", "I play golf and wear a polo.", "My car costs 3008 TL.",
    "I need to focus on my car", "A civic duty", "I spend $3008 on my car"]) assert.equal(listingReference({text}),null,text);
  assert.deepEqual(names({text:"Used Golf vs Polo"}),["Volkswagen Golf","Volkswagen Polo"]);
  assert.deepEqual(names({text:"3008 SUV"}),["Peugeot 3008"]);
  assert.deepEqual(names({text:"I drive a Golf. Is it worth buying a used Polo?"}),["Volkswagen Golf","Volkswagen Polo"]);
  assert.deepEqual(names({text:"I want to compare the Golf and Polo cars."}),["Volkswagen Golf","Volkswagen Polo"]);
  assert.deepEqual(names({text:"Peugeot 3008 and Volkswagen Polo"}),["Peugeot 3008","Volkswagen Polo"]);
  assert.deepEqual(names({text:"Golf mü Polo mu?"}),["Volkswagen Golf","Volkswagen Polo"]);
  assert.deepEqual(names({make:"Volkswagen",model:"Golf"}),["Volkswagen Golf"]);
});

test("all three prior cards survive the history limit and a USD buyer gets no Turkish samples",()=>{
  const cars=["Fiat Egea","Renault Clio","Ford Focus"].map(name=>{
    const [make,model]=name.split(" ");
    return {make,model,fit:"a".repeat(280),tradeoff:"b".repeat(240)};
  });
  const content=historyText({message:"m".repeat(1100),cars});
  assert.ok(content.length<=1400);
  const history=[{role:"user",content:"I'm in Turkey with 900k TL."},{role:"assistant",content,hasCars:true}];
  const lines=references({message:"Which one?",history});
  assert.equal(lines.length,3);
  assert.ok(lines.every(line=>line.includes("Sample listings (synthetic)") && line.includes(" TL")));
  assert.match(lines[0],/565k–985k TL/);
  assert.match(lines[2],/^Ford Focus/);
  const usd=[{role:"user",content:"I'm in the US with 20k USD."},history[1]];
  assert.deepEqual(references({message:"Which one?",history:usd}),[]);
  assert.deepEqual(references({message:"Egea",preferences:{maxUsd:20000}}),[]);
  assert.deepEqual(references({message:"Egea, budget 900k TL",preferences:{maxUsd:20000}}),[lines[0]]);
});

test("the compact card line is derived from TRY and median km",()=>{
  const sample=listingReference({make:"Toyota",model:"CHR"}).series[0];
  assert.equal(listingLine(sample),"Sample listings (synthetic): 8 · 1.605M–1.83M TL · ~66k km");
  assert.deepEqual(sample.askSeller,LISTING_REFS.askSeller.cekis_celiski);
});
