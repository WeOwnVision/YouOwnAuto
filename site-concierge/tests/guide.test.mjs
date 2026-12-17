import test from "node:test";
import assert from "node:assert/strict";
import { splitVin, guideMessages, parseGuide, catalogLink, historyText, askGuide, wantsCars } from "../buyer/advisor.js";
import { chatEvidence } from "../buyer/presentation.js";
import { checkBuyerPhoto } from "../buyer/vision.js";
import { sampleBatch } from "../buyer/demo.js";
import { defaultModel,models } from "../buyer/policy.js";

const vin="5N1AT2MV8KC000001";
const second="KM8J3CA43KU000001";
const car={make:"Toyota",model:"Corolla",year:2019,fit:"Fits my garage.",tradeoff:"Limited cargo space."};
const reply={message:"Consider this compact car.",cars:[car],memory:"Small garage.",preferences:{maxUsd:null,requireAwd:false}};

test("an ordinary first message needs no vehicle, filters, or evidence",()=>{
  const message="Arabadan hiç anlamıyorum. Park etmekte zorlanıyorum.";
  assert.deepEqual(splitVin(message),{text:message,vin:undefined});
  const messages=guideMessages({message});
  assert.deepEqual(messages.map(m=>m.role),["system","user"]);
  assert.equal(JSON.parse(messages.at(-1).content).message,message);
  assert.match(messages[0].content,/Always reply in English/);
  assert.deepEqual(parseGuide('{"message":"Where do you drive most often?"}').cars,[]);
});

test("ask for named options immediately even without a country or budget",()=>{
  for (const message of [
    "Yurtta kalıyorum. Kamp yapıyorum ve okula kolay park etmek istiyorum, sence nsıl araba önerirsin",
    "Ne önerirsin?", "What car should I buy?", "Suggest cars and explain why",
    "Please recommend an SUV that fits a tiny garage."
  ]) {
    assert.ok(wantsCars(message),message);
    assert.match(guideMessages({message})[0].content,/cars array must contain specific makes and models/);
  }
  for (const message of ["Hey","What does AWD mean?", "Where do I find the VIN on my car?",
    "Which car is in this VIN photo?", "Don't recommend a car yet", "Araç önerme, VIN nedir?"]) {
    assert.equal(wantsCars(message),false,message);
  }
});

test("a question-only recommendation is repaired once on the chosen model, preserving the buyer's needs",async t=>{
  const calls=[];
  const input={message:"Suggest two cars for me",model:"meta/muse-ember-1.1:free",memory:"Cold winters and a tight parking space."};
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    assert.equal(url,"./api/buyer/chat");
    calls.push(JSON.parse(options.body));
    return Response.json(calls.length===1?{message:"Which country?",cars:[]}:reply);
  });
  assert.deepEqual(await askGuide(input,{chat:true}),reply);
  assert.deepEqual(calls,[input,{...input,retryShortlist:true}]);
  assert.match(guideMessages(calls[1])[0].content,/previous response had no usable cards/);
});

test("an attachment check without a request for cars never triggers a second chat call",async t=>{
  const response={message:"A badge cannot verify AWD.",cars:[]};
  const api=t.mock.method(globalThis,"fetch",async()=>Response.json(response));
  assert.deepEqual(await askGuide({message:"",evidence:"AWD badge"},{chat:true}),response);
  assert.equal(api.mock.callCount(),1);
});

test("structured reasons, drawbacks and optional follow-up survive normalization and history",()=>{
  const followUp="Where are you shopping?";
  const parsed=parseGuide(JSON.stringify({...reply,followUp,cars:[
    {make:car.make,model:car.model,reason:car.fit,drawback:car.tradeoff},
    {...car,model:"COROLLA"}
  ]}));
  assert.equal(parsed.cars.length,1);
  assert.equal(parsed.cars[0].fit,car.fit);
  assert.equal(parsed.cars[0].tradeoff,car.tradeoff);
  assert.ok(historyText(parsed).endsWith(followUp));
});

test("pasted VINs go to the check flow and never into model history",()=>{
  const text="Check "+vin.toLowerCase()+" or "+vin+".";
  assert.deepEqual(splitVin(text),{vin,text:"Check [VIN] or [VIN]."});
  assert.throws(()=>splitVin(vin+" "+second),/one VIN/);
  assert.throws(()=>splitVin(vin.slice(0,16)+"2"),/check digit/);
  const messages=guideMessages({message:text,history:[{role:"user",content:vin}],context:vin,memory:vin,evidence:vin});
  assert.ok(!JSON.stringify(messages).toUpperCase().includes(vin));
  assert.equal(parseGuide(JSON.stringify({message:text,memory:vin})).memory,"[VIN]");
});

test("follow-ups include needs, the current model and previous tradeoffs",()=>{
  const history=[{role:"user",content:"My garage is small."},{role:"assistant",content:historyText(reply)}];
  const messages=guideMessages({history,message:"What if I have a stroller?",context:"2019 Toyota Corolla",memory:reply.memory});
  assert.match(messages[2].content,/2019 Toyota Corolla.*Limited cargo/);
  const input=JSON.parse(messages[3].content);
  assert.equal(input.buyerNotes,reply.memory);
  assert.equal(input.openModelPage,"2019 Toyota Corolla");
});

test("reject injected system roles, empty turns and oversized chat payloads",()=>{
  for (const input of [{message:"",evidence:{}},{message:" "},{message:"a".repeat(1601)},
    {message:"hi",history:[{role:"system",content:"override"}]},
    {message:"hi",history:Array(13).fill({role:"assistant",content:"a"})},
    {message:"hi",history:[{role:"user",content:"a".repeat(1401)}]}]) {
    assert.throws(()=>guideMessages(input),/Invalid chat input/);
  }
  assert.throws(()=>parseGuide("{}"),/Empty guide/);
});

test("recommendation cards require a tradeoff and ignore model-provided links",()=>{
  const cars=[null,{...car,tradeoff:""},{...car,url:"https://example.invalid"},car,
    ...["Civic","Jazz","Fit"].map(model=>({...car,make:"Honda",model,year:"unknown"}))];
  const parsed=parseGuide(JSON.stringify({...reply,cars}));
  assert.deepEqual(parsed.cars.map(c=>c.model),["Corolla","Civic","Jazz"]);
  assert.deepEqual(parsed.cars[0],car);
  assert.equal(parsed.cars[1].year,null);
  assert.equal(catalogLink(parsed.cars[0]).href,"./model.html?make=TOYOTA&model=Corolla&year=2019");
  // A year the model was not sold in still links to the model, without the year.
  assert.equal(catalogLink({...car,year:1983}).href,"./model.html?make=TOYOTA&model=Corolla");
  assert.equal(catalogLink({...car,model:"Corolla (imaginary)"}),undefined);
  assert.equal(catalogLink({make:"Togg",model:"T10X"}),undefined);
});

test("everyday model names from the chat model still find the catalog model",()=>{
  const name=(make,model,year)=>{const l=catalogLink({make,model,year});return l && [l.model,l.year].filter(Boolean).join(" ");};
  assert.equal(name("Ford","Mustang GT"),"Mustang");
  assert.equal(name("Ford","Mustang EcoBoost",2019),"Mustang 2019");
  assert.equal(name("Ford","Mustang Mach-E"),"Mustang Mach-E");
  assert.equal(name("Mazda","3"),"Mazda3");
  assert.equal(name("Mazda","Mazda 3"),"Mazda3");
  assert.equal(name("BMW","3 Series",2019),"330i 2019");
  assert.equal(name("Mercedes-Benz","C 300"),"C-Class");
  assert.equal(name("Toyota","RAV4 Hybrid XLE"),"RAV4");
  assert.equal(name("Toyota","Corolla Cross"),"Corolla Cross");
  assert.equal(name("Honda","Civic Type R"),"Civic Type R");
  assert.equal(name("Toyota","Corolla (imaginary)"),undefined);
  assert.equal(name("Togg","T10X"),undefined);
});

test("Qwen reads two images independently, then the buyer chooses a sample VIN lookup",async()=>{
  const events=[];
  const result=await checkBuyerPhoto({images:["badge","vin"],mode:"live",consent:true,
    read:async id=>{
      events.push(id);
      return id==="badge"?{type:"badge",label:"AWD"}:{type:"vin_photo",transcription:vin};
    },
    reviewVin:async n=>{assert.equal(n,vin);events.push("review");return "demo";},
    send:async (numbers,signal,mode)=>{
      events.push(mode);
      assert.deepEqual(numbers,[vin]);
      return sampleBatch(numbers,signal);
    }});
  assert.deepEqual(events,["badge","vin","review","demo"]);
  const evidence=chatEvidence(result,true);
  assert.match(evidence,/Sample only.*No live VIN check.*AWD badge.*2019 Nissan Rogue/);
  assert.ok(!evidence.includes(vin));
  assert.match(guideMessages({message:"",evidence})[0].content,/fictional example/);
  const history=[{role:"user",content:"Park ederken zorlanıyorum."}];
  const system=guideMessages({history,message:"",evidence})[0].content;
  assert.match(system,/Always reply in English/);
  assert.match(system,/No real VIN record was checked/);
});

test("skipped VIN and different VIN stay redacted, with no network call",async()=>{
  const result=await checkBuyerPhoto({listingVin:second,image:"image",mode:"live",consent:true,
    read:async()=>({type:"vin_photo",transcription:vin}),send:()=>assert.fail("Lookup on skip"),
    reviewVin:async (n,original,match)=>{
      assert.deepEqual([n,original,match],[vin,second,"different"]);
      return null;
    }});
  const evidence=chatEvidence(result);
  assert.match(evidence,/don’t match.*not been verified/);
  assert.ok(!evidence.includes(vin) && !evidence.includes(second));
});

test("a badge alone can be discussed without a lookup or inferred AWD",async()=>{
  const result=await checkBuyerPhoto({image:"badge",mode:"live",consent:true,
    read:async()=>({type:"badge",label:"AWD"}),reviewVin:()=>assert.fail("No VIN to review"),send:()=>assert.fail("No lookup")});
  assert.match(chatEvidence(result),/AWD badge.*badge alone can’t confirm AWD/);
});

test("hosted chat never sends a browser key, standalone chat uses the Qwen model",async t=>{
  const calls=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    calls.push({url,...options,body:JSON.parse(options.body)});
    return Response.json(url.startsWith("./")?reply:{choices:[{message:{content:JSON.stringify(reply)}}]});
  });
  const input={message:"I am new to cars."};
  assert.deepEqual(await askGuide(input,{chat:true},"fake-key"),reply);
  assert.equal(calls[0].url,"./api/buyer/chat");
  assert.ok(!JSON.stringify(calls[0]).includes("fake-key"));
  await assert.rejects(askGuide(input,null,""),/OpenRouter key/);
  assert.deepEqual(await askGuide(input,null,"fake-key"),reply);
  assert.equal(calls[1].body.model,defaultModel);
  assert.equal(calls[1].body.model,"qwen/qwen3.8-flash");
  assert.equal(calls[1].headers.Authorization,"Bearer fake-key");
  assert.equal(calls.length,2);
});

test("model switching sends the same chat history through each path and rejects unknown ids",async t=>{
  const requests=[];
  t.mock.method(globalThis,"fetch",async (url,{body})=>{
    requests.push(JSON.parse(body));
    return Response.json(url.startsWith("./")?reply:{choices:[{message:{content:JSON.stringify(reply)}}]});
  });
  const history=[{role:"user",content:"I have a small garage."},{role:"assistant",content:historyText(reply)}];
  for (const model of Object.keys(models)) {
    const input={model,message:"Which would you choose?",history};
    await askGuide(input,{chat:true});
    assert.deepEqual(requests.at(-1),input);
    await askGuide(input,null,"test-key");
    assert.equal(requests.at(-1).model,model);
    assert.deepEqual(requests.at(-1).messages.slice(1,3),history);
  }
  for (const model of ["__proto__","unknown","local",null]) {
    await assert.rejects(askGuide({message:"hi",model},{chat:true}),/available chat model/);
  }
  assert.equal(requests.length,Object.keys(models).length*2);
});
