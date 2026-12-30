// Retiros entre sucursales - Tubomarket
import { FIREBASE, DOMINIO, SUCURSALES as SUC, USUARIOS as USR } from './config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, query, where, onSnapshot, getDocFromServer, runTransaction, serverTimestamp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';

const fb=initializeApp(FIREBASE),auth=getAuth(fb);
const db=initializeFirestore(fb,{localCache:persistentLocalCache({tabManager:persistentMultipleTabManager()})});
const RET=collection(db,'retiros'),MOV=collection(db,'movs');

// ---------- Utilidades ----------
let CAT=[];
const $=i=>document.getElementById(i);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const iso=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const dia=n=>{const d=new Date();d.setDate(d.getDate()+n);return iso(d)};
const fmt=s=>s.split('-').reverse().join('/');
const ahora=()=>{const d=new Date();return fmt(iso(d))+' '+d.toTimeString().slice(0,5)};
const opts=(a,v)=>a.map(x=>`<option${x===v?' selected':''}>${esc(x)}</option>`).join('');
const falta=r=>r.items.reduce((t,i)=>t+Math.max(0,Math.round((i.c-i.e)*100)),0);
const abierto=r=>r.est==='pendiente'||r.est==='preparado';
const num=n=>Number(n).toLocaleString('es-AR',{maximumFractionDigits:2});
const cant=(n,u)=>u==='KG'?num(n)+' kg':u==='MT'?num(n)+' m':num(n)+(n===1?' unidad':' unidades');
const nom=i=>(i.cod?i.cod+' · ':'')+i.m,dec=i=>i.u==='KG'||i.u==='MT',red2=n=>Math.round(n*100)/100;
const vacio=()=>({f:'',c:'',r:'',d:dia(0),p:'si',items:[{m:'',c:''}]});
// La clave de la factura ignora guiones y espacios: evita cargarla dos veces
const clave=f=>String(f).toUpperCase().replace(/[^A-Z0-9Ñ]/g,'');

// ---------- Estado ----------
let YO=null,S={suc:'',tab:'retiros',draft:vacio(),rs:[],ms:[]},prev=null,tmr,extra=null;
const kloc=()=>'tm-retiros:'+YO.u;
const save=()=>{try{localStorage.setItem(kloc(),JSON.stringify({suc:S.suc,draft:S.draft}))}catch{}};
function leerLocal(){let g={};try{g=JSON.parse(localStorage.getItem(kloc()))||{}}catch{}
  S.suc=YO.suc||(SUC.includes(g.suc)?g.suc:'');S.draft=g.draft?.items?g.draft:vacio()}
const puede=(...sucs)=>!YO.suc||sucs.includes(YO.suc),firma=()=>ahora()+' '+YO.n;
const sello=()=>({act:serverTimestamp(),actPor:YO.mail});

// ---------- Datos en vivo ----------
let bajas=[],bajaDia=null,hoy='',A=new Map,B=new Map,C=new Map,D=new Map,listoA=false;
const aMapa=s=>new Map(s.docs.map(d=>[d.id,{...d.data(),id:d.id}]));
function juntar(){S.rs=[...new Map([...B,...A]).values()];S.ms=[...new Map([...D,...C]).values()];if(YO)pintarDatos()}
function falloDatos(e){console.error(e);aviso(e.code==='permission-denied'?'Tu usuario no tiene permiso para ver los datos. Avisale a Alejandro.':'No se pudieron leer los datos. Recargá la página.')}
let tred;
function red(caido){clearTimeout(tred);if(!caido)$('red').hidden=true;else tred=setTimeout(()=>$('red').hidden=false,navigator.onLine?5000:0)}
function escuchar(){
  parar();hoy=dia(0);
  bajas=[onSnapshot(query(RET,where('est','in',['pendiente','preparado'])),{includeMetadataChanges:true},s=>{A=aMapa(s);listoA=true;red(s.metadata.fromCache);juntar()},falloDatos),
    onSnapshot(query(RET,where('cierre','>=',dia(-7))),s=>{B=aMapa(s);juntar()},falloDatos),
    onSnapshot(query(MOV,where('pend','==',true)),s=>{C=aMapa(s);juntar()},falloDatos)];
  escucharDia()}
function escucharDia(){bajaDia?.();D=new Map;bajaDia=onSnapshot(query(MOV,where('dia','==',fdia())),s=>{D=aMapa(s);juntar()},falloDatos)}
function parar(){bajas.forEach(f=>f());bajas=[];bajaDia?.();bajaDia=null;A=new Map;B=new Map;C=new Map;D=new Map;listoA=false}
setInterval(()=>{if(YO&&hoy!==dia(0))escuchar()},60000); // la app queda abierta de un día para otro
addEventListener('offline',()=>red(true));

// ---------- Escritura ----------
class Aviso extends Error{}
function mensaje(e){
  if(e instanceof Aviso)return e.message;console.error(e);
  if(e.code==='permission-denied')return 'Tu usuario no puede hacer esto en esa sucursal.';
  if(!navigator.onLine||e.code==='unavailable'||e.code==='deadline-exceeded')return 'Sin conexión: no se guardó. Probá de nuevo cuando vuelva internet.';
  return 'No se pudo guardar. Probá de nuevo.'}
function aviso(t,des){prev=des||null;$('tt').textContent=t;$('undo').hidden=!des;$('toast').hidden=false;clearTimeout(tmr);tmr=setTimeout(()=>{$('toast').hidden=true;prev=null},des?10000:6000)}
const tx=f=>{if(!navigator.onLine)return Promise.reject(new Aviso('Sin conexión: no se guardó. Probá de nuevo cuando vuelva internet.'));return runTransaction(db,f)};
const CAMPOS=['retira','est','pago','sin','items','cierre','movs'];
// Cambia un retiro solo si nadie lo tocó mientras tanto. "fn" devuelve los campos nuevos, el historial y, si corresponde, un movimiento
async function cambiar(r,msg,fn,sinDeshacer){
  const ref=doc(RET,r.id),mref=doc(MOV);let antes,hayMov;
  await tx(async t=>{const s=await t.get(ref);if(!s.exists()||s.data().v!==r.v)throw new Aviso('Otra persona lo modificó recién. Revisá cómo quedó y probá de nuevo.');
    const d=s.data(),n=fn(structuredClone({...d,act:null}));antes=Object.fromEntries(CAMPOS.map(k=>[k,d[k]]));hayMov=!!n.mov;
    t.update(ref,{...n.campos,...(hayMov?{movs:[...d.movs,mref.id]}:{}),log:[...d.log,`${firma()}: ${n.log}`],v:d.v+1,...sello()});
    if(hayMov)t.set(mref,{...n.mov,...sello()})});
  aviso(msg,sinDeshacer?null:async()=>{await tx(async t=>{const s=await t.get(ref),m=hayMov?await t.get(mref):null;
    if(s.data().v!==r.v+1||(m&&!m.data().pend))throw new Aviso('Ya no se puede deshacer: hubo otro cambio después.');
    t.update(ref,{...antes,log:[...s.data().log,`${firma()}: deshizo el último cambio`],v:r.v+2,...sello()});
    if(m)t.update(mref,{pend:false,anulado:true,...sello()})})})}
const nuevoMov=(r,de,a,items)=>({rid:r.id,fac:r.fac,de,a,items,dia:dia(0),cuando:ahora(),nro:'',por:'',pend:true,anulado:false});

// ---------- Pantalla ----------
function tarjeta(r){
  const aca=r.retira===S.suc,op=abierto(r),parcial=op&&r.items.some(i=>i.e);
  const b=(a,t,c='')=>`<button data-a="${a}" data-id="${r.id}" class="${c}">${t}</button>`;
  return`<article><div class="row"><h3>${esc(r.cli)}</h3><span class="st ${r.est==='pendiente'?'pend':r.est}">${parcial?'Entrega parcial':r.est[0].toUpperCase()+r.est.slice(1)}</span></div>
  <p>Factura <b>${esc(r.fac)}</b>, ${fmt(r.fecha)}<br>Facturó ${esc(r.vende)}. Retira en <b>${esc(r.retira)}</b></p>
  ${op&&!r.pago?'<p class="bad">Debe saldo: cobrar antes de entregar</p>':''}${op&&r.sin?`<p class="bad">${esc(r.retira)} avisó que le falta stock</p>`:''}
  ${r.est==='entregado'?'<p class="bad">Ya entregada, no volver a entregar</p>':''}
  <ul>${r.items.map(i=>`<li><span>${esc(nom(i))}</span><b>${i.e&&op?red2(i.c-i.e)?`faltan ${num(red2(i.c-i.e))} de ${cant(i.c,i.u)}`:'entregado':cant(i.c,i.u)}</b></li>`).join('')}</ul>
  <details data-d="${r.id}"><summary>Historial</summary>${r.log.map(l=>`<p>${esc(l)}</p>`).join('')}</details>
  ${op?`<div class="acts">${aca?b('ent','Entregar','main')+(r.est==='pendiente'?b('prep','Preparado'):'')+b('sin',r.sin?'Ya hay stock':'Falta stock'):''}${puede(r.vende,r.retira)?b('camb','Cambiar sucursal')+b('canc','Cancelar'):''}</div>`:!YO.suc&&r.items.some(i=>i.e)?`<div class="acts">${b('corr','Corregir entrega')}</div>`:''}</article>`;
}
// Resumen diario: agrupa por origen, destino y N° cargado, y suma cada material
let mdia='';
const fdia=()=>mdia||dia(0),delDia=m=>m.dia===fdia(),visible=m=>$('mv').value==='todas'||m.de===S.suc;
function agrupar(l){const g={};for(const m of l){const k=[m.de,m.a,m.nro].join('|'),x=g[k]??={de:m.de,a:m.a,nro:m.nro,por:m.por,ids:[],facs:new Set,mat:{}};x.ids.push(m.id);x.facs.add(m.fac);
  for(const i of m.items)(x.mat[nom(i).toLowerCase().replace(/\s+/g,' ')]??={cod:i.cod,m:i.m,u:i.u,c:0}).c+=i.c}
  return Object.values(g).map(x=>({...x,facs:[...x.facs],items:Object.values(x.mat).map(i=>({...i,c:red2(i.c)}))})).sort((a,b)=>SUC.indexOf(a.de)-SUC.indexOf(b.de)||SUC.indexOf(a.a)-SUC.indexOf(b.a))}
const textoMov=g=>`${g.de} ==> ${g.a}\n${g.items.map(i=>`${nom(i)}: ${cant(i.c,i.u)}`).join('\n')}\nFacturas: ${g.facs.join(', ')}`;
const mov=g=>`<article><p class="route">${esc(g.de)} ⇒ ${esc(g.a)}</p><ul>${g.items.map(i=>`<li><span>${esc(nom(i))}</span><b>${cant(i.c,i.u)}</b></li>`).join('')}</ul>
  <p>${g.facs.length>1?'Facturas':'Factura'} <b>${esc(g.facs.join(', '))}</b>${g.nro?`<br>Movimiento N° <b>${esc(g.nro)}</b>${g.por?', cargado por '+esc(g.por):''}`:''}</p>
  <div class="acts">${g.nro||!puede(g.de)?'':`<button class="main" data-g="carg" data-ids="${g.ids}">Marcar cargado</button>`}<button data-g="copy" data-ids="${g.ids}">Copiar texto</button></div></article>`;
const copiar=async(t,b)=>{const o=b.textContent;try{await navigator.clipboard.writeText(t);b.textContent='Copiado'}catch{b.textContent='No se pudo copiar'}setTimeout(()=>b.textContent=o,2000)};
function resumen(){
  const l=S.ms.filter(m=>delDia(m)&&visible(m)),p=agrupar(l.filter(m=>m.pend));
  $('md').value=fdia();$('mt').textContent=$('mv').value==='todas'?'Movimientos de todas las sucursales':S.suc?'Movimientos que carga '+S.suc:'Elegí en qué sucursal estás';
  $('lm').innerHTML=p.map(mov).join('')||nada('No hay movimientos pendientes ese día.');
  $('lc').innerHTML=agrupar(l.filter(m=>m.nro)).map(mov).join('')||nada('Todavía no se cargó ninguno.');$('ctodo').hidden=!p.length;
  const at=[...new Set(S.ms.filter(m=>m.pend&&visible(m)).map(m=>m.dia))].filter(d=>d<dia(0)&&d!==fdia()).sort();
  $('atr').innerHTML=at.length?`<div class="empty" style="padding:16px 18px"><p class="bad">Quedaron movimientos sin cargar de días anteriores</p><div class="acts" style="margin-top:8px">${at.map(d=>`<button style="flex:none" data-dia="${d}">Ver ${fmt(d)}</button>`).join('')}</div></div>`:'';
}
const nada=t=>`<p class="empty" style="grid-column:1/-1">${t}</p>`;

let tbus,nbus=0;
function lista(){
  const q=$('bus').value.trim().toLowerCase(),v=$('ver').value,kq=clave(q);
  const f={aca:r=>r.retira===S.suc&&abierto(r),vend:r=>r.vende===S.suc&&r.retira!==S.suc&&abierto(r),cerr:r=>!abierto(r)&&(r.retira===S.suc||r.vende===S.suc),todo:()=>true}[v];
  let l=S.rs.filter(q?r=>(r.fac+' '+r.cli).toLowerCase().includes(q)||(kq.length>2&&r.id.includes(kq)):f).sort((a,b)=>a.fecha.localeCompare(b.fecha));
  if(q&&!l.length&&extra?.k===kq&&extra.r)l=[extra.r];
  $('rt').textContent=q?'Resultado de la búsqueda':!S.suc&&v!=='todo'?'Elegí en qué sucursal estás':{aca:'Para entregar en '+S.suc,vend:'Vendidos en '+S.suc+', retiran en otra',cerr:'Entregados y cancelados, últimos 7 días',todo:'Todas las sucursales'}[v];
  const ab=new Set([...document.querySelectorAll('#lista details[open]')].map(d=>d.dataset.d));
  $('lista').innerHTML=l.map(tarjeta).join('')||nada(!listoA?'Cargando…':q?extra?.k!==kq?'Buscando…':extra.fallo?'Sin conexión: no se puede confirmar si está cargada. No entregar.':'No está cargada. No entregar sin confirmar con la sucursal que facturó.':'No hay retiros en esta vista.');
  document.querySelectorAll('#lista details').forEach(d=>d.open=ab.has(d.dataset.d));
}
// Si no está entre los recientes, busca la factura exacta en todo el historial
function buscarFactura(){clearTimeout(tbus);const k=clave($('bus').value),n=++nbus;extra=null;lista();if(!$('bus').value.trim())return;
  tbus=setTimeout(async()=>{let x={k};if(k)try{const s=await getDocFromServer(doc(RET,k));x.r=s.exists()?{...s.data(),id:s.id}:null}catch(e){x.fallo=true}
    if(n===nbus){extra=x;lista()}},500)}
function items(){$('its').innerHTML=S.draft.items.map((i,n)=>`<div class="it"><div class="cb"><input id="im${n}" data-n="${n}" data-k="m" role="combobox" aria-expanded="false" aria-controls="op${n}" aria-autocomplete="list" autocomplete="off" aria-label="Material ${n+1}" placeholder="Buscar material" value="${esc(i.cod?nom(i):i.m)}" required><ul id="op${n}" role="listbox" hidden></ul></div><input id="ic${n}" data-n="${n}" data-k="c" type="number" min="${dec(i)?'0.01':'1'}" step="${dec(i)?'0.01':'1'}" inputmode="decimal" aria-label="Cantidad" placeholder="${{KG:'Kg',MT:'Metros'}[i.u]||'Cant.'}" value="${esc(i.c)}" required><button type="button" data-q="${n}" aria-label="Quitar material">✕</button></div>`).join('')}
// Buscador: texto en código o descripción; las pulgadas se pasan a milímetros
const lim=t=>String(t).toLowerCase().replace(/ñ/g,'~').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/~/g,'ñ').replace(/,/g,'.').replace(/×/g,'x');
const prep=m=>({...m,h:lim(m.c+' '+m.d),k:lim(m.c),ns:(lim(m.d).match(/\d+(\.\d+)?/g)||[]).map(Number),ps:lim(m.d).split(/[^a-z0-9ñ]+/)});
function terminos(q,mixto){
  const t=[],pul=/\/|"/.test(q);
  if(mixto)q=q.replace(/(\d+)\s+(\d+)\/(\d+)"?/g,(_,a,b,c)=>` =${+a+b/c} `);
  q=q.replace(/(\d+)\/(\d+)"?/g,(_,b,c)=>` =${b/c}_${b}/${c} `).replace(/(\d+(?:\.\d+)?)"/g,' =$1_$1" ').replace(/([\d\s])x(?=[\s\d=])/g,'$1 ');
  for(const w of q.split(/\s+/).filter(Boolean)){if(w[0]==='='){const[v,raw]=w.slice(1).split('_');t.push({mm:v*25.4,raw});continue}
    const n=+w;if(n===n)t.push({n,w,mm:pul?n*25.4:0});else t.push({w})}
  return t}
// Cada medida del material se usa una sola vez (40x40 pide dos lados de 40)
function puntaje(m,t){let p=0,k;const ns=[...m.ns],usa=f=>{k=ns.findIndex(f);if(k<0)return false;ns.splice(k,1);return true};for(const x of t){
  if(x.mm&&usa(v=>Math.abs(v-x.mm)<.07))p+=3;
  else if(x.raw&&m.h.includes(x.raw))p+=2;
  else if(x.n!==undefined&&usa(v=>v===x.n))p+=3;
  else if(x.w&&m.k===x.w)p+=6;else if(x.w&&m.k.startsWith(x.w))p+=2;
  else if(x.w&&(x.n!==undefined?x.w.length>2&&m.k.includes(x.w):x.w.length>1?m.h.includes(x.w):m.ps.includes(x.w)))p+=1;else return 0}return p}
function buscar(q){q=lim(q).trim();if(!q)return[];
  const f=x=>{const t=terminos(q,x);return CAT.map(m=>[puntaje(m,t),m]).filter(a=>a[0]).sort((a,b)=>b[0]-a[0]||(a[1].u==='MT')-(b[1].u==='MT')||a[1].d.length-b[1].d.length||a[1].d.localeCompare(b[1].d))};
  const r=f(true);return(r.length?r:f(false)).map(a=>a[1])}
let ops=[],act=-1;
function abrir(inp){const u=$('op'+inp.dataset.n),l=buscar(inp.value);ops=l.slice(0,40);act=ops.length?0:-1;
  u.innerHTML=ops.map((m,k)=>`<li id="o${k}" role="option" data-o="${k}" aria-selected="${k===0}"><b>${esc(m.c)}</b> ${esc(m.d)}</li>`).join('')+(l.length?l.length>40?`<li class="mas">Hay ${l.length}. Agregá una medida para achicar la lista.</li>`:'':'<li class="mas">No está en el listado.</li>');
  u.hidden=!inp.value.trim()||!CAT.length;inp.setAttribute('aria-expanded',!u.hidden)}
function cerrar(){document.querySelectorAll('.cb ul').forEach(u=>u.hidden=true);document.querySelectorAll('.cb input').forEach(i=>i.setAttribute('aria-expanded','false'))}
function elegir(n,m){S.draft.items[n]={...S.draft.items[n],cod:m.c,m:m.d,u:m.u};save();items();$('ic'+n).focus()}
function pintarDatos(){
  $('n1').textContent=S.rs.filter(r=>r.retira===S.suc&&abierto(r)).length;$('n2').textContent=agrupar(S.ms.filter(m=>m.pend&&m.de===S.suc)).length;
  lista();resumen()}
function pintarForm(){const d=S.draft;$('fs').textContent=S.suc?'de '+S.suc:'(elegí arriba en qué sucursal estás)';$('ff').value=d.f;$('fc').value=d.c;$('fd').value=d.d;$('fp').value=d.p;
  $('fr').innerHTML='<option value="">Elegir sucursal</option>'+opts(SUC,d.r);items()}
function pintar(){
  $('usr').textContent=YO.n;$('suc').innerHTML=(S.suc?'':'<option value="">Elegir</option>')+opts(SUC,S.suc);$('suc').disabled=!!YO.suc;
  for(const t of['retiros','nuevo','movs']){$(t).hidden=S.tab!==t;const b=document.querySelector(`[data-tab=${t}]`);S.tab===t?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current')}
  pintarDatos();pintarForm()}

// ---------- Acciones ----------
let alOk=null,ocupado=false;
function dialogo(t,html,ok,fn){$('dt').textContent=t;$('df').innerHTML=html+`<p class="bad" id="de" role="alert"></p><div class="acts"><button type="button" id="dx">Volver</button><button class="main" id="dok">${ok}</button></div>`;alOk=fn;$('dlg').showModal()}
// Bloquea el botón mientras guarda, para que un doble toque no repita la acción
async function guardar(boton,fn,error){if(ocupado)return false;ocupado=true;const o=boton.textContent;boton.disabled=true;boton.textContent='Guardando…';
  try{return await fn()!==false}catch(e){error(mensaje(e));return false}finally{ocupado=false;boton.disabled=false;boton.textContent=o}}
const directo=(b,fn)=>guardar(b,fn,t=>aviso(t));
const acc={
  prep:(r,b)=>directo(b,()=>cambiar(r,'Marcado como preparado',()=>({campos:{est:'preparado'},log:`${r.retira} lo preparó`}))),
  sin:(r,b)=>directo(b,()=>cambiar(r,r.sin?'Stock resuelto':'Las otras sucursales ven que falta stock',d=>({campos:{sin:!d.sin},log:`${d.sin?'ya hay stock':'falta stock'} en ${r.retira}`}))),
  camb:r=>dialogo('Cambiar sucursal',`<label for="ns">Ahora retira en<select id="ns">${opts(SUC.filter(s=>s!==r.retira))}</select></label>`,'Cambiar',()=>{const n=$('ns').value;
    return cambiar(r,'Ahora retira en '+n,d=>({campos:{retira:n,est:'pendiente',sin:false},log:`pasó de ${d.retira} a ${n}`}),!puede(n,r.vende))}),
  canc:r=>dialogo('Cancelar retiro',`<label for="mo">Motivo<input id="mo" required></label>`,'Cancelar retiro',()=>{const m=$('mo').value.trim();if(!m)throw new Aviso('Escribí el motivo.');
    return cambiar(r,'Retiro cancelado',()=>({campos:{est:'cancelado',cierre:dia(0)},log:`cancelado. ${m}`}))}),
  ent:r=>dialogo('Entregar a '+r.cli,`${r.pago?'':'<label class="q" for="pg"><span class="bad">Debe saldo. Confirmo que ya pagó</span><input id="pg" type="checkbox" required></label>'}<p class="sub">Si se lleva una parte, bajá la cantidad.</p>${r.items.map((i,n)=>red2(i.c-i.e)>0?`<label class="q" for="e${n}"><span>${esc(nom(i))} (${{KG:'kg',MT:'metros'}[i.u]||'unidades'})</span><input id="e${n}" type="number" min="0" max="${red2(i.c-i.e)}" step="${dec(i)?'0.01':'1'}" value="${red2(i.c-i.e)}" required></label>`:'').join('')}<label for="qr">Quién retira<input id="qr" required autocomplete="off"></label>`,'Confirmar entrega',()=>{
    const lleva=r.items.map((i,n)=>$('e'+n)?+$('e'+n).value:0),quien=$('qr').value.trim();
    if(!lleva.some(Boolean))throw new Aviso('Indicá al menos una cantidad.');if(!quien)throw new Aviso('Escribí quién retira.');
    const cruz=r.retira!==r.vende;
    return cambiar(r,cruz?`Entregado. Movimiento a cargar: ${r.retira} ⇒ ${r.vende}`:'Entregado',d=>{
      d.items.forEach((i,n)=>i.e=red2(i.e+lleva[n]));const fin=!falta(d);
      return{campos:{pago:true,items:d.items,...(fin?{est:'entregado',cierre:dia(0)}:{})},
        log:`${r.retira} entregó ${d.items.map((i,n)=>lleva[n]?`${i.cod} x ${num(lleva[n])}`:'').filter(Boolean).join(', ')}. Retiró: ${quien}`,
        // El sistema descontó en la que facturó: se corrige desde la que entregó
        mov:cruz&&nuevoMov(r,r.retira,r.vende,d.items.map((i,n)=>({cod:i.cod,m:i.m,u:i.u,c:lleva[n]})).filter(i=>i.c))}})}),
  // Para una entrega marcada por error. Lo que ya se cargó en el sistema se compensa con el movimiento inverso
  corr:r=>dialogo('Corregir entrega',`<p>La factura <b>${esc(r.fac)}</b> vuelve a quedar pendiente en ${esc(r.retira)}, sin nada entregado. Si su movimiento ya se cargó en el sistema, se agrega el inverso para compensarlo.</p><label for="mo">Motivo<input id="mo" required></label>`,'Corregir',async()=>{
    const mot=$('mo').value.trim();if(!mot)throw new Aviso('Escribí el motivo.');const ref=doc(RET,r.id);
    await tx(async t=>{const s=await t.get(ref),d=s.data();if(d.v!==r.v)throw new Aviso('Otra persona lo modificó recién. Revisá cómo quedó y probá de nuevo.');
      const ms=[];for(const id of d.movs)ms.push(await t.get(doc(MOV,id)));
      for(const m of ms){const x=m.data();if(x.pend)t.update(m.ref,{pend:false,anulado:true,...sello()});else if(x.nro)t.set(doc(MOV),{...nuevoMov({id:r.id,fac:x.fac},x.a,x.de,x.items),...sello()})}
      t.update(ref,{est:'pendiente',cierre:'',movs:[],items:d.items.map(i=>({...i,e:0})),log:[...d.log,`${firma()}: corrigió la entrega. ${mot}`],v:d.v+1,...sello()})});
    aviso('Volvió a quedar pendiente')}),
  carg:(ms,g)=>dialogo('Marcar como cargado',`<p>${esc(g.de)} ⇒ ${esc(g.a)}</p><label for="nm">N° de movimiento del sistema<input id="nm" required autocomplete="off"></label>`,'Guardar',async()=>{
    const n=$('nm').value.trim();if(!n)throw new Aviso('Escribí el número.');const refs=ms.map(m=>doc(MOV,m.id));
    await tx(async t=>{for(const f of refs){const x=(await t.get(f)).data();if(!x.pend)throw new Aviso(x.nro?`Ya lo cargó ${x.por} con el N° ${x.nro}.`:'La entrega se corrigió recién. Revisá el resumen.')}
      refs.forEach(f=>t.update(f,{nro:n,por:YO.n,pend:false,...sello()}))});
    aviso('Movimiento cargado',()=>tx(async t=>{for(const f of refs)if((await t.get(f)).data().nro!==n)throw new Aviso('Ya no se puede deshacer: hubo otro cambio después.');
      refs.forEach(f=>t.update(f,{nro:'',por:'',pend:true,...sello()}))}))})
};
$('its').addEventListener('input',e=>{if(e.target.dataset.k==='m')abrir(e.target)});
$('its').addEventListener('pointerdown',e=>{if(e.target.closest('[role=option]')&&e.pointerType==='mouse')e.preventDefault()});
$('its').addEventListener('focusout',e=>{if(e.target.dataset.k==='m')setTimeout(()=>{if(document.activeElement!==e.target)cerrar()},150)});
$('its').addEventListener('click',e=>{const l=e.target.closest('[role=option]');if(l)elegir(+l.closest('.it').querySelector('input').dataset.n,ops[l.dataset.o])});
$('its').addEventListener('keydown',e=>{const t=e.target,u=t.dataset.k==='m'&&$('op'+t.dataset.n);if(!u||u.hidden)return;
  if(e.key==='Escape')cerrar();else if(e.key==='Enter'){e.preventDefault();if(ops[act])elegir(+t.dataset.n,ops[act])}
  else if((e.key==='ArrowDown'||e.key==='ArrowUp')&&ops.length){e.preventDefault();act=(act+(e.key==='ArrowDown'?1:-1)+ops.length)%ops.length;[...u.querySelectorAll('[role=option]')].forEach((l,k)=>{l.setAttribute('aria-selected',k===act);if(k===act){l.scrollIntoView({block:'nearest'});t.setAttribute('aria-activedescendant',l.id)}})}});
document.addEventListener('click',e=>{if(!e.target.closest('.cb'))cerrar()});
fetch('materiales.json').then(r=>{if(!r.ok)throw 0;return r.json()}).then(l=>{CAT=l.map(prep)}).catch(()=>$('ce').textContent='No se pudo cargar el listado de materiales. Recargá la página.');
document.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.tab){S.tab=b.dataset.tab;pintar()}
  else if(b.dataset.a){const r=S.rs.find(x=>x.id===b.dataset.id)||(extra?.r?.id===b.dataset.id?extra.r:null);if(r)acc[b.dataset.a](r,b)}
  else if(b.dataset.g){const ids=b.dataset.ids.split(','),ms=S.ms.filter(m=>ids.includes(m.id)),g=agrupar(ms)[0];if(!g)return;b.dataset.g==='copy'?copiar(textoMov(g),b):acc.carg(ms,g)}
  else if(b.dataset.dia){mdia=b.dataset.dia;escucharDia();resumen()}
  else if(b.id==='ctodo')copiar(`MOVIMIENTOS DE STOCK ${fmt(fdia())}\n\n`+agrupar(S.ms.filter(m=>delDia(m)&&visible(m)&&m.pend)).map(textoMov).join('\n\n'),b)
  else if(b.dataset.q){S.draft.items.splice(+b.dataset.q,1);if(!S.draft.items.length)S.draft.items.push({m:'',c:''});save();items()}
  else if(b.id==='mas'){S.draft.items.push({m:'',c:''});save();items();$('im'+(S.draft.items.length-1)).focus()}
  else if(b.id==='dx')$('dlg').close();
  else if(b.id==='undo'&&prev){const f=prev;guardar(b,async()=>{await f();aviso('Se deshizo el cambio')},t=>aviso(t))}
  else if(b.id==='salir')signOut(auth);
});
$('df').addEventListener('submit',async e=>{e.preventDefault();$('de').textContent='';if(await guardar($('dok'),async()=>alOk(),t=>$('de').textContent=t))$('dlg').close()});
$('dlg').addEventListener('cancel',e=>{if(ocupado)e.preventDefault()});
$('suc').addEventListener('change',e=>{S.suc=e.target.value;save();pintar()});
$('md').addEventListener('change',e=>{mdia=e.target.value===dia(0)?'':e.target.value;escucharDia();resumen()});$('mv').addEventListener('change',resumen);
$('ver').addEventListener('change',()=>{$('bus').value='';lista()});$('bus').addEventListener('input',buscarFactura);
$('fn').addEventListener('input',e=>{const t=e.target,d=S.draft;if(t.dataset.k){const it=d.items[t.dataset.n];it[t.dataset.k]=t.value;if(t.dataset.k==='m'){delete it.cod;delete it.u}}else d[{ff:'f',fc:'c',fr:'r',fd:'d',fp:'p'}[t.id]]=t.value;$('fe').textContent='';save()});
$('fn').addEventListener('submit',async e=>{e.preventDefault();const d=S.draft,fac=d.f.trim().toUpperCase(),k=clave(fac),err=t=>$('fe').textContent=t;
  if(!S.suc)return err('Elegí arriba en qué sucursal estás.');
  if(!k||!d.c.trim()||d.items.some(i=>!i.m.trim()))return err('Completá factura, cliente y materiales.');
  if(d.items.some(i=>!i.cod))return err('Elegí cada material de la lista que aparece al escribir.');
  const suc=S.suc,ret=d.r,ref=doc(RET,k);
  const ok=await guardar(e.submitter||$('fn').querySelector('.main'),()=>tx(async t=>{const s=await t.get(ref),x=s.exists()?s.data():null;
    if(x&&(x.est!=='cancelado'||x.movs.length))throw new Aviso(`La factura ${x.fac} ya está cargada: ${x.est}, retira en ${x.retira}.`);
    t.set(ref,{fac,cli:d.c.trim(),vende:suc,retira:ret,fecha:d.d,est:'pendiente',pago:d.p==='si',sin:false,cierre:'',movs:[],v:(x?.v||0)+1,
      items:d.items.map(i=>({cod:i.cod,m:i.m,u:i.u,c:+i.c,e:0})),log:[...(x?.log||[]),`${firma()}: venta cargada en ${suc}`],...sello()})}),err);
  if(ok){S.draft=vacio();S.tab='retiros';$('bus').value='';$('ver').value=ret===suc?'aca':'vend';save();pintar();aviso(`Guardado. Aparece en la lista de ${ret}`)}});

// ---------- Ingreso ----------
const correo=u=>{u=lim(u).trim();return u.includes('@')?u:`${u}@${DOMINIO}`};
$('fl').addEventListener('submit',e=>{e.preventDefault();$('le').textContent='';
  guardar($('fl').querySelector('button'),async()=>{try{await signInWithEmailAndPassword(auth,correo($('lu').value),$('lp').value);$('fl').reset()}
    catch(x){throw new Aviso({'auth/network-request-failed':'Sin conexión. Probá de nuevo.','auth/too-many-requests':'Demasiados intentos. Esperá unos minutos.','auth/operation-not-allowed':'Falta activar Email/password en Firebase.'}[x.code]||'Usuario o contraseña incorrectos.')}},t=>$('le').textContent=t)});
onAuthStateChanged(auth,u=>{
  const p=u&&USR.find(x=>correo(x.u)===u.email);
  $('carga').hidden=true;
  if(u&&!p){$('le').textContent='Ese usuario no está habilitado en la app.';signOut(auth);return}
  YO=p?{...p,mail:u.email}:null;$('login').hidden=!!p;$('app').hidden=!p;$('toast').hidden=true;if($('dlg').open)$('dlg').close();
  if(p){leerLocal();S.tab='retiros';mdia='';extra=null;$('bus').value='';escuchar();pintar()}else{parar();S.rs=[];S.ms=[];$('lista').innerHTML=''}
});
