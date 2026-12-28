// Run with node dev/root-choice.mjs and playwright-core with Chromium installed.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { chromium } from 'playwright-core'
import { createServer as vite } from 'vite'

const entry = 'src/app.tsx'
const app = await vite({
  configFile: false,
  optimizeDeps: { entries: [entry], exclude: ['kehikot-agent-kit'], include: ['react', 'react-dom/client', 'react/jsx-dev-runtime'] },
  resolve: { alias: { '@': process.cwd() + '/src' }, dedupe: ['react', 'react-dom'] },
  server: { host: '127.0.0.1', port: 0, hmr: false },
})
await app.listen()
const url = app.resolvedUrls.local[0]
const host = createServer((_, res) => {
  res.setHeader('content-type','text/html')
  res.end(`<iframe width="800" height="600" sandbox="allow-scripts allow-forms allow-popups allow-same-origin" src="${url}chooser"></iframe>`)
}).listen(0,'127.0.0.1')
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', m => { if (m.text().includes('allow-modals')) errors.push(m.text()) })
  await page.route(url+'chooser', route => route.fulfill({contentType:'text/html',body:`<div id="root"></div><script type="module">
    import React from '/node_modules/.vite/deps/react.js'
    import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js'
    import {Sessions} from '/${entry}'
    window.calls=[]
    const api={
      rekey:async()=>({}),detach:async()=>{},
      place:async()=>({attached:['A','B'],own:'B',current:'B',others:[],sessions:[
        {id:'A',label:'Old task',task:true},{id:'B',label:'Parent'}],program:{found:true,looked:[]}}),
      assign:async(...args)=>{ calls.push(args); throw Error('Attachments changed') }
    }
    const root=ReactDOM.createRoot(document.querySelector('#root'))
    window.show=key=>root.render(React.createElement(Sessions,{theme:'light',at:{projectPath:'/project',projectId:null,key,kehikkoId:null},api}))
    show('root')
  </script>`}))
  await page.goto('http://127.0.0.1:'+host.address().port)
  const frame=page.frames()[1]
  const button=name=>frame.getByRole('button',{name})
  const choose=()=>button(/Current · Own.*Parent/).click()
  assert(await button(/Task.*Old task/).isDisabled())
  await choose()
  assert.deepEqual(await frame.evaluate(()=>window.calls),[])
  await button('Cancel').click()
  await choose()
  await frame.evaluate(() => window.show('other'))
  await button('Cancel').waitFor({ state: 'hidden' })
  await frame.evaluate(() => window.show('root'))
  await choose()
  await button('Keep B').click()
  await frame.getByRole('alert').filter({ hasText: 'Attachments changed' }).waitFor()
  assert.deepEqual(await frame.evaluate(() => window.calls), [['/project', 'root', 'B', true, undefined, ['A', 'B']]])
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  host.close()
  await app.close()
}
