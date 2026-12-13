import test from "node:test";
import assert from "node:assert/strict";
import { NhtsaAuditor } from "../lib/nhtsa-auditor.js";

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
