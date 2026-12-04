// Renders print files: node render.js   (needs Playwright). Outputs go next to this file.
const {chromium}=require('playwright');const path=require('path');
(async()=>{const dir=__dirname;const b=await chromium.launch();
 const p=await b.newPage({viewport:{width:420,height:600},deviceScaleFactor:3.125});   // 3.125 x 96 dpi = 300 dpi
 await p.goto('file://'+path.join(dir,'index.html'));await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(500);
 for(const id of ['front','back']) await p.locator('#'+id).screenshot({path:path.join(dir,`business-card-${id}-300dpi.png`)});
 // proof sheet: trim line (0.125in) and safe-area line (0.25in) drawn on top
 await p.addStyleTag({content:'.card::after{content:"";position:absolute;inset:12px;border:1px dashed #ff3b6b;z-index:9}.card::before{content:"";position:absolute;inset:24px;border:1px dashed #38e0ff;z-index:9}'});
 for(const id of ['front','back']) await p.locator('#'+id).screenshot({path:path.join(dir,`proof-${id}.png`)});
 const pp=await b.newPage();await pp.goto('file://'+path.join(dir,'index.html'));await pp.evaluate(()=>document.fonts.ready);await pp.waitForTimeout(500);
 await pp.pdf({path:path.join(dir,'business-card-print.pdf'),width:'3.75in',height:'2.25in',printBackground:true,preferCSSPageSize:true});
 await b.close();console.log('rendered')})()
