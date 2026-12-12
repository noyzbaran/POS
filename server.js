const express=require('express'),session=require('express-session'),mysql=require('mysql2/promise'),crypto=require('crypto'),fs=require('fs'),path=require('path');
const E=process.env,DB=E.DB_NAME||'penton_pos';
const H=E.DB_HOST||(fs.existsSync('db_ip.txt')?fs.readFileSync('db_ip.txt','utf8').trim():'localhost');
const cfg={host:H==='localhost'?'127.0.0.1':H,port:+E.DB_PORT||3306,user:E.DB_USER||'root',password:E.DB_PASS||''}; // 127.0.0.1 avoids localhost resolving to IPv6 / another MySQL
let pool;
const hash=p=>{const s=crypto.randomBytes(16).toString('hex');return 'scrypt$'+s+'$'+crypto.scryptSync(p,s,32).toString('hex')};
const check=(p,h)=>{h=h==null?'':String(h);if(!h)return false;if(!h.startsWith('scrypt$'))return p.trim()===h.trim(); // plain-text passwords from the old Java app still work
 const[,s,k]=h.split('$');return crypto.timingSafeEqual(crypto.scryptSync(p,s,32),Buffer.from(k,'hex'))};
const r2=n=>Math.round(n*100)/100;
// stock on hand = total stocked-in minus total sold (replaces view_rough_inventory_summary)
const INV='SELECT p.Barcode barcode,p.product_name,p.description,p.critical_level,p.MarkUpRetailPrice,p.MarkUpWholeSalePrice,COALESCE(si.t,0)-COALESCE(so.t,0) inventory FROM tbl_product p LEFT JOIN (SELECT barcode,SUM(Quantity_piece*Quantity_pack) t FROM tbl_stockin GROUP BY barcode) si ON si.barcode=p.Barcode LEFT JOIN (SELECT barcode,SUM(quantity) t FROM tbl_stockout GROUP BY barcode) so ON so.barcode=p.Barcode';
const PF='Barcode barcode,product_name,description,cat_id,sold_type,unit_price,MarkUpRetailPrice,MarkUpWholeSalePrice,WholeSaleQuantity,critical_level';
const app=express();app.use(express.json());
app.use(session({secret:E.SESSION_SECRET||crypto.randomBytes(32).toString('hex'),resave:false,saveUninitialized:false,cookie:{httpOnly:true,sameSite:'lax'}}));
app.use(express.static(path.join(__dirname,'public')));
app.get('/',(q,r)=>{ // also works if index.html was saved next to server.js instead of in public/
 const f=[path.join(__dirname,'public','index.html'),path.join(__dirname,'index.html')].find(fs.existsSync);
 f?r.sendFile(f):r.status(404).send('index.html not found. Put it in a "public" folder next to server.js.')});
const h=f=>(q,r)=>f(q,r).catch(e=>{console.error(e);r.status(500).json({error:e.message})});
const auth=admin=>(q,r,n)=>!q.session.user?r.status(401).json({error:'Please log in'}):admin&&!q.session.user.admin?r.status(403).json({error:'Admins only'}):n();
const bad=(r,m)=>r.status(400).json({error:m});

app.post('/api/login',h(async(q,r)=>{
 const un=(q.body.username||'').trim();
 const[us]=await pool.query('SELECT * FROM tbl_users WHERE TRIM(username)=?',[un]);
 const u=us.find(x=>check(q.body.password||'',x.password))||us[0]; // duplicates allowed: any matching account can log in
 if(!u||!check(q.body.password||'',u.password)){console.log('Login failed:',!u?'no user named "'+un+'" in '+DB:'wrong password for "'+un+'"');return r.status(401).json({error:'Unknown account!'})}
 q.session.user={id:u.user_id,name:u.Name,admin:String(u.privilege).toLowerCase()==='admin'};r.json(q.session.user)}));
app.post('/api/logout',(q,r)=>q.session.destroy(()=>r.json({ok:1})));
app.get('/api/me',h(async(q,r)=>{const[[s]]=await pool.query('SELECT * FROM tbl_settings LIMIT 1');r.json({user:q.session.user||null,store:s||{}})}));
app.post('/api/verify',auth(),h(async(q,r)=>{ // re-confirm credentials before removing a cart item
 const[[u]]=await pool.query('SELECT password FROM tbl_users WHERE username=?',[q.body.username||'']);
 u&&check(q.body.password||'',u.password)?r.json({ok:1}):r.status(401).json({error:'Unknown account!'})}));

app.get('/api/product/:code',auth(),h(async(q,r)=>{const[[p]]=await pool.query('SELECT '+PF+' FROM tbl_product WHERE Barcode=?',[q.params.code]);p?r.json(p):r.status(404).json({error:'Item not found'})}));
app.get('/api/inventory',auth(),h(async(q,r)=>{const s='%'+(q.query.q||'')+'%';
 const[rows]=await pool.query('SELECT * FROM ('+INV+') t WHERE (barcode LIKE ? OR product_name LIKE ? OR description LIKE ?)'+(q.query.critical?' AND inventory<=critical_level':'')+' ORDER BY product_name LIMIT 500',[s,s,s]);r.json(rows)}));

app.post('/api/checkout',auth(),h(async(q,r)=>{
 const{items,cash,mode}=q.body;if(!Array.isArray(items)||!items.length)return bad(r,'Cart is empty');
 const c=await pool.getConnection();
 try{await c.beginTransaction();let bill=0,cap=0;const lines=[];
  for(const it of items){const qty=+it.qty;if(!(qty>0))throw new Error('Invalid quantity');
   const[[p]]=await c.query('SELECT '+PF+' FROM tbl_product WHERE Barcode=?',[it.barcode]);if(!p)throw new Error('Unknown item '+it.barcode);
   // wholesale price applies when qty reaches the item's wholesale quantity (or when forced)
   const ws=mode==='wholesale'||(mode!=='retail'&&p.WholeSaleQuantity>0&&qty>=p.WholeSaleQuantity);
   const price=+(ws&&+p.MarkUpWholeSalePrice?p.MarkUpWholeSalePrice:p.MarkUpRetailPrice);
   bill+=price*qty;cap+=p.unit_price*qty;lines.push({barcode:p.barcode,name:p.product_name,qty,price})}
  bill=r2(bill);cap=r2(cap);if(!(+cash>=bill))throw new Error('Insufficient cash');
  const receipt=String(Date.now()),u=q.session.user;
  await c.query('INSERT INTO tbl_transaction (receipt_no,total_bill,total_capital,cash,`date`,employee_id) VALUES (?,?,?,?,NOW(),?)',[receipt,bill,cap,cash,u.id]);
  for(const l of lines)await c.query('INSERT INTO tbl_stockout (receipt_no,barcode,quantity,price_per_item) VALUES (?,?,?,?)',[receipt,l.barcode,l.qty,l.price]);
  await c.commit();const[[s]]=await pool.query('SELECT * FROM tbl_settings LIMIT 1');
  r.json({receipt,lines,bill,cash:+cash,change:r2(cash-bill),date:new Date().toLocaleString(),cashier:u.name,store:s||{}});
 }catch(e){await c.rollback();bad(r,e.message)}finally{c.release()}}));

app.get('/api/lookups',auth(),h(async(q,r)=>{const g=t=>pool.query('SELECT * FROM '+t).then(x=>x[0]);
 r.json({categories:await g('tbl_prod_category'),sold:await g('tbl_sold_by'),distributors:await g('tbl_distributor')})}));
app.post('/api/lookup/:kind',auth(1),h(async(q,r)=>{const v=(q.body.value||'').trim();if(!v)return bad(r,'Empty value');
 const k=q.params.kind;
 if(k==='category')await pool.query('INSERT INTO tbl_prod_category (category,withExpiration) VALUES (?,?)',[v,q.body.exp?'true':'false']);
 else if(k==='sold')await pool.query('INSERT INTO tbl_sold_by (sold_type) VALUES (?)',[v]);
 else if(k==='distributor')await pool.query('INSERT INTO tbl_distributor (distributor) VALUES (?)',[v]);
 else return bad(r,'Unknown list');r.json({ok:1})}));

app.post('/api/products',auth(1),h(async(q,r)=>{const b=q.body,n=x=>+x||0;
 if(!b.barcode||!b.product_name)return bad(r,'Barcode and product name are required');
 if(n(b.MarkUpRetailPrice)<=n(b.unit_price)||n(b.MarkUpWholeSalePrice)<=n(b.unit_price))return bad(r,'Retail and wholesale prices must be greater than the original price.');
 await pool.query('INSERT INTO tbl_product (Barcode,product_name,description,cat_id,sold_type,unit_price,MarkUpRetailPrice,MarkUpWholeSalePrice,WholeSaleQuantity,critical_level) VALUES (?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE product_name=VALUES(product_name),description=VALUES(description),cat_id=VALUES(cat_id),sold_type=VALUES(sold_type),unit_price=VALUES(unit_price),MarkUpRetailPrice=VALUES(MarkUpRetailPrice),MarkUpWholeSalePrice=VALUES(MarkUpWholeSalePrice),WholeSaleQuantity=VALUES(WholeSaleQuantity),critical_level=VALUES(critical_level)',
  [b.barcode,b.product_name,b.description||'',b.cat_id||null,b.sold_type||'',n(b.unit_price),n(b.MarkUpRetailPrice),n(b.MarkUpWholeSalePrice),n(b.WholeSaleQuantity),n(b.critical_level)]);
 if(n(b.packs)>0)await pool.query('INSERT INTO tbl_stockin (SKU,barcode,Quantity_piece,Quantity_pack,Date_stored,expiration_date,distributor_id) VALUES (?,?,?,?,NOW(),?,?)',
  [b.ref||b.barcode+'-'+Date.now(),b.barcode,n(b.pieces)||1,n(b.packs),b.expiry||null,b.distributor_id||null]);
 r.json({ok:1})}));

app.get('/api/stats',auth(1),h(async(q,r)=>{const T='DATE(`date`)=CURDATE()';
 const[[a]]=await pool.query('SELECT (SELECT COUNT(*) FROM tbl_product) items,(SELECT COALESCE(SUM(Quantity_piece*Quantity_pack),0) FROM tbl_stockin) stock,(SELECT COUNT(*) FROM ('+INV+') i WHERE inventory<=critical_level) critical,(SELECT COALESCE(SUM(total_bill-total_capital),0) FROM tbl_transaction WHERE '+T+') today,(SELECT COALESCE(SUM(total_bill),0) FROM tbl_transaction WHERE '+T+') revenue_today,(SELECT COALESCE(SUM(total_bill-total_capital),0) FROM tbl_transaction) total');r.json(a)}));
app.get('/api/sales',auth(1),h(async(q,r)=>{const[rows]=await pool.query('SELECT t.transaction_id,t.receipt_no,t.total_bill,t.total_capital,t.cash,t.`date`,u.Name employee FROM tbl_transaction t LEFT JOIN tbl_users u ON u.user_id=t.employee_id'+(q.query.today?' WHERE DATE(t.`date`)=CURDATE()':'')+' ORDER BY t.transaction_id DESC LIMIT 1000');r.json(rows)}));
app.get('/api/users',auth(1),h(async(q,r)=>{const[rows]=await pool.query('SELECT user_id,Name,Address,Contact,privilege,username,status FROM tbl_users');r.json(rows)}));
app.post('/api/users',auth(1),h(async(q,r)=>{const b=q.body;if(!b.Name||!b.username||!b.password)return bad(r,'Name, username and password are required');
 const[[d]]=await pool.query('SELECT 1 x FROM tbl_users WHERE username=?',[b.username]);if(d)return bad(r,'Username already exists');
 await pool.query('INSERT INTO tbl_users (Name,Address,Contact,privilege,username,password,status) VALUES (?,?,?,?,?,?,?)',[b.Name,b.Address||'',b.Contact||'',b.privilege==='admin'?'admin':'cashier',b.username,hash(b.password),'active']);r.json({ok:1})}));
app.put('/api/settings',auth(1),h(async(q,r)=>{const b=q.body;await pool.query('DELETE FROM tbl_settings');await pool.query('INSERT INTO tbl_settings (shopname,owner,address) VALUES (?,?,?)',[b.shopname||'',b.owner||'',b.address||'']);r.json({ok:1})}));

(async()=>{
 const c=await mysql.createConnection(cfg);await c.query('CREATE DATABASE IF NOT EXISTS `'+DB+'`');await c.end();
 // column names may differ in case from the table definition (e.g. `Password`): normalise result keys
 const CN={};'user_id Name Contact privilege username password status distributor_id distributor email category_id category withExpiration id sold_type barcode product_name description cat_id unit_price MarkUpRetailPrice MarkUpWholeSalePrice WholeSaleQuantity critical_level SKU Quantity_piece Quantity_pack Date_stored expiration_date transaction_id receipt_no total_bill total_capital cash date employee_id quantity price_per_item shopname owner address'.split(' ').forEach(n=>CN[n.toLowerCase()]=n);
 const fix=x=>Array.isArray(x)?x.map(r=>{if(!r||typeof r!=='object'||Array.isArray(r))return r;const o={};for(const k in r)o[CN[k.toLowerCase()]||k]=r[k];return o}):x;
 const wrap=o=>{const q=o.query.bind(o);o.query=async(...a)=>{const[r,f]=await q(...a);return[fix(r),f]};return o};
 pool=wrap(mysql.createPool({...cfg,database:DB}));const gc=pool.getConnection.bind(pool);pool.getConnection=async()=>wrap(await gc());
 for(const s of fs.readFileSync(path.join(__dirname,'schema.sql'),'utf8').split(';'))if(s.trim())await pool.query(s);
 // older databases may lack some columns: add them (existing data is untouched)
 const ensure=async(t,c,d)=>{const[r]=await pool.query('SELECT 1 x FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND LOWER(COLUMN_NAME)=LOWER(?)',[DB,t,c]);
  if(!r.length){await pool.query('ALTER TABLE '+t+' ADD COLUMN '+c+' '+d);console.log('Added missing column '+t+'.'+c)}};
 for(const[t,c,d]of [['tbl_product','cat_id','INT NULL'],['tbl_product','sold_type','VARCHAR(50) NULL'],['tbl_product','unit_price','DECIMAL(12,2) NULL'],['tbl_product','MarkUpRetailPrice','DECIMAL(12,2) NULL'],['tbl_product','MarkUpWholeSalePrice','DECIMAL(12,2) NULL'],['tbl_product','WholeSaleQuantity','DOUBLE DEFAULT 6'],['tbl_product','critical_level','DOUBLE DEFAULT 5'],
  ['tbl_stockin','Date_stored','DATETIME NULL'],['tbl_stockin','expiration_date','DATE NULL'],['tbl_stockin','distributor_id','INT NULL'],['tbl_transaction','total_capital','DECIMAL(12,2) NULL'],['tbl_stockout','price_per_item','DECIMAL(12,2) NULL']])await ensure(t,c,d);
 const one=async t=>(await pool.query('SELECT COUNT(*) n FROM '+t))[0][0].n;
 if(!await one('tbl_users')){await pool.query('INSERT INTO tbl_users (Name,privilege,username,password,status) VALUES (?,?,?,?,?)',['Administrator','admin','admin',hash('admin123'),'active']);console.log('Created default login  admin / admin123  - change it!')}
 if(!await one('tbl_prod_category'))await pool.query("INSERT INTO tbl_prod_category (category,withExpiration) VALUES ('General','false')");
 if(!await one('tbl_sold_by'))await pool.query("INSERT INTO tbl_sold_by (sold_type) VALUES ('pc')");
 if(!await one('tbl_settings'))await pool.query("INSERT INTO tbl_settings VALUES ('My Store','Owner','Store address')");
 const[[mi]]=await pool.query('SELECT @@port p,@@version v,@@datadir d');console.log('MySQL port '+mi.p+', version '+mi.v+', datadir '+mi.d);
 const[us]=await pool.query('SELECT username,privilege FROM tbl_users');console.log('Database: '+cfg.host+' / '+DB+' | users: '+us.map(x=>x.username+' ('+x.privilege+')').join(', '));
 app.listen(E.PORT||3000,()=>console.log('POS running on http://localhost:'+(E.PORT||3000)));
})().catch(e=>{console.error('Startup failed:',e.message);process.exit(1)});