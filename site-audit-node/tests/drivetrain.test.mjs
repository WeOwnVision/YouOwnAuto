import test from "node:test";
import assert from "node:assert/strict";
import { NhtsaAuditor } from "../lib/nhtsa-auditor.js";
import { ClaimDiffEngine } from "../lib/claim-diff.js";

test("AWD aliases require explicit AWD evidence while a 4WD claim can match 4WD",()=>{
  const compare=(claim,drive)=>ClaimDiffEngine.diffVehicleClaims({drivetrain:claim},{drivetrain:drive})
    .fields.find(field=>field.field==="drivetrain").status;
  for (const claim of ["AWD","All-Wheel Drive","All Wheel Drive","  aLl  WHEEL   drive  "]) {
    for (const drive of ["4WD","4x4","4WD/4-Wheel Drive/4x4","quattro",""]) {
      assert.equal(compare(claim,drive),"unverified",claim+" vs "+drive);
    }
    for (const drive of ["FWD","RWD","4x2"]) assert.equal(compare(claim,drive),"mismatch");
    for (const drive of ["AWD","All Wheel Drive"]) assert.equal(compare(claim,drive),"verified");
  }
  assert.equal(compare("4WD","4WD"),"verified");
});

const vin="5N1AT2MTXKC000001";
async function audit(row) {
  const calls=[];
  const result=await NhtsaAuditor.batchAuditVins([{vin,claimed:{drivetrain:"AWD"}}],{
    driveOnly:true,fetchImpl:async url=>{
      calls.push(url);
      return Response.json({Results:[{VIN:vin,ErrorCode:"0",Make:"NISSAN",Model:"Rogue",ModelYear:"2019",...row}]});
    }
  });
  assert.deepEqual(calls,["https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/"+vin+"?format=json"]);
  return result.audits[0];
}

test("drivetrain scope only calls vPIC and distinguishes 4WD from explicit AWD",async()=>{
  for (const [DriveType,status] of [["4x2","mismatch"],["4WD","unverified"],["4WD/4-Wheel Drive/4x4","unverified"],["AWD","verified"]]) {
    const a=await audit({DriveType});
    assert.ok(a.ok);
    assert.equal(a.decoded.vin,vin);
    assert.equal(a.claimDiff.fields.find(x=>x.field==="drivetrain").status,status);
    assert.ok(a.source.includes(vin) && Number.isFinite(Date.parse(a.at)));
  }
});

test("a mismatched VIN or vPIC error invalidates an otherwise positive result",async()=>{
  for (const row of [{VIN:"5N1AT2MV8KC000001"},{ErrorCode:"1"},{ErrorCode:""}]) {
    const a=await audit({DriveType:"AWD",...row});
    assert.equal(a.ok,false);
    assert.equal(a.decoded,undefined);
  }
});
