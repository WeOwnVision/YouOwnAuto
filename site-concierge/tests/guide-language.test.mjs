import test from "node:test";
import assert from "node:assert/strict";
import { askGuide, guideMessages, looksEnglish } from "../buyer/advisor.js";
import { defaultModel } from "../buyer/policy.js";
import { providers, resetOpenRouterModelsForTest } from "../buyer/providers.js";

const message="Bana araba lazım.";
const turkish={message:"Merhaba! Günlük olarak bu arabayı en çok ne için kullanacaksın?",cars:[]};
const english={message:"You need a car. What will you use the car for most days?",cars:[]};
const rewrite="Your previous reply was not in English. Rewrite the same reply in English.";
const other="vendor/test-model";
const custom=provider=>({model:"custom",custom:{baseUrl:providers[provider].baseUrl,model:"test-chat"}});

for (const [route,selection,key] of [
  ["OpenRouter",{model:defaultModel},"sk-or-test-only"],
  ["Other OpenRouter",{model:"openrouter-other",openRouterModel:other},"sk-or-test-only"],
  ["OpenAI compatible",custom("openai"),"test-only"],
  ["Anthropic",custom("anthropic"),"sk-ant-test-only"],
  ["hosted",{model:defaultModel},""]
]) {
  test(route+" rewrites a Turkish clarification once on the same model",async t=>{
    t.after(resetOpenRouterModelsForTest);
    const calls=[],catalog=[];
    t.mock.method(globalThis,"fetch",async (url,options)=>{
      if (options.method==="GET") {
        catalog.push(url);
        return Response.json({data:[{id:other}]});
      }
      const body=JSON.parse(options.body);
      const hosted=url==="./api/buyer/chat";
      const messages=hosted?guideMessages(body):body.messages;
      calls.push({url,model:body.model,system:body.system ?? messages[0].content,user:JSON.parse(messages.at(-1).content)});
      const reply=calls.length===1?turkish:english;
      if (hosted) return Response.json(reply);
      const content=JSON.stringify(reply);
      return Response.json(route==="Anthropic"?{content:[{type:"text",text:content}]}:{choices:[{message:{content}}]});
    });
    const result=await askGuide({message,...selection},{chat:route!=="OpenRouter"},key);
    assert.equal(result.message,english.message);
    assert.equal(catalog.length,route==="Other OpenRouter"?1:0);
    assert.equal(calls.length,2);
    const [first,second]=calls;
    assert.equal(second.url,first.url);
    assert.equal(second.model,first.model);
    assert.ok(first.system.endsWith("Always reply in English."));
    assert.match(first.system,/Ask your one question in English\./);
    assert.equal(first.user.replyLanguage,"English");
    assert.equal(first.user.message,message);
    assert.ok(second.system.endsWith(rewrite));
    assert.deepEqual(second.user,{...first.user,previousReply:turkish.message});
  });
}

test("an English clarification about a Turkish model needs no retry",async t=>{
  const question={message:"Let us look at your routine. Would you drive the Tofaş Şahin mostly in İstanbul?",cars:[]};
  const api=t.mock.method(globalThis,"fetch",async()=>Response.json(question));
  assert.deepEqual(await askGuide({message},{chat:true}),question);
  assert.equal(api.mock.callCount(),1);
});

test("English prose ignores names, sample labels, mileage, seller quotes and buyer memory",async t=>{
  const reply={
    followUp:"Would you like to check the records?",
    message:"I'd start with the Tofaş Şahin. Turkish sample listings (synthetic) average 500,000 TL.",
    cars:[{make:"Tofaş",model:"Şahin",fit:"You've got room for the şahin on your 12 mi commute.",
      tradeoff:'Ask the seller “Ekspertize göre hangi parçalar boyalı, hangileri değişmiş?”'}],
    memory:"Günlük bir araba lazım."
  };
  const api=t.mock.method(globalThis,"fetch",async()=>Response.json(reply));
  assert.deepEqual(await askGuide({message:"Just recommend."},{chat:true}),reply);
  assert.equal(api.mock.callCount(),1);
  assert.ok(looksEnglish('Örnek ilanlar · 400k TL · Ask: "Aracın model yılı nedir?"'));
  assert.ok(looksEnglish("I've found a listing. Ask the seller 'Hasar kaydı var mı?'"));
  assert.ok(!looksEnglish("Ne kadar bir butcen var?"));
});

test("a second Turkish answer is returned without a third request",async t=>{
  const second={message:"Tamam. Bütçeniz ne kadar?",cars:[]};
  const api=t.mock.method(globalThis,"fetch",async (_url,{body})=>Response.json(JSON.parse(body).previousReply?second:turkish));
  assert.deepEqual(await askGuide({message},{chat:true}),second);
  assert.equal(api.mock.callCount(),2);
});

const car={make:"Ford",model:"Focus",fit:"Easy to park.",tradeoff:"Check rear legroom."};
const pick={followUp:"Would you like to check the records?",message:"Try the Ford Focus.",cars:[car]};

test("each visible explanation or follow-up can trigger the rewrite by itself",async t=>{
  const api=t.mock.method(globalThis,"fetch");
  for (const field of ["fit","tradeoff","followUp"]) {
    const text="Şehir içi kullanım için uygun mu?";
    const first=field==="followUp"?{...pick,followUp:text}:{...pick,cars:[{...car,[field]:text}]};
    api.mock.mockImplementation(async (_url,{body})=>Response.json(JSON.parse(body).previousReply?pick:first));
    const history=[{role:"assistant",content:pick.message,hasCars:true}];
    assert.deepEqual(await askGuide({message:"Tell me more.",history},{chat:true}),pick,field);
  }
  assert.equal(api.mock.callCount(),6);
});

test("a missing shortlist and Turkish cards cost at most one repair each",async t=>{
  const calls=[];
  const local={...pick,cars:[{...car,tradeoff:"Arka koltuklar biraz dar."}]};
  t.mock.method(globalThis,"fetch",async (_url,{body})=>{
    calls.push(JSON.parse(body));
    return Response.json([english,local,pick][calls.length-1]);
  });
  const input={message:"Just recommend.",model:defaultModel};
  assert.deepEqual(await askGuide(input,{chat:true}),pick);
  assert.equal(calls.length,3);
  assert.deepEqual(calls[1],{...input,retryShortlist:true});
  assert.match(calls[2].previousReply,/Arka koltuklar/);
  assert.ok(guideMessages(calls[1])[0].content.endsWith("Always reply in English."));
  assert.ok(guideMessages(calls[2])[0].content.endsWith(rewrite));
});

test("a rewrite that drops the required cards keeps the usable recommendation",async t=>{
  const local={...pick,message:"Ford Focus öneririm."};
  const api=t.mock.method(globalThis,"fetch",async (_url,{body})=>Response.json(JSON.parse(body).previousReply?english:local));
  assert.deepEqual(await askGuide({message:"Just recommend."},{chat:true}),local);
  assert.equal(api.mock.callCount(),2);
});
