import test from "node:test";
import assert from "node:assert/strict";
import { askGuide, guideMessages, guideModel } from "../buyer/advisor.js";
import { providerForKey, providerModels, providers, resetOpenRouterModelsForTest, validateOpenRouterModel } from "../buyer/providers.js";

const question={message:"Let us narrow down your options. How much do you want to spend?",cars:[]};
const fenced="```json\n"+JSON.stringify(question)+"\n```";
const completion=()=>Response.json({choices:[{message:{content:fenced}}]});
const custom=(baseUrl,model="vendor-chat")=>({model:"custom",custom:{baseUrl,model},message:"Hello"});
const router={model:"openrouter-other",openRouterModel:"deepseek/deepseek-chat",message:"Hello"};
const key="sk-or-test-only";

test("OpenRouter IDs require one vendor, one model, an optional suffix and at most 120 allowed characters",()=>{
  for (const id of ["mistralai/mistral-small-3.2","deepseek/deepseek-chat","a_b/model.01:free","a/b:nitro","v/"+"m".repeat(118)])
    assert.equal(validateOpenRouterModel(id),id);
  for (const id of [null,undefined,{},4,"","vendor","/model","vendor/","v/m/extra","a//b","v/:free","v/m:","v/m:a:b",
    "v:x/m","V/m","v/M","v/m+1","v/m?x","v/ç"," v/m","v/m ","v/m\n","v/m\u0000","v/"+"m".repeat(119)])
    assert.throws(()=>validateOpenRouterModel(id),/OpenRouter model ID/);
  assert.throws(()=>guideModel(router.model),/available chat model/);
  assert.throws(()=>guideModel(router.openRouterModel),/available chat model/);
});

test("the provider table includes Otari, native Claude base, OpenAI-compatible endpoints, Ollama and Other",()=>{
  assert.deepEqual(Object.fromEntries(Object.entries(providers).map(([id,p])=>[id,p.baseUrl])),{
    otari:"https://api.otari.ai/api/v1",otari_eu:"https://eu.api.otari.ai/api/v1",
    xai:"https://api.x.ai/v1",groq:"https://api.groq.com/openai/v1",openai:"https://api.openai.com/v1",
    gemini:"https://generativelanguage.googleapis.com/v1beta/openai",mistral:"https://api.mistral.ai/v1",
    deepseek:"https://api.deepseek.com",together:"https://api.together.xyz/v1",openrouter:"https://openrouter.ai/api/v1",
    ollama:"http://localhost:11434/v1",anthropic:"https://api.anthropic.com",other:""
  });
  assert.equal(providers.anthropic.label,"Anthropic (Claude)");
  assert.equal(providers.otari.label,"Otari (Mozilla.ai)");
});

test("distinctive API key prefixes identify each provider and strict mode skips generic sk-",()=>{
  for (const [prefix,id] of Object.entries({"otk_":"otari","otk_v1_eu_":"otari_eu","xai-":"xai","gsk_":"groq","sk-or-":"openrouter","AIza":"gemini","AQ.":"gemini","sk-ant-":"anthropic","sk-proj-":"openai","sk-svcacct-":"openai"})) {
    assert.equal(providerForKey(prefix+"fixture"),id);
    assert.equal(providerForKey(prefix+"fixture",{strict:true}),id);
  }
  assert.equal(providerForKey("sk-fixture"),"openai");
  assert.equal(providerForKey("sk-fixture",{strict:true}),undefined);
  for (const prefix of ["other","XAI-","AQx",""]) assert.equal(providerForKey(prefix),undefined);
});

test("known keys cannot go to a different origin through discovery, custom chat or the router picker",async t=>{
  const api=t.mock.method(globalThis,"fetch",async()=>assert.fail("Unexpected request"));
  for (const [token,base] of [["xai-test","https://api.openai.com/v1"],["sk-ant-test","https://api.anthropic.com.example"],
    ["gsk_fixture","https://api.groq.com:8443/openai/v1"],["sk-or-fixture",providers.ollama.baseUrl]]) {
    await assert.rejects(providerModels(base,token),/key belongs/);
    await assert.rejects(askGuide(custom(base),null,token),/key belongs/);
  }
  await assert.rejects(askGuide(router,null,"sk-ant-wrong-provider"),/Anthropic/);
  await assert.rejects(askGuide({...router,openRouterModel:"bad"},null,key),/model ID/);
  await assert.rejects(askGuide(router,{chat:true},""),/OpenRouter key/);
  assert.equal(api.mock.callCount(),0);
});

test("wrapped credentials are checked and sent in exactly the same form",async t=>{
  const api=t.mock.method(globalThis,"fetch",async (_,options)=>options.method==="GET"
    ? Response.json({data:[{id:"echo-sk-ant-hidden"},{id:"claude"}]}):completion());
  for (const value of ["Bearer sk-ant-hidden",'"sk-ant-hidden"', "  'Bearer sk-ant-hidden'  "]) {
    await assert.rejects(providerModels(providers.openai.baseUrl,value),/key belongs/);
    await assert.rejects(askGuide(custom(providers.openai.baseUrl),null,value),/key belongs/);
  }
  assert.equal(api.mock.callCount(),0);
  assert.deepEqual(await providerModels(providers.anthropic.baseUrl,'Bearer "sk-ant-hidden"'),["claude"]);
  assert.equal(api.mock.calls[0].arguments[1].headers["x-api-key"],"sk-ant-hidden");
  await askGuide(custom(providers.openai.baseUrl),null," 'bearer sk-example' ");
  assert.equal(api.mock.calls[1].arguments[1].headers.Authorization,"Bearer sk-example");
});

test("a failed public catalog does not block chat and a 400 retries only once without response_format",async t=>{
  t.after(resetOpenRouterModelsForTest);
  const api=t.mock.method(globalThis,"fetch",async (_url,options)=>{
    if (options.method==="GET") throw Error("CORS");
    if (JSON.parse(options.body).response_format) return new Response(null,{status:400});
    return completion();
  });
  for (let i=0;i<2;i++) assert.equal((await askGuide(router,{chat:true},key)).message,question.message);
  const [catalog,...posts]=api.mock.calls.map(call=>call.arguments);
  assert.equal(catalog[0],"https://openrouter.ai/api/v1/models");
  assert.equal(catalog[1].credentials,"omit");
  assert.equal(catalog[1].headers?.Authorization,undefined);
  assert.equal(posts.length,4);
  for (const [i,[url,options]] of posts.entries()) {
    assert.equal(url,"https://openrouter.ai/api/v1/chat/completions");
    assert.equal(options.headers.Authorization,"Bearer "+key);
    assert.ok(!options.body.includes(key));
    const body=JSON.parse(options.body);
    assert.equal(body.model,router.openRouterModel);
    assert.equal("reasoning" in body,false);
    assert.deepEqual(body.response_format,i%2===0?{type:"json_object"}:undefined);
  }
  api.mock.mockImplementation(async()=>new Response(null,{status:400}));
  await assert.rejects(askGuide(router,null,key),/HTTP 400/);
  assert.equal(api.mock.callCount(),7);
});

test("other OpenRouter models report credit, model and rate errors without echoing provider text",async t=>{
  t.after(resetOpenRouterModelsForTest);
  let status;
  const api=t.mock.method(globalThis,"fetch",async (_url,options)=>options.method==="GET"
    ?Response.json({data:[{id:router.openRouterModel}]}):new Response(key,{status}));
  for (const [code,pattern] of [[402,/OpenRouter credits/],[404,/model not found/i],[429,/rate limit/i]]) {
    status=code;
    await assert.rejects(askGuide(router,null,key),e=>pattern.test(e.message) && !e.message.includes(key));
  }
  assert.equal(api.mock.calls.filter(call=>call.arguments[1].method==="GET").length,1);
  await assert.rejects(askGuide({...router,openRouterModel:"missing/model"},null,key),/no model named/);
});

test("Ollama model discovery and chat accept no key only on local URLs and omit Authorization",async t=>{
  const api=t.mock.method(globalThis,"fetch",async (_url,options)=>options.method==="GET"
    ?Response.json({data:[{id:"llama:latest"}]}):completion());
  const base=providers.ollama.baseUrl;
  assert.deepEqual(await providerModels(base),["llama:latest"]);
  assert.equal((await askGuide(custom(base,"llama:latest"),{chat:true})).message,question.message);
  await askGuide(custom("http://127.0.0.1:11434/v1"),null," ");
  await assert.rejects(askGuide(custom("https://localhost.example/v1"),null,""),/API key/);
  assert.equal(api.mock.callCount(),3);
  for (const call of api.mock.calls) assert.equal("Authorization" in call.arguments[1].headers,false);
  assert.equal(api.mock.calls[1].arguments[0],base+"/chat/completions");
});

const claude={...custom(providers.anthropic.baseUrl,"claude-test"),history:[
  {role:"user",content:"Hello"},{role:"assistant",content:"How can I help?"}
]};
const claudeKey="sk-ant-test-only";

test("Anthropic discovery and native messages share headers, separate system, and join only text blocks",async t=>{
  const api=t.mock.method(globalThis,"fetch",async (_url,options)=>options.method==="GET"
    ?Response.json({data:[{id:"claude-test"}]}):Response.json({content:[
      {type:"text",text:fenced.slice(0,18)},{type:"thinking",text:"ignore"},{type:"text",text:fenced.slice(18)}
    ]}));
  assert.deepEqual(await providerModels(claude.custom.baseUrl,claudeKey),["claude-test"]);
  assert.equal((await askGuide(claude,{chat:true},claudeKey)).message,question.message);
  const [get,post]=api.mock.calls.map(call=>call.arguments);
  assert.equal(get[0],"https://api.anthropic.com/v1/models");
  assert.equal(get[1].method,"GET");
  assert.equal(post[0],"https://api.anthropic.com/v1/messages");
  assert.equal(post[1].method,"POST");
  for (const [,options] of [get,post]) {
    assert.deepEqual(options.headers,{"Content-Type":"application/json","x-api-key":claudeKey,
      "anthropic-version":"2023-06-01","anthropic-dangerous-direct-browser-access":"true"});
    assert.equal(options.credentials,"omit");
    assert.equal(options.redirect,"error");
    assert.equal(options.referrerPolicy,"no-referrer");
    assert.ok(options.signal instanceof AbortSignal);
  }
  const [system,...messages]=guideMessages(claude);
  assert.deepEqual(JSON.parse(post[1].body),{model:"claude-test",max_tokens:4096,system:system.content,messages});
  assert.ok(!post[1].body.includes(claudeKey));
});

test("Anthropic explains authentication, model, rate and overload errors and never retries a 400",async t=>{
  let status;
  const api=t.mock.method(globalThis,"fetch",async()=>Response.json({
    error:{type:status===503?"overloaded_error":"api_error",message:claudeKey}
  },{status}));
  for (const [code,pattern] of [[401,/API key/],[404,/model not found/],[429,/rate limit/],
    [529,/overloaded/],[503,/overloaded/],[400,/HTTP 400/]]) {
    status=code;
    await assert.rejects(askGuide(claude,null,claudeKey),e=>pattern.test(e.message) && !e.message.includes(claudeKey));
  }
  assert.equal(api.mock.callCount(),6);
});
