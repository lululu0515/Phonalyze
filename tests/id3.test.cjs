const test=require('node:test');
const assert=require('node:assert/strict');
const read=require('../id3.js');
const {parse}=require('../lyrics.js');
const join=(...args)=>Buffer.concat(args.map(x=>Buffer.from(x)));
const size=n=>[n>>21,n>>14&127,n>>7&127,n&127];
function tag(...frames){
  const body=join(...frames);
  return join('ID3',[4,0,0],size(body.length),body);
}
const frame=(id,b)=>join(id,size(b.length),[0,0],b);
const plain=frame('USLT',join([3],'zho\0中文歌词'));
test('plain USLT and FFmpeg custom lyrics',()=>{
  assert.equal(read(tag(plain)).embedded,'中文歌词');
  assert.equal(read(tag(frame('TXXX',join([3],'USLT\0一二三')))).embedded,'一二三');
});
test('custom synchronized and unsynced lyric keys ignore unrelated text',()=>{
  for(const name of ['SYNCEDLYRICS','UNSYNCEDLYRICS','Synced Lyrics','Lyrics-eng','歌詞']){
    const tagged=frame('TXXX',join([3],name+'\0[00:02.10]测音'));
    assert.equal(read(tag(tagged)).embedded,'[00:02.10]测音');
  }
  assert.equal(read(tag(frame('TXXX',join([3],'LYRICIST\0填词人')))).embedded,'');
});
test('UTF16 USLT with blank description',()=>{
  const text='[00:04.00]月光';
  const f=frame('USLT',join([1],'chi',[255,254,0,0,255,254],Buffer.from(text,'utf16le')));
  assert.equal(read(tag(f)).embedded,text);
});
test('timed SYLT takes precedence, cover following lyrics is still read',async()=>{
  const f=frame('SYLT',join([3],'zho',[2,1,0],'第一句\0',[0,0,0,0],'第二句\0',[0,0,5,220]));
  const art=t=>frame('APIC',join([3],'image/jpeg\0',[t,0,255,216,t]));
  const r=read(tag(plain,art(4),f,art(3)));
  assert.deepEqual(parse(r.embedded).lines.map(x=>x.start),[0,1500]);
  assert.equal(r.cover.type,'image/jpeg');
  assert.deepEqual([...new Uint8Array(await r.cover.arrayBuffer())],[255,216,3]);
});
test('bad tags are ignored and linked images are never loaded',()=>{
  assert.equal(read(tag(plain).subarray(0,14)).embedded,'');
  assert.equal(read(tag(frame('APIC',join([0],'-->\0',[3,0],'https://example.org')))).cover,null);
});

test('video labels use the embedded title and artist irrespective of filename order',()=>{
  const data=read(tag(frame('TIT2',join([3],'歌曲标题\0')),frame('TPE1',join([1,255,254],Buffer.from('歌手','utf16le')))));
  assert.equal(data.title,'歌曲标题');
  assert.equal(data.artist,'歌手');
});
