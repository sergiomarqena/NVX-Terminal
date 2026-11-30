/* Market-cap data. MEXC does not publish market cap, so it comes from CoinGecko (primary, ranked pages) with
   CoinPaprika as a fallback. Both are keyed by ticker, and tickers are NOT unique (many tiny tokens reuse the
   ticker of a big coin), so every symbol keeps a few candidates and the one whose price is closest to the MEXC
   price wins. Market cap shown in the app = circulating supply x live MEXC price, so it moves with the ticker. */
const num=x=>Number.isFinite(Number(x))?Number(x):0;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

export function createMcap({logErr=()=>{}}={}){
  const GECKO=(process.env.COINGECKO_URL||"https://api.coingecko.com/api/v3").replace(/\/$/,"");
  const PAPRIKA=(process.env.COINPAPRIKA_URL||"https://api.coinpaprika.com/v1").replace(/\/$/,"");
  const KEY=process.env.COINGECKO_API_KEY||"";
  const CMC=(process.env.COINMARKETCAP_URL||"https://pro-api.coinmarketcap.com").replace(/\/$/,""),CMC_KEY=process.env.COINMARKETCAP_API_KEY||"";
  const CMC_LIMIT=Math.max(200,Math.min(5000,Number(process.env.CMC_LIMIT||2000)));              // 1 credit per 200 coins; the free plan has 10,000 credits a month
  const PAGES=Math.max(1,Math.min(20,Number(process.env.MCAP_PAGES||8)));          // 250 coins per page
  const GAP=Math.max(0,Number(process.env.MCAP_PAGE_GAP_MS??12000));                  // free CoinGecko tier is ~10-30 calls/min
  const EVERY=Math.max(5,Number(process.env.MCAP_REFRESH_MIN||30))*60000;
  let table=new Map();                                                                // TICKER -> [{supply,price,mcap,rank,name}]
  const st={source:null,count:0,updatedAt:0,nextAt:0,everyMs:EVERY,error:null,running:false,pages:0};

  const add=(m,sym,e)=>{if(!sym||!(e.mcap>0)||!(e.price>0))return;sym=String(sym).toUpperCase();let a=m.get(sym);if(!a)m.set(sym,a=[]);if(a.length<6)a.push({...e,supply:e.mcap/e.price});};
  async function json(url,headers={}){const r=await fetch(url,{headers:{accept:"application/json","user-agent":"NORDVEX-RSI-Screener/2.0",...headers},signal:AbortSignal.timeout(25000)});if(!r.ok)throw new Error("HTTP "+r.status+" "+url.split("?")[0]);return r.json();}

  async function fromGecko(){
    const m=new Map(),headers=KEY?{"x-cg-demo-api-key":KEY}:{};let pages=0,lastErr=null;
    for(let p=1;p<=PAGES;p++){
      try{
        const rows=await json(GECKO+"/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page="+p+"&sparkline=false",headers);
        if(!Array.isArray(rows))throw new Error(String(rows&&rows.status&&rows.status.error_message||"unexpected CoinGecko reply"));
        if(!rows.length)break;pages++;
        rows.forEach((r,i)=>add(m,r.symbol,{mcap:num(r.market_cap),price:num(r.current_price),rank:num(r.market_cap_rank)||(p-1)*250+i+1,name:r.name}));
      }catch(e){lastErr=e;if(!pages)throw e;break;}                                 // keep the pages we already have
      if(p<PAGES)await sleep(GAP);
    }
    if(!pages)throw lastErr||new Error("CoinGecko returned nothing");
    return{m,pages,partial:!!lastErr};
  }
  /* CoinMarketCap (needs COINMARKETCAP_API_KEY): the whole top list in ONE call, so no paging and no rate-limit trouble */
  async function fromCmc(){
    const j=await json(CMC+"/v1/cryptocurrency/listings/latest?start=1&limit="+CMC_LIMIT+"&convert=USD&sort=market_cap",{"X-CMC_PRO_API_KEY":CMC_KEY});
    const rows=j&&j.data;if(!Array.isArray(rows)||!rows.length)throw new Error(String(j&&j.status&&j.status.error_message||"unexpected CoinMarketCap reply"));
    const m=new Map();
    for(const r of rows){const q=r.quote&&r.quote.USD||{},price=num(q.price),mcap=num(q.market_cap)||num(r.circulating_supply)*price;add(m,r.symbol,{mcap,price,rank:num(r.cmc_rank),name:r.name});}
    return{m,pages:1,partial:false};
  }
  async function fromPaprika(){
    const rows=await json(PAPRIKA+"/tickers?quotes=USD"),m=new Map();
    if(!Array.isArray(rows))throw new Error("unexpected CoinPaprika reply");
    for(const r of rows){const q=r.quotes&&r.quotes.USD||{};add(m,r.symbol,{mcap:num(q.market_cap),price:num(q.price),rank:num(r.rank),name:r.name});}
    return{m,pages:1,partial:false};
  }
  async function refresh(){
    if(st.running)return;st.running=true;
    try{
      let res,src="CoinGecko";
      if(CMC_KEY){try{res=await fromCmc();src="CoinMarketCap";}catch(e){logErr(new Error("MCAP CoinMarketCap: "+e.message));}}
      if(!res){try{res=await fromGecko();}catch(e){logErr(new Error("MCAP CoinGecko: "+e.message));src="CoinPaprika";res=await fromPaprika();}}
      /* CoinGecko's free tier rate-limits long paging: fill whatever it did not deliver from CoinPaprika, then from the previous table */
      if(res.partial&&src==="CoinGecko"){try{const pp=await fromPaprika();for(const[k,v]of pp.m)if(!res.m.has(k))res.m.set(k,v);src="CoinGecko + CoinPaprika";}catch(e){logErr(new Error("MCAP CoinPaprika fill: "+e.message));}}
      if(res.partial)for(const[k,v]of table)if(!res.m.has(k))res.m.set(k,v);
      /* never replace a good table with a clearly worse one (e.g. a 429 on page 2) */
      if(res.m.size>=Math.min(200,table.size)||!table.size){table=res.m;st.source=src;st.everyMs=src==="CoinMarketCap"?Math.max(EVERY,3600000):EVERY;st.count=res.m.size;st.pages=res.pages;st.updatedAt=Date.now();st.error=res.partial?"CoinGecko rate-limited — gaps filled from "+(src.includes("Paprika")?"CoinPaprika":"previous data"):null;}
    }catch(e){st.error=String(e.message||e);logErr(new Error("MCAP: "+st.error));}
    finally{st.running=false;st.nextAt=Date.now()+(st.updatedAt?st.everyMs:120000);}
  }
  function start(){const loop=async()=>{await refresh();setTimeout(loop,Math.max(1000,st.nextAt-Date.now())).unref();};loop();}
  /* best candidate for a MEXC base asset: price within 0.5x-2x of the MEXC price, otherwise nothing (wrong match is worse than no data) */
  function pick(base,price){
    const a=table.get(String(base||"").toUpperCase());if(!a||!a.length)return null;
    if(!(price>0))return a[0];
    let best=null,bd=Infinity;for(const e of a){const d=Math.abs(Math.log(e.price/price));if(d<bd){bd=d;best=e;}}
    return bd<=Math.log(2)?best:null;
  }
  return{start,refresh,pick,status:()=>({...st}),_set:t=>{table=t;}};
}
