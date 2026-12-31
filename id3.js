// Read lyrics and artwork from the same bytes passed to Web Audio.
(() => {
  'use strict';
  function number(b,p,n,sync=false) {
    if(p+n>b.length) throw Error('truncated');
    let v=0;
    for(let i=p;i<p+n;i++) {
      if(sync && b[i]>127) throw Error('invalid synchsafe size');
      v=v*(sync?128:256)+b[i];
    }
    return v;
  }
  const unstuff=b=>b.filter((v,i)=>v!==0 || b[i-1]!==255);
  function frameMs(bytes,start) {
    for(let p=start;p<Math.min(start+4096,bytes.length-3);p++) {
      const v=bytes[p+1]>>3&3, rate=bytes[p+2]>>2&3;
      if(bytes[p]!==255 || (bytes[p+1]&230)!==226 || v===1 || rate===3)continue;
      return (v===0?2304:1152)*1000/[44100,48000,32000][rate];
    }
    return 0;
  }
  function lyrics(b,kind,unit) {
    const enc=b[0],wide=enc===1||enc===2;
    if(enc>3)return '';
    let charset=['windows-1252','utf-16le','utf-16be','utf-8'][enc];
    let p=kind==='custom'?1:kind==='sync'?6:4;
    function field(rest=false) {
      const start=p, step=wide?2:1;
      if(rest)p=b.length;
      else {
        while(p+step<=b.length && (b[p] || (wide&&b[p+1])))p+=step;
        if(p+step>b.length)throw Error('missing terminator');
      }
      const raw=b.subarray(start,p);
      if(!rest)p+=step;
      if(enc===1 && raw[0]===254 && raw[1]===255)charset='utf-16be';
      if(enc===1 && raw[0]===255 && raw[1]===254)charset='utf-16le';
      if(enc===0) {
        try{return new TextDecoder('utf-8',{fatal:true}).decode(raw)}catch{}
        if(String.fromCharCode(b[1],b[2],b[3]).match(/chi|zho/i))charset='gb18030';
      }
      return new TextDecoder(charset).decode(raw).replace(/\0+$/,'');
    }
    const desc=field();
    if(kind==='custom'&&!/^(?:(?:un)?sync(?:ed|hroni[sz]ed)?[ _-]?)?(?:lyrics?|uslt|sylt|lrc|歌词|歌詞)(?:[:_-].*)?$/i.test(desc.trim()))return '';
    if(kind!=='sync')return field(true).replace(/\0/g,'\n').trim();
    if(![0,1].includes(b[5]) || !unit)return '';
    const rows=[];
    while(p<b.length && rows.length<20000) {
      const text=field(), t=Math.round(number(b,p,4)*unit);
      p+=4;
      const pad=n=>String(n).padStart(2,'0');
      const stamp=pad(Math.floor(t/60000))+':'+pad(Math.floor(t/1000)%60)+'.'+String(t%1000).padStart(3,'0');
      rows.push({text,stamp});
    }
    if(!rows.some(r=>r.text.trim()))return '';
    const grouped=rows.some(r=>/[\r\n]/.test(r.text));
    let out='',newline=true;
    for(const {text,stamp} of rows) {
      if(!grouped || newline || /^[\r\n]/.test(text))out+='\n['+stamp+']';
      if(grouped)out+='<'+stamp+'>';
      out+=text.replace(/[\r\n]+/g,'');
      newline=/[\r\n]$/.test(text);
    }
    return out.trim();
  }
  function picture(b,legacy) {
    let p=legacy?4:b.indexOf(0,1)+1;
    if(!p || p>=b.length || b[0]>3)return;
    const type=b[p++], step=b[0]===1||b[0]===2?2:1;
    while(p+step<=b.length && (b[p] || (step===2&&b[p+1])))p+=step;
    const raw=b.subarray(p+step);
    const mime=raw[0]===255 && raw[1]===216?'image/jpeg':
      raw[0]===137 && raw[1]===80?'image/png':
      raw[0]===82 && raw[8]===87?'image/webp':raw[0]===71 && raw[1]===73?'image/gif':'';
    if(mime)return {rank:type===3?3:type===0?2:1,blob:new Blob([raw],{type:mime})};
  }
  function read(buffer,result) {
    const bytes=new Uint8Array(buffer), v=bytes[3], flags=bytes[5];
    if(bytes.length<10 || number(bytes,0,3)!==0x494433 || ![2,3,4].includes(v))return '';
    const end=10+number(bytes,6,4,true);
    if(end>bytes.length || end>32*1024*1024 || (v===2 && flags&64))return '';
    let tag=bytes.subarray(10,end),p=0,rank=0,artRank=0;
    if(v<4 && flags&128)tag=unstuff(tag);
    if(flags&64)p=number(tag,0,4,v===4)+(v===3?4:0);
    const header=v===2?6:10;
    for(let n=0;n<4096 && p+header<=tag.length && tag[p];n++) {
      const id=String.fromCharCode(...tag.subarray(p,p+(v===2?3:4)));
      const size=v===2?number(tag,p+3,3):number(tag,p+4,4,v===4);
      const f=v===2?0:tag[p+9];
      p+=header;
      if(p+size>tag.length)break;
      let b=tag.subarray(p,p+size);
      p+=size;
      const kind={USLT:'plain',ULT:'plain',SYLT:'sync',SLT:'sync',TXXX:'custom',TXX:'custom'}[id];
      const art=id==='APIC'||id==='PIC';
      const label={TIT2:'title',TT2:'title',TPE1:'artist',TP1:'artist'}[id];
      if((!kind&&!art&&!label) || !size || size>(art?16777216:2097152) || f&(v===4?12:192))continue;
      if(v===4 && ((flags&128)||(f&2)))b=unstuff(b);
      if(f&(v===4?64:32))b=b.subarray(1);
      if(v===4 && f&1)b=b.subarray(4);
      try {
        if(label && b[0]<=3 && b.length<16384){
          const enc=['utf-8','utf-16le','utf-16be','utf-8'][b[0]];
          const bytes=b.subarray(1);
          let text;
          try{
            text=new TextDecoder(b[0]===1&&b[1]===254?'utf-16be':enc,{fatal:true}).decode(bytes);
          }catch{
            if(b[0]!==0)continue;
            text=new TextDecoder('windows-1252').decode(bytes);
          }
          text=text.replace(/\0+/g,' / ').replace(/( \/ )+$/,'').trim();
          if(text)result[label]=text;
          continue;
        }
        if(art){
          const image=picture(b,v===2);
          if(image && image.rank>artRank){result.cover=image.blob;artRank=image.rank;}
          continue;
        }
        const value=lyrics(b,kind,b[4]===1?frameMs(bytes,end):b[4]===2?1:0);
        const score=kind==='sync'?4:/\[\d+:\d\d/.test(value)?3:kind==='plain'?2:1;
        if(value && score>rank){result.embedded=value.replace(/\r\n?/g,'\n');rank=score;}
      } catch { /* Skip a broken frame without blocking playback. */ }
    }
  }
  globalThis.readId3=buffer=>{
    const result={embedded:'',cover:null};
    try{read(buffer,result)}catch{ /* Keep any complete frames before truncation. */ }
    return result;
  };
  if(typeof module!=='undefined')module.exports=globalThis.readId3;
})();
