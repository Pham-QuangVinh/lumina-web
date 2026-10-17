// Run via tests/embedded.ts checkout: never uses .env or hosted data.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
process.env.DEMO_MODE='true';process.env.DEMO_PASSWORD='Checkout-Test!12345';
process.env.SHIPPING_FEE='30000';process.env.FREE_SHIPPING_THRESHOLD='500000';
const {migrate}=await import('../backend/src/models/migrate');
const {initialize}=await import('../backend/src/services/initializeService');
const {pool,one,run,transaction}=await import('../backend/src/models/database');
const {dispatch}=await import('../backend/src/app');
let checks=0;
type Session={cookie:string;csrf:string};
async function call(path:string,method='GET',data?:any,s?:Session,status:number|null=200,headers:any={}){
    const res=await dispatch(new Request('http://localhost:3000/api/'+path,{method,headers:{'Content-Type':'application/json',...(s?{Cookie:s.cookie,'X-CSRF-Token':s.csrf}:{}),...headers},body:data===undefined?undefined:JSON.stringify(data)}),'checkout-test');
    const body=await res.json();if(status!==null)assert.equal(res.status,status,path+': '+JSON.stringify(body));checks++;return {body,res};
}
async function login(name:string){const {res}=await call('auth/login','POST',{login:name,password:process.env.DEMO_PASSWORD});const cookie=res.headers.get('set-cookie')!.split(';')[0];const boot=await call('bootstrap','GET',undefined,{cookie,csrf:''});return {cookie,csrf:boot.body.user.csrf};}
try {
    // Upgrade the old populated schema; do not assume an empty installation.
    await pool.query('CREATE SCHEMA lumina');
    const initial=await readFile('database/migrations/001_initial.sql','utf8');
    await transaction(async()=>{
        await run(initial);
        await run('CREATE TABLE schema_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())');
        await run('INSERT INTO schema_migrations(name,checksum) VALUES(?,?)','001_initial.sql',createHash('sha256').update(initial).digest('hex'));
    });
    await initialize();
    const legacyOrders=(await one('SELECT COUNT(*) n FROM orders')).n;
    await migrate();await migrate();
    assert.equal((await one('SELECT COUNT(*) n FROM orders')).n,legacyOrders);
    assert.equal((await one('SELECT COUNT(*) n FROM orders WHERE buyer_id IS NOT NULL OR shipping_fee<>0')).n,0);
    const admin=await login('admin'),guest=await login('guest01'),other=await login('guest02');
    const product=(await call('products','POST',{name:'Checkout Shirt',sku:'CHECKOUT-SHIRT',description:'Test',category_id:1,supplier_id:1,price:200000,cost:100000,status:'Active'},admin)).body;
    await call(`products/${product.id}/variants`,'POST',{sku:'CHECKOUT-M',size:'M',color:'Blue',quantity:20},admin);
    const variant=(await call(`products/${product.id}`,'GET',undefined,admin)).body.variants[0].id;
    const shipping={name:'Khach Mua',email:'buyer@example.test',phone:'0901234567',address:'123 Nguyen Trai, Viet Nam',notes:'Giao gio hanh chinh'};
    const items=[{variant_id:variant,quantity:1}];
    const payload=async(s:Session=guest,qty=1)=>({items:[{variant_id:variant,quantity:qty}],shipping,quote_hash:(await call('checkout/quote','POST',{items:[{variant_id:variant,quantity:qty}]},s)).body.quote_hash,idempotency_key:crypto.randomUUID(),accept_policy:true});
    const stock=async()=>Number((await one('SELECT quantity FROM inventory WHERE variant_id=?',variant)).quantity);
    await call('my-orders','GET',undefined,undefined,401);
    await call('checkout/quote','POST',{items},guest,403,{'X-CSRF-Token':'wrong'});
    const quote=(await call('checkout/quote','POST',{items},guest)).body;
    assert.equal(quote.subtotal,200000);assert.equal(quote.shipping_fee,30000);assert.equal(quote.total,230000);
    assert.equal(quote.items[0].cost,undefined);assert.equal(quote.items[0].stock,undefined);
    assert.equal((await call('checkout/quote','POST',{items:[{variant_id:variant,quantity:3}]},guest)).body.shipping_fee,0);
    await call('checkout/quote','POST',{items:[{variant_id:variant,quantity:99}]},guest,409);
    await call('checkout/quote','POST',{items:[{variant_id:variant,quantity:99},{variant_id:variant,quantity:1}]},guest,422);
    await call('checkout','POST',{...await payload(),total:1,buyer_id:1},guest,422);
    await call('checkout','POST',{...await payload(),accept_policy:false},guest,422);
    await call('checkout','POST',{...await payload(),shipping:{...shipping,address:'   '}},guest,422);
    assert.equal(await stock(),20);
    const request=await payload();
    const [a,b]=await Promise.all([call('checkout','POST',request,guest),call('checkout','POST',request,guest)]);
    assert.equal(a.body.id,b.body.id);assert.equal(await stock(),19);
    const order=a.body;assert.equal(order.total,230000);assert.equal(order.shipping_name,shipping.name);assert.equal(order.status,'Pending');assert.equal(order.payment,'Unpaid');
    assert.equal(order.buyer_id,undefined);assert.equal(order.checkout_fingerprint,undefined);
    assert.equal((await one('SELECT COUNT(*) n FROM orders WHERE checkout_key=?',request.idempotency_key)).n,1);
    await call('checkout','POST',{...request,shipping:{...shipping,name:'Other name'}},guest,409);
    await call('my-orders/'+order.id,'GET',undefined,other,404);
    await call('my-orders/'+order.id+'/cancel','POST',{},other,404);
    await call('my-orders/abc','GET',undefined,guest,400);
    await call('orders','GET',undefined,guest,403);
    await call('customers','GET',undefined,guest,403);
    const saved=(await call('checkout/address','GET',undefined,guest)).body;assert.equal(saved.address,shipping.address);
    assert.equal((await call('checkout/address','GET',undefined,other)).body,null);
    const customer=await one('SELECT * FROM customers WHERE user_id=(SELECT id FROM users WHERE username=?)','guest01');
    await run('UPDATE customers SET address=? WHERE id=?','New profile address',customer.id);
    assert.equal((await call('my-orders/'+order.id,'GET',undefined,guest)).body.shipping_address,shipping.address);
    const notice=(await call('notifications','GET',undefined,guest)).body.find(n=>n.message.includes(order.code));assert.ok(notice);
    assert.equal((await call('notifications','GET',undefined,other)).body.some(n=>n.id===notice.id),false);
    await call('notifications/'+notice.id+'/read','POST',{},other,404);
    await call('my-orders/'+order.id+'/cancel','POST',{},guest);
    await call('my-orders/'+order.id+'/cancel','POST',{},guest);
    assert.equal(await stock(),20);
    // A retry after cancellation still returns the original order; no second withdrawal.
    assert.equal((await call('checkout','POST',request,guest)).body.id,order.id);
    assert.equal(await stock(),20);
    const stale=await payload();await run('UPDATE products SET price=210000 WHERE id=?',product.id);
    await call('checkout','POST',stale,guest,409);assert.equal(await stock(),20);
    const p2=await payload();const next=(await call('checkout','POST',p2,guest)).body;
    await call('orders/'+next.id,'PUT',{status:'Confirmed',payment:'Unpaid',payment_method:'Cash'},admin);
    await call('my-orders/'+next.id+'/cancel','POST',{},guest,409);
    await call('orders/'+next.id+'/items','PUT',{items:[{variant_id:variant,quantity:2}]},admin);
    assert.equal((await call('my-orders/'+next.id,'GET',undefined,guest)).body.total,450000,'Manager item edits retain snapshotted shipping fee');
    await call('orders/'+next.id,'PUT',{status:'Cancelled',payment:'Unpaid',payment_method:'Cash'},admin);assert.equal(await stock(),20);
    await run('UPDATE inventory SET quantity=1 WHERE variant_id=?',variant);
    const lastA=await payload(),lastB=await payload(other);
    const results=await Promise.all([call('checkout','POST',lastA,guest,null),call('checkout','POST',lastB,other,null)]);
    assert.deepEqual(results.map(r=>r.res.status).sort(),[200,409],'Exactly one buyer succeeds; the other gets a stock conflict');assert.equal(await stock(),0);
    const rollbackCount=(await one('SELECT COUNT(*) n FROM orders')).n;
    await call('checkout','POST',await payloadFromOldQuote(),guest,409);assert.equal((await one('SELECT COUNT(*) n FROM orders')).n,rollbackCount);
    async function payloadFromOldQuote(){return {...lastA,idempotency_key:crypto.randomUUID()};}
    console.log(JSON.stringify({passed:checks,assertions:'COD, shipping/free threshold, quote price changes, snapshots, account isolation, private notifications, retry/concurrency, cancellation and stock rollback'}));
} finally {await pool.end();}
