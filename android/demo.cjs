require('../demo.js')
require('../music.js')
const fs=require('node:fs')
const d=createDemo()
// Android plays these WAVs natively. Persist the same frame data so reopening
// the demo never synthesizes the audio again on the WebView's UI thread.
fs.writeFileSync('build/assets/demo-pitch.json',JSON.stringify({frames:d.frames,duration:d.duration,hop:d.hop}))
for(const [name,a,minus] of [['mix',d.samples],['voice',d.voice],['back',d.samples,d.voice]]){
 Music.wave(a,d.sampleRate,null,minus).arrayBuffer().then(b=>fs.writeFileSync('build/assets/'+name+'.wav',Buffer.from(b)))
}
