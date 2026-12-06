import { build } from 'esbuild';
import { mkdir, copyFile, writeFile, cp } from 'node:fs/promises';
await mkdir('dist-site',{recursive:true});
for(const file of ['index.html','studio.css','key.svg']) await copyFile('site/'+file,'dist-site/'+file);
await cp('site/piano','dist-site/piano',{recursive:true});
await copyFile('demo/Before.mid','dist-site/sample.mid');
await writeFile('dist-site/.nojekyll','');
await build({entryPoints:{studio:'site/studio.mjs','midi-worker':'site/midi-worker.mjs'},outdir:'dist-site',format:'esm',bundle:true,minify:true,platform:'browser',target:['es2022'],loader:{'.lua':'text'},define:{'process.env.FENGARICONF':'undefined',process:'undefined'},legalComments:'linked'});
