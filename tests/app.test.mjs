import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {ready,token,authenticated,authorize} from '../server/security.mjs';
import session from '../netlify/functions/session.mjs';
import {makeHandler,allowedKey} from '../netlify/functions/sync.mjs';
import chat,{config as chatConfig} from '../netlify/functions/chat.mjs';
import {publicIP,extractRecipe,readPublicPage} from '../server/import-recipe.mjs';
const source=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const context=vm.createContext({window:{},URL,crypto:globalThis.crypto});
vm.runInContext(source('shopping.js'),context);
vm.runInContext(source('recipes-ui.js'),context);
const shopping=context.window.Shopping;
process.env.APP_PASSWORD='test-only-household-password';
const request=(path,method='GET',body,auth=true)=>new Request('https://meal.example/'+path,{method,headers:{...(auth?{cookie:'mp_session='+token()}:{}),'origin':'https://meal.example'},...(body!==undefined?{body:JSON.stringify(body)}:{})});
test('all frontend scripts parse and pregnancy references are removed',()=>{
 for(const file of ['index.html','engine.js','shopping.js','sync.js','recipes-ui.js','sw.js']){
   const js=file.endsWith('.html')?source(file).match(/<script>\s*([\s\S]*?)<\/script>/)[1]:source(file);
   new vm.Script(js);
 }
 assert.doesNotMatch(source('index.html')+source('recipes.json'),/pregnan|postpartum|breastfeed/i);
 assert.ok(JSON.parse(source('recipes.json')).length>=200);
});
test('recipe serving scaler keeps equivalent measures and package sizes consistent',()=>{
 const html=source('index.html');
 const block=html.slice(html.indexOf('const FR='),html.indexOf('function slotByKey'));
 const qctx=vm.createContext({esc:s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')});
 vm.runInContext(block,qctx);
 assert.equal(qctx.scaleIng('750g/ 25 oz pinot noir',2),'<span class="qty">1500</span>g/ <span class="qty">50</span> oz pinot noir');
 assert.equal(qctx.scaleIng('2 cans (15 oz) beans',2),'<span class="qty">4</span> cans (15 oz) beans');
 assert.equal(qctx.scaleIng('1 cup (240 ml) milk',2),'<span class="qty">2</span> cup (<span class="qty">480</span> ml) milk');
 assert.equal(qctx.scaleIng('Soy Sauce 3 Tbsp',2),'Soy Sauce <span class="qty">6</span> Tbsp');
 assert.equal(qctx.scaleIng('250 – 300 g/8 – 10 oz pork mince',2),'<span class="qty">500–600</span> g/<span class="qty">16–20</span> oz pork mince');
});
test('servings change counts and batch totals, not individual sizes',()=>{
 const html=source('index.html');
 const ctx=vm.createContext({esc:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')});
 vm.runInContext(html.slice(html.indexOf('const FR='),html.indexOf('function slotByKey')),ctx);
 const plain=s=>s.replace(/<\/?span[^>]*>/g,'');
 const ing=(line,f=2)=>plain(ctx.scaleIng(line,f));
 const step=(line,f=2)=>plain(ctx.scaleStep(line,f));
 const recipes=JSON.parse(source('recipes.json'));
 const bread=recipes.find(r=>r.id==='the-best-easiest-no-knead-bread');
 assert.equal(bread.name,'Bread');
 const beer=bread.ingredients.find(l=>l.includes('beer'));
 assert.equal(ing(beer),'2 (12 ounce) cans or bottles room temperature beer (or 3 cups warm water)');
 assert.equal(ing(beer,3),'3 (12 ounce) cans or bottles room temperature beer (or 4½ cups warm water)');
 assert.equal(ing(beer,.5),'½ (12 ounce) can or bottle room temperature beer (or ¾ cups warm water)');
 assert.equal(ing('2 cans (15 oz) beans',.5),'1 can (15 oz) beans');
 assert.equal(ing('1 bottle (750 ml) wine'),'2 bottles (750 ml) wine');
 assert.equal(ing('1 can (12 oz. / 340 g) Spam'),'2 cans (12 oz. / 340 g) Spam');
 assert.equal(ing('2 × 400g tins beans'),'4 × 400g tins beans');
 assert.equal(ing('½ packet of 230g / 0.5lb curry'),'1 packet of 230g / 0.5lb curry');
 assert.equal(ing('2 (6- to 8-ounce) blocks feta'),'4 (6- to 8-ounce) blocks feta');
 assert.equal(ing('1 (28-ounce; 795g) can tomatoes, plus 1/2 cup (120ml) juices'),'2 (28-ounce; 795g) cans tomatoes, plus 1 cup (240ml) juices');
 assert.equal(ing('4 (6 oz) fish fillets'),'8 (6 oz) fish fillets');
 assert.equal(ing('5 chicken thighs (about 200g / 7 oz each)'),'10 chicken thighs (about 200g / 7 oz each)');
 assert.equal(ing('4 fillets (4–6 oz or 113–170 g per fillet)'),'8 fillets (4–6 oz or 113–170 g per fillet)');
 assert.equal(ing('4 chops (about 2 pounds; 900g total)'),'8 chops (about 4 pounds; 1800g total)');
 assert.equal(ing('US CUP = 240ML'),'US CUP = 240ML');
 assert.equal(ing('1 tsp each salt and pepper'),'2 tsp each salt and pepper');
 assert.equal(step('Add one 14.5-oz. can tomatoes and 1 to 2 cups water.'),'Add 2 14.5-oz. cans tomatoes and 2–4 cups water.');
 assert.equal(step('Shape 6 oz each. Add 1 tbsp at a time. Bake at 350°F for 20 minutes.'),'Shape 6 oz each. Add 1 tbsp at a time. Bake at 350°F for 20 minutes.');
 assert.equal(step('Use 1 cup sauce per pizza.'),'Use 1 cup sauce per pizza.');
 assert.equal(ing('1 (12 ounce) can <beer> & water'),'2 (12 ounce) cans &lt;beer&gt; &amp; water');
 assert.equal(step('One can make this ahead.'),'One can make this ahead.');
});
test('bundled recipes retain package and per-piece labels across serving changes',()=>{
 const html=source('index.html'),ctx=vm.createContext({esc:String});
 vm.runInContext(html.slice(html.indexOf('const FR='),html.indexOf('function slotByKey')),ctx);
 const recipes=JSON.parse(source('recipes.json'));
 const labels=/\([^()]*\d[^()]*\)(?=\s+(?:cans?|blocks?|bottles?|packages?|tubes?|packets?|(?:fish )?fillets?)\b)|\([^()]*\d[^()]*(?:each|per fillet)[^()]*\)|(?:cans?|blocks?|bottles?)\s+(\(\d[^()]*\))|[x×]\s*\d+g(?= (?:jars?|tins?))/gi;
 let checked=0;
 for(const r of recipes){
   for(const line of r.ingredients){
     assert.equal(ctx.scaleIng(line,1),line);
     const fixed=Array.from(line.matchAll(labels),m=>m[1]||m[0]);
     checked+=fixed.length;
     for(const f of [.5,2,3]){
       const result=ctx.scaleIng(line,f);
       assert.doesNotMatch(result,/NaN|Infinity|undefined/);
       for(const size of fixed)assert.ok(result.includes(size),r.name+' — '+result);
     }
   }
   for(const line of r.directions){
     assert.equal(ctx.scaleStep(line,1).replace(/<\/?span[^>]*>/g,''),line);
     assert.doesNotMatch(ctx.scaleStep(line,2),/NaN|Infinity|undefined/);
   }
 }
 assert.ok(checked>=35);
});
test('shopping distinguishes sizes in either package order and keeps alternatives visible',()=>{
 const a=shopping.parse('2 cans (14 oz) tomatoes',2);
 assert.equal(a.qty,4);
 assert.equal(a.unit,shopping.parse('1 (14 oz) can tomatoes').unit);
 assert.notEqual(a.unit,shopping.parse('1 can (28 oz) tomatoes').unit);
 assert.equal(shopping.parse('1 (12 ounce) can or bottle beer',2).ambiguous,true);
 assert.equal(shopping.parse('2 fillets (6 oz each)',2).ambiguous,true);
});
test('shopping combines compatible volume and count units, respects batch scale',()=>{
 const recipes=[{id:'a',name:'A',ingredients:['1 tablespoon olive oil','1 onion','1/2 cup rice']},{id:'b',name:'B',ingredients:['3 teaspoons olive oil','2 onions, chopped','120 ml rice']}];
 const result=shopping.build({batch:{recipeId:'a'},dinners:[{recipeId:'b'}]},recipes,{batchScale:3});
 const all=Object.values(result).flat();
 assert.equal(all.find(x=>x.key==='olive oil|ml|measured').label,'Olive oil — 4 tbsp');
 assert.equal(all.find(x=>x.key==='onion||measured').label,'Onion — 5');
 assert.equal(all.find(x=>x.key==='rice|ml|measured').label,'Rice — 2 cups');
});
test('shopping preserves ranges, alternatives, preparation descriptors and package sizes',()=>{
 assert.equal(shopping.parse('1–2 onions').ambiguous,true);
 assert.equal(shopping.parse('2 tbsp butter or olive oil').ambiguous,true);
 assert.equal(shopping.parse('500g ground beef').name,'ground beef');
 assert.equal(shopping.parse('2 (15 oz) cans black beans').unit,'can (15 oz)');
 assert.equal(shopping.parse('½ teaspoon salt',2).qty,5);
 assert.equal(shopping.parse('For the sauce:'),null);
 assert.equal(shopping.parse('(select a fatty cut)'),null);
 assert.equal(shopping.parse('Dried oregano').name,'dried oregano');
});
test('edited/imported recipes normalize safe URLs and planner fields',()=>{
 const result=context.normalizeRecipe({id:'r',name:'Dinner',ingredients:['1 carrot'],directions:['Cook'],minutes:20,section:'main',source:{url:'javascript:alert(1)'},image:'javascript:alert(1)'});
 assert.equal(result.source.url,'');assert.equal(result.image,'');assert.equal(result.under30,true);assert.equal(result.isMain,true);
 assert.equal(result.serves.n,4);assert.deepEqual([...result.notes],[]);
});
test('sessions reject unsigned, tampered, expired and cross-origin requests',()=>{
 assert.equal(authenticated(request('sync')),true);
 assert.equal(authenticated(request('sync','GET',undefined,false)),false);
 assert.equal(authenticated(new Request('https://meal.example',{headers:{cookie:'mp_session='+token()+'bad'}})),false);
 assert.equal(authenticated(new Request('https://meal.example',{headers:{cookie:'mp_session='+token(Date.now()-40*86400000)}})),false);
 assert.equal(authorize(new Request('https://meal.example',{headers:{origin:'https://evil.example',cookie:'mp_session='+token()}})).status,403);
});
test('login protects credentials and uses secure HttpOnly cookie',async()=>{
 assert.equal((await session(request('session','POST',{password:'wrong'},false))).status,401);
 const res=await session(request('session','POST',{password:process.env.APP_PASSWORD},false));
 assert.equal(res.status,200);assert.match(res.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);assert.match(res.headers.get('set-cookie'),/Secure/);
 assert.equal((await session(request('session','DELETE'))).status,200);
});
test('short household passwords work while empty configuration stays blocked',async()=>{
 const prior=process.env.APP_PASSWORD;
 try{
  process.env.APP_PASSWORD='short';
  assert.equal(ready(),true);
  const res=await session(request('session','POST',{password:'short'},false));
  assert.equal(res.status,200);
  const cookieHeader=res.headers.get('set-cookie').split(';')[0];
  assert.equal(authenticated(new Request('https://meal.example',{headers:{cookie:cookieHeader}})),true);
  assert.equal((await session(request('session','POST',{password:'wrong'},false))).status,401);
  process.env.APP_PASSWORD='';
  assert.equal(ready(),false);
  assert.equal((await session(request('session','POST',{password:'short'},false))).status,503);
  assert.doesNotMatch(source('sync.js'),/minlength="16"/);
 }finally{if(prior===undefined)delete process.env.APP_PASSWORD;else process.env.APP_PASSWORD=prior;}
});
function memoryStore(){
 const data=new Map();let seq=0;
 return {
  async list(){return {blobs:[...data].map(([key,v])=>({key,etag:v.etag}))};},
  async getWithMetadata(key){const v=data.get(key);return v?{data:v.value,etag:v.etag}:null;},
  async setJSON(key,value,condition){
   const old=data.get(key);
   if(condition.onlyIfNew?!!old:old?.etag!==condition.onlyIfMatch)return {modified:false};
   const etag=String(++seq);data.set(key,{value,etag});return {modified:true,etag};
  }
 };
}
test('sync rejects unauthenticated access and protects concurrent device edits',async()=>{
 const handler=makeHandler(memoryStore);
 // Use one shared store for both devices.
 const store=memoryStore(),sync=makeHandler(()=>store);
 assert.equal((await sync(request('sync','GET',undefined,false))).status,401);
 let res=await sync(request('sync?key=mp.recipes','PUT',{value:{a:{name:'First'}},etag:null}));
 const first=await res.json();assert.equal(res.status,200);
 res=await sync(request('sync?key=mp.recipes','PUT',{value:{a:{name:'Device B'}},etag:first.etag}));assert.equal(res.status,200);
 res=await sync(request('sync?key=mp.recipes','PUT',{value:{a:{name:'Stale device A'}},etag:first.etag}));assert.equal(res.status,409);
 const current=await (await sync(request('sync?key=mp.recipes'))).json();assert.equal(current.value.a.name,'Device B');
 const index=await (await sync(request('sync'))).json();assert.equal(index.items.length,1);
 assert.equal(allowedKey('mp.chat'),false);assert.equal(allowedKey('../../secret'),false);
 assert.equal((await sync(request('sync?key=photo::x','PUT',{value:'not-image',etag:null}))).status,400);
});
test('recipe import blocks private destinations and parses nested schema',async()=>{
 for(const ip of ['127.0.0.1','10.0.0.1','192.168.1.1','169.254.169.254','172.20.1.1','100.64.0.1','::1'])assert.equal(publicIP(ip),false,ip);
 assert.equal(publicIP('93.184.216.34'),true);
 await assert.rejects(readPublicPage('https://127.0.0.1/private'));
 await assert.rejects(readPublicPage('file:///etc/passwd'));
 const schema={'@graph':[{'@type':['Recipe'],name:'<b>Soup</b>',recipeIngredient:['1 carrot'],recipeInstructions:[{'@type':'HowToSection',itemListElement:[{text:'<p>Cook.</p>'}]}],recipeYield:'Serves 2',totalTime:'PT1H20M',image:{url:'https://example.com/soup.jpg'}}]};
 const r=extractRecipe('<script type="application/ld+json">'+JSON.stringify(schema)+'</script>','https://example.com/soup');
 assert.equal(r.name,'Soup');assert.deepEqual(r.directions,['Cook.']);assert.equal(r.minutes,80);assert.equal(r.serves.n,2);assert.equal(r.image,'https://example.com/soup.jpg');
 assert.throws(()=>extractRecipe('<h1>No recipe</h1>','https://example.com'));
});
test('assistant requires sign-in, bounds usage, and handles OpenAI responses',async()=>{
 assert.equal((await chat(request('chat','POST',{},false))).status,401);
 process.env.OPENAI_API_KEY='test-only-fake-key';
 const fetchBefore=globalThis.fetch;let payload;
 globalThis.fetch=async(_url,options)=>{payload=JSON.parse(options.body);return Response.json({output:[{type:'message',content:[{type:'output_text',text:'Cook the onions.'}]}]});};
 try{
  const body={system:'Cooking assistant.',messages:[{role:'user',content:'Help'}]};
  let res=await chat(request('chat','POST',body));assert.equal((await res.json()).text,'Cook the onions.');
  assert.equal(payload.store,false);assert.equal(payload.max_output_tokens,2400);
  res=await chat(request('chat','POST',{...body,messages:[{role:'user',content:'x'.repeat(6001)}]}));assert.equal(res.status,400);
  globalThis.fetch=async()=>new Response('',{status:429});
  assert.equal((await chat(request('chat','POST',body))).status,502);
  assert.equal(chatConfig.rateLimit.windowLimit,10);
 }finally{globalThis.fetch=fetchBefore;delete process.env.OPENAI_API_KEY;}
});
test('two sync clients preserve offline edits and surface conflicts',async()=>{
 const store=memoryStore(),sync=makeHandler(()=>store);
 function client(){
  const disk=new Map(),values=new Map(),nav={onLine:true};
  const ctx=vm.createContext({
    window:{addEventListener(){}},document:{querySelectorAll:()=>[],addEventListener(){}},navigator:nav,
    localStorage:{getItem:k=>disk.get(k)||null,setItem:(k,v)=>disk.set(k,v)},
    setInterval(){},setTimeout(){},clearTimeout(){},
    fetch:async(path,options={})=>{
      if(path.endsWith('/session'))return Response.json({signedIn:true,configured:true});
      return sync(request(path.replace(/^\//,''),options.method||'GET',options.body?JSON.parse(options.body):undefined));
    }
  });
  vm.runInContext(source('sync.js'),ctx);
  const api=ctx.window.Household;
  const adapter={keys:async()=>[...values.keys()],get:async k=>values.get(k)||null,set:async(k,v)=>values.set(k,v),refresh(){},escape:s=>s};
  return {api,values,nav,adapter};
 }
 const a=client(),b=client();
 a.values.set('mp.recipes',{one:'original'});
 await a.api.start(a.adapter);await b.api.start(b.adapter);
 assert.equal(b.values.get('mp.recipes').one,'original');
 a.nav.onLine=false;a.values.set('mp.recipes',{one:'offline edit'});a.api.track('mp.recipes');await a.api.sync();
 assert.equal((await store.getWithMetadata('mp.recipes')).data.one,'original');
 b.values.set('mp.recipes',{one:'other device edit'});b.api.track('mp.recipes');await b.api.sync();
 a.nav.onLine=true;await a.api.sync();
 assert.equal(a.api.status(),'Review sync conflicts');
 assert.equal(a.values.get('mp.recipes').one,'offline edit');
 assert.equal((await store.getWithMetadata('mp.recipes')).data.one,'other device edit');
});
